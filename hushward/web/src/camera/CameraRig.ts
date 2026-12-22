// Port of spirit.gd's camera rig: orbit / zoom / pitch around a focus, eased toward targets every frame
// (frame-rate independent, real time), never inside rock (SDF spring arm), follow mode (group centroid
// or a single target), free fly up/down.
//
// Input writes the TARGETS (focus, yaw, pitch, distance); update() eases the smoothed values toward them.
import * as THREE from 'three';
import type { World } from '../world/World';

const lerpAngle = (a: number, b: number, t: number): number => {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
};

const LOOK_AHEAD = [0.1, 0.25, 0.45, 0.7, 1];

export class CameraRig {
  // targets
  readonly focus = new THREE.Vector3();
  yaw = 0.4;
  pitch = -0.55;
  distance = 40;
  // smoothed
  readonly focusS = new THREE.Vector3();
  yawS = 0.4;
  pitchS = -0.55;
  distS = 40;
  private ready = false;

  minDistance = 8;
  maxDistance = 150;
  minPitch = -1.35;
  maxPitch = -0.08;
  sensitivity = 1;

  /** follow mode: the focus tracks followTarget() if set, else groupCentroid() (gameplay provides both) */
  following = true;
  followTarget: (() => THREE.Vector3 | null) | null = null;
  groupCentroid: (() => THREE.Vector3 | null) | null = null;

  /** keyboard / stick input, set every frame by Input: x = right, z = back (-1 = forward) */
  readonly moveInput = new THREE.Vector3();
  lift = 0;
  turn = 0;

  readonly pivot = new THREE.Vector3();
  private tmp = new THREE.Vector3();
  private tmp2 = new THREE.Vector3();
  private tmp3 = new THREE.Vector3();
  private tmp4 = new THREE.Vector3();
  private tmp5 = new THREE.Vector3();
  /** smoothed spring-arm length: pulls in at once (never inside rock), lets out gently (no jitter on slopes) */
  private armS = -1;
  /** low-passed ground height under the focus (bumps never make the view bob or twitch) */
  private groundS = NaN;
  /** Touch: the focus height follows the (smoothed) ground both ways, so panning downhill never leaves the
   *  view floating; desktop keeps spirit.gd's "only push up" (Shift/Ctrl fly). */
  hugGround = false;
  /** extra downward pitch (rad) that lifts the camera over a hill behind it (touch) */
  private pitchAdj = 0;

  constructor(readonly camera: THREE.PerspectiveCamera, readonly world: World) {}

  /** Snap the rig to its targets (no easing), e.g. at start. */
  snap(): void {
    this.focusS.copy(this.focus);
    this.yawS = this.yaw;
    this.pitchS = this.pitch;
    this.distS = this.distance;
    this.ready = true;
  }

  right(out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(Math.cos(this.yawS), 0, -Math.sin(this.yawS));
  }

  forward(out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(-Math.sin(this.yawS), 0, -Math.cos(this.yawS));
  }

  stopFollowing(): void {
    this.following = false;
    this.followTarget = null;
  }

  /** spirit.gd middle-drag pan: pixels → metres, scaled by distance. `scale` adapts to screen size. */
  panPixels(dx: number, dy: number, scale = 1): void {
    this.stopFollowing();
    const k = this.distS * 0.0022 * scale;
    this.focus.addScaledVector(this.right(this.tmp), -dx * k).addScaledVector(this.forward(this.tmp2), dy * k);
  }

  /** Move the focus by a world-space offset (grab-pan). */
  panWorld(dx: number, dz: number): void {
    this.stopFollowing();
    this.focus.x += dx;
    this.focus.z += dz;
  }

