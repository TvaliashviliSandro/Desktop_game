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
  /** smoothed spring-arm length: pulls in at once (never inside rock), lets out gently (no jitter on slopes) */
  private armS = -1;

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
    // focus only, so flying under a bridge or overhang doesn't pop it on top.
    if (this.world.isEditable(this.focus.x, this.focus.z)) {
      const g = this.world.surfaceY(this.focus.x, this.focus.z, this.focus.y + 1);
      if (this.focus.y < g + 0.5) this.focus.y = g + 0.5;
      for (let i = 0; i < 120 && this.world.sdf(this.focus.x, this.focus.y + 0.5, this.focus.z) < 0; i++) this.focus.y += 0.5;
    } else {
      const g = this.world.groundHeight(this.focus.x, this.focus.z);
      if (this.focus.y < g + 0.5) this.focus.y = g + 0.5;
    }

    if (!this.ready) this.snap();
    const kPos = 1 - Math.exp(-dt * (this.following ? 3.5 : 9.0));
    const kRot = 1 - Math.exp(-dt * 12.0);
    const kZoom = 1 - Math.exp(-dt * 8.0);
    // height eases more slowly than x/z, so dragging over bumpy ground doesn't make the view bob;
    // it still rises quickly if the smoothed focus would end up inside the slope
    const yS = this.focusS.y;
    this.focusS.lerp(this.focus, kPos);
    const kY = 1 - Math.exp(-dt * (this.following ? 3.0 : 4.0));
    this.focusS.y = yS + (this.focus.y - yS) * kY;
    if (this.focusS.y < this.focus.y - 1.2) this.focusS.y = this.focus.y - 1.2; // pivot (+1.5) stays out of rock
    this.yawS = lerpAngle(this.yawS, this.yaw, kRot);
    this.pitchS += (this.pitch - this.pitchS) * kRot;
    this.distS += (this.distance - this.distS) * kZoom;

    this.pivot.set(this.focusS.x, this.focusS.y + 1.5, this.focusS.z);
    // arm direction: (0, 0, 1) pitched around X, then yawed around Y (Godot pivot/tilt/arm)
    const cp = Math.cos(this.pitchS), sp = Math.sin(this.pitchS);
    const dir = this.tmp.set(0, -sp, cp);
    dir.set(dir.z * Math.sin(this.yawS), dir.y, dir.z * Math.cos(this.yawS));
    const want = this.tmp2.copy(this.pivot).addScaledVector(dir, this.distS);
    // spring arm (probe radius 0.6, margin 0.5): stop short of rock
    const len = this.world.sweep(this.pivot, want, 0.6);
    const armWant = len < this.distS ? Math.max(0.3, len - 0.5) : this.distS;
    if (this.armS < 0 || armWant < this.armS) this.armS = armWant;
    else this.armS += (armWant - this.armS) * (1 - Math.exp(-dt * 3.0));
    const arm = this.armS;
    this.camera.position.copy(this.pivot).addScaledVector(dir, arm);
    this.camera.lookAt(this.pivot);
    this.camera.updateMatrixWorld();
  }
}
