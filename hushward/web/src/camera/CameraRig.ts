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
/** one step of a critically damped spring (x, velocity v) toward target with stiffness w, optionally with
 *  capped acceleration; stable for any dt. Writes DAMP (no allocation). */
const DAMP = { x: 0, v: 0 };
function damp(x: number, v: number, target: number, w: number, dt: number, maxAccel = Infinity): typeof DAMP {
  const k = w * dt, ex = 1 / (1 + k + 0.48 * k * k + 0.235 * k * k * k);
  const ch = x - target, tmp = (v + w * ch) * dt;
  let nv = (v - w * tmp) * ex, nx = target + (ch + tmp) * ex;
  const a = (nv - v) / Math.max(dt, 1e-4);
  if (Math.abs(a) > maxAccel) { nv = v + Math.sign(a) * maxAccel * dt; nx = x + nv * dt; }
  DAMP.x = nx; DAMP.v = nv;
  return DAMP;
}
/** m/s²: the eased focus never accelerates harder than this (long glides ease in) */
const FOCUS_MAX_ACCEL = 200;

/** a solid prop the camera keeps out of (a beacon's cairn): a vertical round stack, radius tapering to
 *  half at the top */
export interface CameraObstacle {
  readonly position: THREE.Vector3;
  readonly camRadius: number;
  readonly camHeight: number;
}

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
  private readonly ahead = new THREE.Vector3();
  /** low-passed velocity of the focus target (m/s), for the look-ahead probe */
  private readonly focusVel = new THREE.Vector3();
  private readonly focusPrev = new THREE.Vector3(NaN, 0, 0);
  /** vertical speed of the eased focus (its height is a critically damped spring) */
  private yVel = 0;
  private readonly xzVel = new THREE.Vector3();
  /** where the eased focus height is heading (ground ahead included) */
  private yTarget = 0;
  private armVel = 0;
  private pitchWant = 0;
  private pitchVel = 0;
  private readonly offS = new THREE.Vector3();
  private readonly offVel = new THREE.Vector3();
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

  /** props the camera never goes into (set by gameplay: the beacons) */
  obstacles: (() => ArrayLike<CameraObstacle>) | null = null;
  /** obstacles near the pivot this frame */
  private near: CameraObstacle[] = [];

  constructor(readonly camera: THREE.PerspectiveCamera, readonly world: World) {}

  /** Snap the rig to its targets (no easing), e.g. at start. */
  snap(): void {
    this.focusS.copy(this.focus);
    this.yawS = this.yaw;
    this.pitchS = this.pitch;
    this.distS = this.distance;
    this.ready = true;
    this.xzVel.set(0, 0, 0);
    this.yVel = this.armVel = this.pitchVel = 0;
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

  /** free arm length along dir (probe radius 1 m, a little more than the 0.9 m the camera slides out to, so
   *  the arm pulls in before the camera has to ride up a face; the probe starts 1.2 m out: on a steep slope the pivot itself sits
   *  within the probe radius, which used to collapse the arm onto the focus for a moment) */
  private armFree(dir: THREE.Vector3, from: THREE.Vector3 = this.pivot): number {
    const start = this.tmp4.copy(from).addScaledVector(dir, 1.2);
    const end = this.tmp5.copy(from).addScaledVector(dir, this.distS);
    return 1.2 + this.sweep(start, end, 1.0);
  }

  /** free arm length now and where the view is heading (the pan target leads the eased focus, plus the
   *  target's own motion for a fling): the arm and the tilt start reacting before a cliff arrives */
  private armFreeAhead(dir: THREE.Vector3): number {
    const now = this.armFree(dir);
    const a = this.ahead;
    a.set(this.focus.x - this.focusS.x + this.focusVel.x * 0.15, 0, this.focus.z - this.focusS.z + this.focusVel.z * 0.15);
    const m = Math.hypot(a.x, a.z);
    if (m > 8) a.multiplyScalar(8 / m);
    // and at the height it is heading to (panning down off a cliff top drops the view toward the face behind)
    a.y = THREE.MathUtils.clamp(this.yTarget - this.focusS.y, -8, 8);
    if (m < 0.3 && Math.abs(a.y) < 0.3) return now;
    a.add(this.pivot);
    return Math.min(now, this.armFree(dir, a));
  }

  /** terrain SDF combined with the nearby props */
  private sdfAt(x: number, y: number, z: number): number {
    let d = this.world.sdf(x, y, z);
    for (const o of this.near) {
      const p = o.position, h = o.camHeight;
      const r = o.camRadius * (1 - 0.5 * THREE.MathUtils.clamp((y - p.y) / h, 0, 1));
      const rh = Math.hypot(x - p.x, z - p.z);
      const dh = rh - r, dy = Math.max(p.y - y, y - p.y - h);
      // signed distance to a vertical cylinder (outside: to its surface; inside: negative depth)
      const od = dh > 0 || dy > 0 ? Math.hypot(Math.max(dh, 0), Math.max(dy, 0)) : Math.max(dh, dy);
      if (od < d) d = od;
    }
    return d;
  }

  /** free distance along a segment (world.sweep, props included) */
  private sweep(from: THREE.Vector3, to: THREE.Vector3, radius: number): number {
    if (!this.near.length) return this.world.sweep(from, to, radius);
    const dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z, len = Math.hypot(dx, dy, dz);
    if (len < 1e-4) return 0;
    let t = 0;
    for (let i = 0; i < 200 && t < len; i++) {
      const k = t / len, v = this.sdfAt(from.x + dx * k, from.y + dy * k, from.z + dz * k) - radius;
      if (v < 0) return Math.max(0, t);
      t += Math.max(0.15, v * 0.5);
    }
    return len;
  }

  /** move p out of rock until it is `r` m from the surface (a few gradient steps; 4 sdf samples each) */
  private pushOut(p: THREE.Vector3, r: number): void {
    const e = 0.35;
    for (let i = 0; i < 6; i++) {
      const s = this.sdfAt(p.x, p.y, p.z);
      if (s >= r) return;
      let gx = this.sdfAt(p.x + e, p.y, p.z) - s, gy = this.sdfAt(p.x, p.y + e, p.z) - s, gz = this.sdfAt(p.x, p.y, p.z + e) - s;
      const gl = Math.hypot(gx, gy, gz);
      if (gl < 1e-6) { gx = 0; gy = 1; gz = 0; } else { gx /= gl; gy /= gl; gz /= gl; }
      // the field is not a true distance on steep generated slopes: step a little past and re-check
      const step = (r - s) * 1.05 + 0.02;
      p.x += gx * step; p.y += gy * step; p.z += gz * step;
    }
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
    if (Number.isFinite(this.focusPrev.x) && dt > 0) {
      const kv = 1 - Math.exp(-dt * 10);
      this.focusVel.x += ((this.focus.x - this.focusPrev.x) / dt - this.focusVel.x) * kv;
      this.focusVel.z += ((this.focus.z - this.focusPrev.z) / dt - this.focusVel.z) * kv;
      if (this.focusVel.lengthSq() > 900) this.focusVel.setLength(30);
    }
    this.focusPrev.copy(this.focus);
    const kRot = 1 - Math.exp(-dt * 12.0);
    const kZoom = 1 - Math.exp(-dt * 8.0);
    // height eases more slowly than x/z, so dragging over bumpy ground doesn't make the view bob;
    // it rises faster (still eased) when the smoothed focus is below the target
    {
      // x/z: critically damped spring (stiff under a finger, soft when following): a recentre or a jump to
      // a far place accelerates away smoothly instead of covering a third of the way in the first frame
      const w = this.following ? 4.0 : 18.0, x = w * dt, ex = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
      const v = this.xzVel, nv = this.tmp5;
      for (const k of ['x', 'z'] as const) {
        const ch = this.focusS[k] - this.focus[k], tmp = (v[k] + w * ch) * dt;
        nv[k] = (v[k] - w * tmp) * ex;
      }
      // ...with capped acceleration, so a long flight (recentre from far away) eases in instead of lurching
      const ax = (nv.x - v.x) / Math.max(dt, 1e-4), az = (nv.z - v.z) / Math.max(dt, 1e-4), am = Math.hypot(ax, az);
      if (am > FOCUS_MAX_ACCEL) {
        v.x += ax * (FOCUS_MAX_ACCEL / am) * dt; v.z += az * (FOCUS_MAX_ACCEL / am) * dt;
        this.focusS.x += v.x * dt; this.focusS.z += v.z * dt;
      } else {
        for (const k of ['x', 'z'] as const) {
          const ch = this.focusS[k] - this.focus[k], tmp = (v[k] + w * ch) * dt;
          this.focusS[k] = this.focus[k] + (ch + tmp) * ex;
        }
        v.x = nv.x; v.z = nv.z;
      }
    }
    // height: a critically damped spring (no first-frame kick when the ground steps up a cliff), aimed at
    // the highest ground between here and where the pan or glide is heading, so it rises before a ridge
    // or cliff top arrives instead of popping up when the view meets it
    let yT = this.focus.y;
    const gx = this.focus.x - this.focusS.x + this.focusVel.x * 0.2, gz = this.focus.z - this.focusS.z + this.focusVel.z * 0.2;
    const g2 = gx * gx + gz * gz;
    if (g2 > 9) {
      let env = -Infinity;
      for (const t of LOOK_AHEAD) env = Math.max(env, this.world.groundHeight(this.focusS.x + gx * t, this.focusS.z + gz * t));
      yT = Math.max(yT, env + 1.0);
    }
    if (g2 > 0.04 && this.hugGround) {
      const from = Math.max(this.focus.y, this.focusS.y) + 6;
      for (let t = 0.34; t < 1.01; t += 0.33) yT = Math.max(yT, this.world.surfaceY(this.focusS.x + gx * t, this.focusS.z + gz * t, from) + 0.5);
    }
    this.yTarget = yT;
    if (Math.abs(this.focus.y - this.focusS.y) > 80) { this.focusS.y = yT; this.yVel = 0; } // teleport
    else {
      const d = damp(this.focusS.y, this.yVel, yT, yT > this.focusS.y ? 8 : this.following ? 3.5 : 4.5, dt, FOCUS_MAX_ACCEL);
      this.focusS.y = d.x; this.yVel = d.v;
    }
    this.yawS = lerpAngle(this.yawS, this.yaw, kRot);
    this.pitchS += (this.pitch - this.pitchS) * kRot;
    this.distS += (this.distance - this.distS) * kZoom;

    // the eased focus cuts corners (a recentre or a jump flies straight at the target): wherever that line
    // runs through the mountain, ride up over it instead, so the view never ends up inside rock
    for (let i = 0; i < 160 && this.world.sdf(this.focusS.x, this.focusS.y + 1.5, this.focusS.z) < 0.6; i++) { this.focusS.y += 0.5; this.yVel = Math.max(0, this.yVel); }
    this.pivot.set(this.focusS.x, this.focusS.y + 1.5, this.focusS.z);
    this.near.length = 0;
    const obs = this.obstacles?.();
    if (obs) for (let i = 0; i < obs.length; i++) {
      const o = obs[i], reach = this.distS + o.camRadius + 10;
      const dx = o.position.x - this.pivot.x, dz = o.position.z - this.pivot.z;
      if (Math.abs(dx) > reach || Math.abs(dz) > reach) continue;
      // looking at the cairn itself (focus on it, or the group gathered round it): it is the subject, not
      // something to keep the camera out of
      if (dx * dx + dz * dz < (o.camRadius + 1) ** 2) continue;
      this.near.push(o);
    }
    // arm direction: (0, 0, 1) pitched around X, then yawed around Y (Godot pivot/tilt/arm)
    const dir = this.armDir(this.pitchAdj, this.tmp);
    const len = this.armFreeAhead(dir);
    // how far the view can still tilt up (the arm pitch stops at minPitch)
    const maxAdj = Math.max(0, Math.min(1.1, this.pitchS - this.minPitch));
    let pullIn = 1;
    if (this.hugGround) {
      // touch: a hill or cliff behind the group (or coming up along the pan) tilts the view up over it
      // instead of pulling the arm in; it relaxes only once a slightly lower view is clear too (hysteresis)
      // the wanted tilt ramps (rad/s) while blocked and eases back once a lower view is clear; the tilt
      // itself follows it on a critically damped spring, so it never moves in steps
      if (len < this.distS - 0.3) this.pitchWant = Math.min(maxAdj, Math.max(this.pitchWant, this.pitchAdj) + 2.5 * dt);
      // relax only while a view 0.25 rad lower than the target is clear (a band wider than the spring's
      // overshoot, so it settles instead of cycling between blocked and clear)
      else if (this.pitchWant > 0 && this.armFreeAhead(this.armDir(Math.max(0, this.pitchWant - 0.25), this.tmp3)) >= this.distS - 0.3) this.pitchWant = Math.max(0, this.pitchWant - 0.5 * dt);
      this.pitchWant = Math.min(this.pitchWant, maxAdj);
      const d = damp(this.pitchAdj, this.pitchVel, this.pitchWant, this.pitchWant > this.pitchAdj ? 6 : 2.5, dt);
      this.pitchAdj = d.x; this.pitchVel = d.v;
      // the arm starts pulling in over the last part of the tilt (blended, so the view turns a corner
      // instead of rising and then dropping back)
      pullIn = THREE.MathUtils.smoothstep(this.pitchAdj, maxAdj - 0.35, maxAdj - 0.02);
    } else this.pitchAdj = this.pitchWant = this.pitchVel = 0;
    // spring arm (probe radius 0.6, probed now and where the pan is heading): eased both ways, so slopes
    // and ridges never make the view jump. It pulls in 1.5 m before the rock, on touch only once tilting
    // up can't clear it; a camera that still grazes rock slides out over it (below).
    const armWant = len < this.distS ? this.distS + (Math.max(0.3, len - 1.5) - this.distS) * pullIn : this.distS;
    if (this.armS < 0) this.armS = armWant;
    else {
      // critically damped (no first-frame kick when the probe suddenly sees rock)
      const d = damp(this.armS, this.armVel, armWant, armWant < this.armS ? 7 : 3, dt);
      this.armS = d.x; this.armVel = d.v;
    }
    if (this.armS > this.distS) { this.armS = this.distS; this.armVel = Math.min(0, this.armVel); }
    // never in rock: push the camera out along the SDF gradient, like a sphere sliding over the cliff.
    // That moves continuously with the focus (the field is continuous), where shortening the arm in steps
    // snapped it in metres in one frame whenever a fast pan swept the arm end into a cliff face.
    const want = this.tmp3.copy(this.pivot).addScaledVector(dir, this.armS);
    const cam = this.camera.position.copy(want);
    if (this.sdfAt(cam.x, cam.y, cam.z) < 0.9) {
      // deep in rock (rare: the probes see it coming): walk in along the arm in fine steps, then slide out
      for (let i = 0; i < 200 && this.armS > 0.3 && this.sdfAt(cam.x, cam.y, cam.z) < -3; i++) {
        this.armS = Math.max(0.3, this.armS - 0.25);
        cam.copy(this.pivot).addScaledVector(dir, this.armS);
        want.copy(cam);
      }
      this.pushOut(cam, 0.9);
    }
    // the slide offset eases (critically damped): grazing a bumpy face never makes the view wobble
    const o = this.offS, ov = this.offVel;
    for (const k of ['x', 'y', 'z'] as const) {
      const d = damp(o[k], ov[k], cam[k] - want[k], 12, dt);
      o[k] = d.x; ov[k] = d.v;
    }
    cam.copy(want).add(o);
    // hard limit: whatever the easing, never closer than 0.3 m to rock
    if (this.sdfAt(cam.x, cam.y, cam.z) < 0.3) this.pushOut(cam, 0.3);
    this.camera.lookAt(this.pivot);
    this.camera.updateMatrixWorld();
  }
}