  /** Touch pan on a horizontal plane at the focus height: screen pixels → metres with the pinhole
   *  scale at the screen centre (so the ground under the middle of the screen follows the finger), the
   *  forward part stretched by the view's tilt. Smooth and predictable (no raycast of bumpy ground). */
  panScreen(dx: number, dy: number, viewH: number): void {
    this.stopFollowing();
    const k = (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2) * this.distS) / Math.max(200, viewH);
    const kf = k / Math.max(0.4, Math.sin(-this.pitchS));
    this.focus.addScaledVector(this.right(this.tmp), -dx * k).addScaledVector(this.forward(this.tmp2), dy * kf);
  }

  /** Zoom by `factor` toward a world point (pinch midpoint), on the horizontal plane. */
  zoomToward(factor: number, px: number, pz: number): void {
    const before = this.distance;
    this.zoom(factor);
    const f = this.distance / before;
    if (f === 1 || this.following) return; // following: zoom around the group, keep following
    let ox = px - this.focus.x, oz = pz - this.focus.z;
    // looking along the ground (low tilt) the pinch point's ray meets the plane far away: a small pinch
    // would then throw the view tens of metres sideways. Toward the point only as much as the view looks down.
    const m = Math.hypot(ox, oz), cap = this.distS * 0.6;
    if (m > cap) { ox *= cap / m; oz *= cap / m; }
    const down = THREE.MathUtils.clamp((-this.pitchS - 0.15) / 0.35, 0, 1);
    this.focus.x += ox * (1 - f) * down;
    this.focus.z += oz * (1 - f) * down;
  }

  orbit(dx: number, dy: number): void {
    this.yaw -= dx * 0.0045 * this.sensitivity;
    this.pitch = THREE.MathUtils.clamp(this.pitch - dy * 0.0035 * this.sensitivity, this.minPitch, this.maxPitch);
  }

  zoom(factor: number): void {
    this.distance = THREE.MathUtils.clamp(this.distance * factor, this.minDistance, this.maxDistance);
  }

  tilt(dy: number): void {
    this.pitch = THREE.MathUtils.clamp(this.pitch - dy * 0.004 * this.sensitivity, this.minPitch, this.maxPitch);
  }

  twist(dAngle: number): void {
    this.yaw -= dAngle * this.sensitivity;
  }

  /** unit arm direction for the smoothed yaw / pitch, tilted down by `adj` more */
  private armDir(adj: number, out: THREE.Vector3): THREE.Vector3 {
    const pe = Math.max(this.minPitch, this.pitchS - adj);
    const cp = Math.cos(pe);
    return out.set(cp * Math.sin(this.yawS), -Math.sin(pe), cp * Math.cos(this.yawS));
  }

  /** free arm length along dir (the probe starts 1.2 m out: on a steep slope the pivot itself sits
   *  within the probe radius, which used to collapse the arm onto the focus for a moment) */
  private armFree(dir: THREE.Vector3): number {
    const start = this.tmp4.copy(this.pivot).addScaledVector(dir, 1.2);
    const end = this.tmp5.copy(this.pivot).addScaledVector(dir, this.distS);
    return 1.2 + this.world.sweep(start, end, 0.6);
  }

  update(dt: number): void {
    // keyboard pan / rotate / fly (targets only)
    const mv = this.moveInput;
    if (this.turn) this.yaw += dt * 1.6 * this.turn;
    if (mv.lengthSq() > 0 || this.lift) {
      this.stopFollowing();
      const l = mv.length();
      if (l > 0) {
        const sp = Math.max(12, this.distance) * 0.8 * dt / Math.max(1, l);
        this.focus.addScaledVector(this.right(this.tmp), mv.x * sp).addScaledVector(this.forward(this.tmp2), -mv.z * sp);
      }
      this.focus.y += this.lift * Math.max(8, this.distance * 0.5) * dt;
    }
    if (this.following) {
      const p = this.followTarget?.() ?? this.groupCentroid?.() ?? null;
      if (p) this.focus.copy(p);
    }
    // free camera: anywhere, but the focus never goes into the mountain. Look for ground just below the
    // focus only, so flying under a bridge or overhang doesn't pop it on top. The ground height is
    // low-passed (no per-frame snapping to bumps); the pivot (+1.5) is still kept out of rock.
    const editable = this.world.isEditable(this.focus.x, this.focus.z);
    const g = editable ? this.world.surfaceY(this.focus.x, this.focus.z, this.focus.y + (this.hugGround ? 6 : 1)) : this.world.groundHeight(this.focus.x, this.focus.z);
    if (!Number.isFinite(this.groundS) || Math.abs(g - this.groundS) > 40) this.groundS = g;
    else this.groundS += (g - this.groundS) * (1 - Math.exp(-dt * 5));
    const floor = Math.max(this.groundS + 0.5, g - 0.9);
    if (this.hugGround && !this.following) this.focus.y = floor;
    else if (this.focus.y < floor) this.focus.y = floor;
    if (editable) for (let i = 0; i < 120 && this.world.sdf(this.focus.x, this.focus.y + 0.5, this.focus.z) < 0; i++) this.focus.y += 0.5;

    if (!this.ready) this.snap();
    const kPos = 1 - Math.exp(-dt * (this.following ? 3.5 : 9.0));
    const kRot = 1 - Math.exp(-dt * 12.0);
    const kZoom = 1 - Math.exp(-dt * 8.0);
    // height eases more slowly than x/z, so dragging over bumpy ground doesn't make the view bob;
    // it rises faster (still eased) when the smoothed focus is below the target
    const yS = this.focusS.y;
    this.focusS.lerp(this.focus, kPos);
    const below = this.focus.y > yS;
    const kY = 1 - Math.exp(-dt * (below ? 7.0 : this.following ? 3.0 : 4.0));
    this.focusS.y = yS + (this.focus.y - yS) * kY;
    if (this.focusS.y < this.focus.y - 4) this.focusS.y = this.focus.y - 4; // far behind (teleport): catch up
    // a long glide (recentre, a jump, a fling) heads straight for the target: rise early over the ground
    // between here and there, so the flight passes over ridges instead of popping up when it meets them
    const gx = this.focus.x - this.focusS.x, gz = this.focus.z - this.focusS.z;
    if (gx * gx + gz * gz > 9) {
      let env = -Infinity;
      for (const t of LOOK_AHEAD) env = Math.max(env, this.world.groundHeight(this.focusS.x + gx * t, this.focusS.z + gz * t));
      env += 1.0;
      if (env > this.focusS.y) this.focusS.y += (env - this.focusS.y) * (1 - Math.exp(-dt * 6));
    }
    this.yawS = lerpAngle(this.yawS, this.yaw, kRot);
    this.pitchS += (this.pitch - this.pitchS) * kRot;
    this.distS += (this.distance - this.distS) * kZoom;

    // the eased focus cuts corners (a recentre or a jump flies straight at the target): wherever that line
    // runs through the mountain, ride up over it instead, so the view never ends up inside rock
    for (let i = 0; i < 160 && this.world.sdf(this.focusS.x, this.focusS.y + 1.5, this.focusS.z) < 0.6; i++) this.focusS.y += 0.5;
    this.pivot.set(this.focusS.x, this.focusS.y + 1.5, this.focusS.z);
    // arm direction: (0, 0, 1) pitched around X, then yawed around Y (Godot pivot/tilt/arm)
    const dir = this.armDir(this.pitchAdj, this.tmp);
    const len = this.armFree(dir);
    if (this.hugGround) {
      // touch: a hill or ridge behind the group tilts the view up over it (eased) instead of pulling the
      // arm in through it in one jump; it relaxes only once a slightly lower view is clear too
      let want = this.pitchAdj;
      if (len < this.distS - 0.3) want = Math.min(1.1, this.pitchAdj + 0.15);
      else if (this.pitchAdj > 0 && this.armFree(this.armDir(Math.max(0, this.pitchAdj - 0.12), this.tmp3)) >= this.distS - 0.3) want = Math.max(0, this.pitchAdj - 0.1);
      this.pitchAdj += (want - this.pitchAdj) * (1 - Math.exp(-dt * (want > this.pitchAdj ? 3 : 1.2)));
    } else this.pitchAdj = 0;
    // spring arm (probe radius 0.6): eased both ways, so slopes, ridges and tilting never make the view
    // jump. It starts pulling in 1.5 m before the rock (touch: only once tilting up can't clear it).
    // Hard clamp only if the camera itself would be in / touching rock.
    const tilting = this.hugGround && this.pitchAdj < 1.05 && this.pitchS - this.pitchAdj > this.minPitch;
    const armWant = len < this.distS && !tilting ? Math.max(0.3, len - 1.5) : this.distS;
    if (this.armS < 0) this.armS = armWant;
    else this.armS += (armWant - this.armS) * (1 - Math.exp(-dt * (armWant < this.armS ? 6.0 : 3.0)));
    if (this.armS > this.distS) this.armS = this.distS;
    for (let i = 0; i < 80 && this.armS > 0.3; i++) {
      const c = this.tmp2.copy(this.pivot).addScaledVector(dir, this.armS);
      if (this.world.sdf(c.x, c.y, c.z) > 0.45) break;
      this.armS = Math.max(0.3, this.armS - 0.5);
    }
    const arm = this.armS;
    this.camera.position.copy(this.pivot).addScaledVector(dir, arm);
    this.camera.lookAt(this.pivot);
    this.camera.updateMatrixWorld();
  }
}
