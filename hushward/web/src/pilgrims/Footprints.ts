// Footprints (extras/footprints.gd): every ~0.7 m a walking pilgrim leaves a small print (left, right,
// left...) laid on the ground along its normal; prints fade out over 90 s. One InstancedMesh ring buffer of
// MAX quads: the fade runs in the shader from each print's birth time, so there is no per-frame CPU work.
// Dark blue-grey hollows in snow, a pale frost-scuff on bare rock.
import * as THREE from 'three';
import type { World } from '../world/World';
import type { Pilgrim } from './Pilgrim';

const MAX = 256;
const STRIDE = 0.7;
const LIFE = 90;

function printTexture(): THREE.Texture {
  const w = 32, h = 64;
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const u = ((x + 0.5) / w) * 2 - 1, v = (y + 0.5) / h;
      const sole = Math.hypot(u / 0.9, (v - 0.33) / 0.3);
      const heel = Math.hypot(u / 0.72, (v - 0.8) / 0.16);
      const a = Math.max(Math.min(1, Math.max(0, (1 - sole) * 4)), Math.min(1, Math.max(0, (1 - heel) * 4)));
      const i = (x + y * w) * 4;
      data[i] = data[i + 1] = data[i + 2] = 255;
      data[i + 3] = Math.round(a * 255);
    }
  const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

export class Footprints {
  readonly mesh: THREE.InstancedMesh;
  private born: THREE.InstancedBufferAttribute;
  private uTime = { value: 0 };
  private next = 0;
  private last = new Map<number, { x: number; z: number; side: number }>();
  stamped = 0;
  private m = new THREE.Matrix4();
  private basis = new THREE.Matrix4();
  private n = new THREE.Vector3();
  private fwd = new THREE.Vector3();
  private right = new THREE.Vector3();
  private at = new THREE.Vector3();
  private c = new THREE.Color();

  constructor(private world: World) {
    const geo = new THREE.PlaneGeometry(0.13, 0.24).rotateX(-Math.PI / 2); // local +Y = normal, -Z = toe
    this.born = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 2).fill(-1e6), 2); // birth time, base alpha
    geo.setAttribute('aBorn', this.born);
    const mat = new THREE.MeshBasicMaterial({ map: printTexture(), transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    mat.onBeforeCompile = (s) => {
      s.uniforms.uTime = this.uTime;
      s.vertexShader = s.vertexShader
        .replace('void main() {', `attribute vec2 aBorn;\nuniform float uTime;\nvarying float vFade;\nvoid main() {\n\tvFade = aBorn.y * clamp(1.0 - (uTime - aBorn.x) / ${LIFE.toFixed(1)}, 0.0, 1.0);`);
      s.fragmentShader = s.fragmentShader
        .replace('void main() {', 'varying float vFade;\nvoid main() {')
        .replace('#include <alphamap_fragment>', '#include <alphamap_fragment>\n\tdiffuseColor.a *= vFade;');
    };
    this.mesh = new THREE.InstancedMesh(geo, mat, MAX);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 3).fill(1), 3);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -1;
    const hidden = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < MAX; i++) this.mesh.setMatrixAt(i, hidden);
  }

  /** fixed step: stamp prints for walking pilgrims */
  fixedUpdate(time: number, pilgrims: Pilgrim[]): void {
    this.uTime.value = time;
    for (const p of pilgrims) {
      if (!p.alive || !p.onFloor) continue;
      let l = this.last.get(p.id);
      if (!l) {
        this.last.set(p.id, { x: p.position.x, z: p.position.z, side: 1 });
        continue;
      }
      const dx = p.position.x - l.x, dz = p.position.z - l.z;
      const d = Math.hypot(dx, dz);
      if (d < STRIDE) continue;
      l.x = p.position.x;
      l.z = p.position.z;
      const side = l.side;
      l.side = -side;
      const fx = dx / d, fz = dz / d;
      // right = dir × up
      const ax = p.position.x - fz * 0.11 * side, az = p.position.z + fx * 0.11 * side;
      if (!this.world.isEditable(ax, az)) continue;
      const gy = this.world.surfaceY(ax, az, p.position.y + 0.8);
      if (!(gy > p.position.y - 1.2)) continue;
      this.at.set(ax, gy, az);
      this.stamp(this.at, this.world.normalAt(this.at, 0.4), fx, fz, side, time);
    }
    if (this.last.size > 64) {
      const live = new Set(pilgrims.map((p) => p.id));
      for (const k of this.last.keys()) if (!live.has(k)) this.last.delete(k);
    }
  }

  private stamp(at: THREE.Vector3, n: THREE.Vector3, fx: number, fz: number, side: number, time: number): void {
    if (n.y < 0.35) return; // a wall, not a floor
    this.fwd.set(fx, 0, fz);
    this.fwd.addScaledVector(n, -this.fwd.dot(n)).normalize();
    this.right.crossVectors(this.fwd, n).normalize();
    this.n.copy(n);
    // basis columns: x = right, y = normal, z = -forward
    this.basis.makeBasis(this.right, this.n, this.fwd.clone().negate());
    this.m.makeRotationAxis(n, side * 0.12).multiply(this.basis);
    this.m.setPosition(at.x + n.x * 0.045, at.y + n.y * 0.045, at.z + n.z * 0.045);
    const i = this.next;
    this.next = (this.next + 1) % MAX;
    this.mesh.setMatrixAt(i, this.m);
    // snow: flat and high above the local valley ramp (mirrors the mountain shader's snow line)
    const relH = at.y + at.z * 0.1;
    const snow = n.y > 0.8 && relH > 26.0;
    this.c.setRGB(...(snow ? [0.16, 0.18, 0.26] : [0.62, 0.66, 0.74]) as [number, number, number], THREE.SRGBColorSpace);
    this.mesh.setColorAt(i, this.c);
    this.born.setXY(i, time, snow ? 0.6 : 0.32);
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.instanceColor!.needsUpdate = true;
    this.born.needsUpdate = true;
    this.stamped++;
  }
}
