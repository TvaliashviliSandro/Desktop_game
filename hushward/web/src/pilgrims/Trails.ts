// Worn paths (trails.gd). The pilgrims' feet wear the ground into a trail map: a texture over a 256 m
// window that follows the group (snapped to 32 m). The mountain shader draws it (MountainMaterial
// trailMap/trailRect); pilgrims walk faster on worn ground. Uploads at most every 0.5 s, only the rows
// that changed.
import * as THREE from 'three';
import type { MountainUniforms } from '../render/MountainMaterial';

export const SIZE = 512;
export const METRES = 256;
export const WEAR = 0.25;

export class Trails {
  readonly wearMap = new Float32Array(SIZE * SIZE);
  private bytes = new Uint8Array(SIZE * SIZE);
  readonly tex: THREE.DataTexture;
  originX = 0;
  originZ = 0;
  private hasOrigin = false;
  private uploadT = 0;
  private dirty = false;
  private y0 = SIZE;
  private y1 = -1;

  constructor(private uniforms: MountainUniforms) {
    this.tex = new THREE.DataTexture(this.bytes, SIZE, SIZE, THREE.RedFormat, THREE.UnsignedByteType);
    this.tex.magFilter = THREE.LinearFilter;
    this.tex.minFilter = THREE.LinearFilter;
    this.tex.needsUpdate = true;
    uniforms.trailMap.value = this.tex;
    uniforms.trailRect.value.set(-1e6, -1e6, 1, 1); // nothing until the first recenter
  }

  recenter(c: THREE.Vector3): void {
    const nx = Math.round(c.x / 32) * 32 - METRES / 2, nz = Math.round(c.z / 32) * 32 - METRES / 2;
    if (this.hasOrigin && nx === this.originX && nz === this.originZ) return;
    if (this.hasOrigin) {
      // keep what overlaps: shift both maps row by row (memcpy, no per-pixel loop)
      const sx = Math.round(((nx - this.originX) / METRES) * SIZE), sz = Math.round(((nz - this.originZ) / METRES) * SIZE);
      shift(this.wearMap, sx, sz);
      shift(this.bytes, sx, sz);
      this.y0 = 0;
      this.y1 = SIZE - 1;
      this.dirty = true;
    }
    this.originX = nx;
    this.originZ = nz;
    this.hasOrigin = true;
    this.uniforms.trailRect.value.set(nx, nz, METRES, METRES);
  }

  private px(x: number, z: number): [number, number] {
    return [Math.floor(((x - this.originX) / METRES) * SIZE), Math.floor(((z - this.originZ) / METRES) * SIZE)];
  }

  wear(p: THREE.Vector3, amount: number): void {
    if (!this.hasOrigin) return;
    const [qx, qy] = this.px(p.x, p.z);
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        const x = qx + dx, y = qy + dy;
        if (x < 0 || y < 0 || x >= SIZE || y >= SIZE) continue;
        const k = dx === 0 && dy === 0 ? amount : amount * 0.4;
        const i = x + y * SIZE;
        this.wearMap[i] = Math.min(1, this.wearMap[i] + k);
        this.bytes[i] = (this.wearMap[i] * 255) | 0;
        if (y < this.y0) this.y0 = y;
        if (y > this.y1) this.y1 = y;
      }
    this.dirty = true;
  }

  /** 0 = untouched ground, 1 = a deep-worn trail */
  worn(p: THREE.Vector3): number {
    if (!this.hasOrigin) return 0;
    const [x, y] = this.px(p.x, p.z);
    if (x < 0 || y < 0 || x >= SIZE || y >= SIZE) return 0;
    return this.wearMap[x + y * SIZE];
  }

  update(dt: number, centroid: THREE.Vector3 | null): void {
    if (centroid) this.recenter(centroid);
    this.uploadT -= dt;
    if (!this.dirty || this.uploadT > 0 || this.y1 < this.y0) return;
    this.uploadT = 0.5;
    this.dirty = false;
    // only the changed rows (a full 512² upload was 6-15 ms on the throttled phone profile); a shifted map
    // (or a wide stroke of rows) goes up whole. three's update ranges count 4 components per texel whatever
    // the format, so a row of this one-byte texture is (y·SIZE·4, SIZE·4).
    if (this.y1 - this.y0 < 48) for (let y = this.y0; y <= this.y1; y++) this.tex.addUpdateRange(y * SIZE * 4, SIZE * 4);
    this.tex.needsUpdate = true;
    this.y0 = SIZE;
    this.y1 = -1;
  }
}

/** Move a SIZE×SIZE map so that new[x, y] = old[x + sx, y + sz] (zero outside). In place, row by row
 *  (copyWithin, no 1 MB copy of the whole map to collect afterwards). */
function shift(a: Float32Array | Uint8Array, sx: number, sz: number): void {
  if (Math.abs(sx) >= SIZE || Math.abs(sz) >= SIZE) {
    a.fill(0);
    return;
  }
  const x0 = Math.max(0, -sx), x1 = Math.min(SIZE, SIZE - sx);
  const y0 = Math.max(0, -sz), y1 = Math.min(SIZE, SIZE - sz);
  // rows move toward lower y when sz > 0: walk them in the direction that never reads an overwritten row
  for (let i = 0; i < y1 - y0; i++) {
    const y = sz > 0 ? y0 + i : y1 - 1 - i;
    const dst = y * SIZE, src = (y + sz) * SIZE;
    a.copyWithin(dst + x0, src + x0 + sx, src + x1 + sx);
    if (x0 > 0) a.fill(0, dst, dst + x0);
    if (x1 < SIZE) a.fill(0, dst + x1, dst + SIZE);
  }
  if (y0 > 0) a.fill(0, 0, y0 * SIZE);
  if (y1 < SIZE) a.fill(0, y1 * SIZE, SIZE * SIZE);
}
