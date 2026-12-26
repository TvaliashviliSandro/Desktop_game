// Terrain editing: port of the godot_voxel VoxelTool operations Hushward uses (spirit.gd).
//
// Blending is exactly godot_voxel's (edition/funcs.h):
//   add:    lerp(a, min(a, b), strength)      remove: lerp(a, max(a, -b), strength)
//   set:    lerp(a, b, strength)
// with b = sdf_scale * shape_sdf. Hushward uses sdf_scale 0.5 and, for brushes, strength = dt*3, so
// each frame the ground eases toward the sphere: strokes grow smooth domes/bowls instead of cones.
import { CHUNK } from './constants';
import type { VoxelStore } from './VoxelStore';

/** steepest stairs (rise per metre) and half the distance between the two tread capsules */
const STAIRS_SLOPE = 1.0;
const STAIRS_HALF = 0.5;

export type EditMode = 'add' | 'remove' | 'set';
export interface Vec3 { x: number; y: number; z: number }
export interface EditBox { x0: number; y0: number; z0: number; x1: number; y1: number; z1: number }

const v3 = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v);

/** Undo record: 8 m tiles saved once each before they were changed (like spirit.gd _save_tiles). */
export interface Snapshot {
  tiles: Map<string, { x: number; y: number; z: number; data: Float32Array }>;
}
export const TILE = 8;

export class TerrainEditor {
  sdfScale = 0.5;
  /** Called after every operation with the voxel box that changed (the streamer re-meshes). */
  onEdited: (box: EditBox) => void = () => {};

  constructor(private store: VoxelStore) {}

  private blend(mode: EditMode, strength: number): (a: number, b: number) => number {
    if (mode === 'add') return (a, b) => a + ((b < a ? b : a) - a) * strength;
    if (mode === 'remove') return (a, b) => a + ((-b > a ? -b : a) - a) * strength;
    return (a, b) => a + (b - a) * strength;
  }

  private canEdit(b: EditBox): boolean {
    return this.store.canEdit(b.x0, b.z0, b.x1, b.z1);
  }

  private apply(box: EditBox, fn: (x: number, y: number, z: number, v: number) => number): boolean {
    if (!this.canEdit(box)) return false;
    this.store.edit(box.x0, box.y0, box.z0, box.x1, box.y1, box.z1, fn);
    this.onEdited(box);
    return true;
  }

  /** VoxelTool.do_sphere */
  sphere(c: Vec3, radius: number, mode: EditMode, strength = 1): boolean {
    const box = {
      x0: Math.floor(c.x - radius) - 2, y0: Math.floor(c.y - radius) - 2, z0: Math.floor(c.z - radius) - 2,
      x1: Math.ceil(c.x + radius) + 2, y1: Math.ceil(c.y + radius) + 2, z1: Math.ceil(c.z + radius) + 2,
    };
    const op = this.blend(mode, strength);
    const s = this.sdfScale;
    return this.apply(box, (x, y, z, a) => op(a, s * (Math.hypot(x - c.x, y - c.y, z - c.z) - radius)));
  }

  /** VoxelTool.do_path: a chain of round cones (capsules with varying radius). */
  path(points: Vec3[], radii: number[], mode: EditMode, strength = 1): boolean {
    if (points.length < 2) return false;
    // all-or-nothing, like Godot's single is_area_editable check on the whole path
    let mnx = Infinity, mnz = Infinity, mxx = -Infinity, mxz = -Infinity;
    points.forEach((p, i) => {
      mnx = Math.min(mnx, p.x - radii[i]); mxx = Math.max(mxx, p.x + radii[i]);
      mnz = Math.min(mnz, p.z - radii[i]); mxz = Math.max(mxz, p.z + radii[i]);
    });
    if (!this.store.canEdit(mnx - 3, mnz - 3, mxx + 3, mxz + 3)) return false;
    const op = this.blend(mode, strength);
    const s = this.sdfScale;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i], r1 = radii[i - 1], r2 = radii[i];
      const rm = Math.max(r1, r2);
      const box = {
        x0: Math.floor(Math.min(a.x, b.x) - rm) - 1, y0: Math.floor(Math.min(a.y, b.y) - rm) - 1, z0: Math.floor(Math.min(a.z, b.z) - rm) - 1,
        x1: Math.ceil(Math.max(a.x, b.x) + rm) + 1, y1: Math.ceil(Math.max(a.y, b.y) + rm) + 1, z1: Math.ceil(Math.max(a.z, b.z) + rm) + 1,
      };
      const cone = roundCone(a, b, r1, r2);
      this.apply(box, (x, y, z, v) => op(v, s * cone(x, y, z)));
    }
    return true;
  }

  /** VoxelTool.smooth_sphere: box blur (radius `blur`) faded by (1 - d²/r²) inside the sphere. */
  smoothSphere(c: Vec3, radius: number, blur: number): boolean {
    const bx0 = Math.floor(c.x - radius), by0 = Math.floor(c.y - radius), bz0 = Math.floor(c.z - radius);
    const bx1 = Math.ceil(c.x + radius), by1 = Math.ceil(c.y + radius), bz1 = Math.ceil(c.z + radius);
    const box = { x0: bx0, y0: by0, z0: bz0, x1: bx1, y1: by1, z1: bz1 };
    if (!this.store.canEdit(bx0 - blur, bz0 - blur, bx1 + blur, bz1 + blur)) return false;
    const sx = bx1 - bx0 + 1 + 2 * blur, sy = by1 - by0 + 1 + 2 * blur, sz = bz1 - bz0 + 1 + 2 * blur;
    const src = this.store.copyBox(bx0 - blur, by0 - blur, bz0 - blur, sx, sy, sz);
    for (let i = 0; i < src.length; i++) if (src[i] !== src[i]) return false; // unknown voxels
    // separable box average: x, then y, then z (same result as the 3D box)
    const box1 = (inp: Float32Array, out: Float32Array, stride: number, len: number, count: (n: number) => number): void => {
      const w = 2 * blur + 1;
      for (let n = 0; n < inp.length; n++) {
        const p = count(n);
        if (p < blur || p >= len - blur) { out[n] = inp[n]; continue; }
        let sum = 0;
        for (let o = -blur; o <= blur; o++) sum += inp[n + o * stride];
        out[n] = sum / w;
      }
    };
    const t1 = new Float32Array(src.length), t2 = new Float32Array(src.length);
    box1(src, t1, 1, sx, (n) => n % sx);
    box1(t1, t2, sx, sy, (n) => Math.floor(n / sx) % sy);
    box1(t2, t1, sx * sy, sz, (n) => Math.floor(n / (sx * sy)));
    const r2 = radius * radius;
    return this.apply(box, (x, y, z, v) => {
      const d2 = (x - c.x) ** 2 + (y - c.y) ** 2 + (z - c.z) ** 2;
      if (d2 > r2) return v;
      const f = clamp(1 - d2 / r2, 0, 1);
      const avg = t1[x - bx0 + blur + sx * (y - by0 + blur + sy * (z - bz0 + blur))];
      return v + (avg - v) * f;
    });
  }

  /** Flatten toward the plane y = flatY around c (spirit.gd Tool.FLATTEN): fill below, shave above. */
  flatten(c: Vec3, flatY: number, radius: number, strength: number): boolean {
    const p = v3(c.x, flatY, c.z);
    const ok = this.sphere(v3(p.x, p.y - radius * 1.6, p.z), radius * 1.6, 'add', strength);
    return this.sphere(v3(p.x, p.y + radius * 1.65, p.z), radius * 1.6, 'remove', strength) || ok;
  }

  /** spirit.gd _solid_count: how many of 7^3 sample points in the brush's box are rock. */
  solidCount(c: Vec3, r: number): number {
    const SAMPLES = 7;
    const ext = r * 1.35;
    const step = (ext * 2) / SAMPLES;
    let n = 0;
    for (let i = 0; i < SAMPLES; i++)
      for (let j = 0; j < SAMPLES; j++)
        for (let k = 0; k < SAMPLES; k++) {
          const v = this.store.get(
            Math.floor(c.x - ext + (i + 0.5) * step),
            Math.floor(c.y - ext + (j + 0.5) * step),
            Math.floor(c.z - ext + (k + 0.5) * step),
          );
          if (v < 0) n++;
        }
    return n;
  }

  /** Volume (m³) of one solidCount sample cell. */
  cellVolume(r: number): number {
    const step = (r * 1.35 * 2) / 7;
    return step * step * step;
  }

  // ---- undo snapshots -------------------------------------------------------------------------

  newSnapshot(): Snapshot {
    return { tiles: new Map() };
  }

  /** Save (once) every 8 m tile an edit around `center` (radius r) is about to touch. */
  saveTiles(snap: Snapshot, center: Vec3, r: number): void {
    const lx = Math.floor((center.x - r) / TILE), ly = Math.floor((center.y - r) / TILE), lz = Math.floor((center.z - r) / TILE);
    const hx = Math.floor((center.x + r) / TILE), hy = Math.floor((center.y + r) / TILE), hz = Math.floor((center.z + r) / TILE);
    for (let x = lx; x <= hx; x++)
      for (let y = ly; y <= hy; y++)
        for (let z = lz; z <= hz; z++) {
          const k = `${x},${y},${z}`;
          if (snap.tiles.has(k)) continue;
          snap.tiles.set(k, { x: x * TILE, y: y * TILE, z: z * TILE, data: this.store.copyBox(x * TILE, y * TILE, z * TILE, TILE, TILE, TILE) });
        }
  }

  /** Put every saved tile back. */
  restore(snap: Snapshot): void {
    for (const t of snap.tiles.values()) {
      this.store.pasteBox(t.x, t.y, t.z, TILE, TILE, TILE, t.data);
      this.onEdited({ x0: t.x, y0: t.y, z0: t.z, x1: t.x + TILE - 1, y1: t.y + TILE - 1, z1: t.z + TILE - 1 });
    }
  }

  // ---- composite shapes (spirit.gd) -----------------------------------------------------------

  /** do_stairs geometry: b clamped to at most 45° (Godot allows ~48°, but on the web navmesh a steeper or
   *  narrower flight breaks into pieces somewhere along a long run and the pilgrims stop halfway up).
   *  Returns the clamped end, or null if too short. */
  static stairsEnd(a: Vec3, b: Vec3): Vec3 | null {
    const flat = Math.hypot(b.x - a.x, b.z - a.z);
    if (flat < 1) return null;
    return v3(b.x, clamp(b.y, a.y - flat * STAIRS_SLOPE, a.y + flat * STAIRS_SLOPE), b.z);
  }

  /** Stairs: 0.45 m steps, ~2.3 m wide (two tread capsules side by side, so a flight standing free over a drop
   *  stays one walkable strip after the navmesh's slope and edge filters), a short landing at the top; all
   *  treads first, then headroom cut through rock. */
  stairs(a: Vec3, bIn: Vec3): boolean {
    const b = TerrainEditor.stairsEnd(a, bIn);
    if (!b) return false;
    const rise = b.y - a.y;
    const n = Math.max(2, Math.ceil(Math.abs(rise) / 0.45));
    const dx = (b.x - a.x) / n, dz = (b.z - a.z) / n;
    const step = Math.hypot(dx, dz) || 1;
    const ux = dx / step, uz = dz / step;
    const sx = -uz * STAIRS_HALF, sz = ux * STAIRS_HALF;
    for (const pass of ['add', 'remove'] as const) {
      for (let i = 0; i <= n; i++) {
        // i === n: the landing, level with the top step, 1 m on
        const top = a.y + (rise * Math.min(i + 1, n)) / n;
        const cx = i < n ? a.x + dx * (i + 0.5) : b.x + ux * 0.5, cz = i < n ? a.z + dz * (i + 0.5) : b.z + uz * 0.5;
        const hx = i < n ? dx * 0.45 : ux * 0.5, hz = i < n ? dz * 0.45 : uz * 0.5;
        for (const o of [-1, 1]) {
          const ox = cx + sx * o, oz = cz + sz * o;
          if (pass === 'add') {
            const y = top - 1.1;
            this.path([v3(ox - hx, y, oz - hz), v3(ox + hx, y, oz + hz)], [1.05, 1.05], 'add');
          } else {
            const y = top + 1.5;
            this.path([v3(ox - hx * 0.9, y, oz - hz * 0.9), v3(ox + hx * 0.9, y, oz + hz * 0.9)], [1.2, 1.2], 'remove');
          }
        }
      }
    }
    return true;
  }

  static bridgePoint(a: Vec3, b: Vec3, t: number): Vec3 {
    const d = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    return v3(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t + Math.sin(t * Math.PI) * d * 0.04, a.z + (b.z - a.z) * t);
  }

  /** Bridge: a thick arched deck, its crown shaved flat, then smoothed (spirit.gd _do_bridge). */
  bridge(a: Vec3, b: Vec3): boolean {
    const length = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    if (length < 1) return false;
    const n = Math.max(3, Math.floor(length));
    const deck: Vec3[] = [], radii: number[] = [];
    for (let i = 0; i <= n; i++) {
      const p = TerrainEditor.bridgePoint(a, b, i / n);
      deck.push(v3(p.x, p.y - 1.0, p.z));
      radii.push(i !== 0 && i !== n ? 1.6 : 1.9);
    }
    if (!this.path(deck, radii, 'add')) return false;
    const shave: Vec3[] = [], shaveR: number[] = [];
    for (let i = 1; i < n; i++) {
      const p = TerrainEditor.bridgePoint(a, b, i / n);
      shave.push(v3(p.x, p.y + 1.7, p.z));
      shaveR.push(1.6);
    }
    if (shave.length >= 2) this.path(shave, shaveR, 'remove');
    for (let i = 0; i <= n; i++) this.smoothSphere(TerrainEditor.bridgePoint(a, b, i / n), 2.2, 1);
    return true;
  }

  /** do_tunnel geometry: max ~28° slope. Returns the clamped end, or null if too short. */
  static tunnelEnd(a: Vec3, b: Vec3): Vec3 | null {
    const flat = Math.hypot(b.x - a.x, b.z - a.z);
    if (flat < 1) return null;
    const maxRise = flat * 0.53;
    return v3(b.x, clamp(b.y, a.y - maxRise, a.y + maxRise), b.z);
  }

  /** Tunnel: a smooth walkable corridor, then a lower wider floor pass, then smoothing. */
  tunnel(a: Vec3, bIn: Vec3): boolean {
    const b = TerrainEditor.tunnelEnd(a, bIn);
    if (!b) return false;
    const length = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    const n = Math.max(3, Math.floor(length / 1.5));
    const lerp = (t: number, dy: number): Vec3 => v3(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t + dy, a.z + (b.z - a.z) * t);
    const pts: Vec3[] = [], r: number[] = [], fl: Vec3[] = [], fr: number[] = [];
    for (let i = 0; i <= n; i++) {
      pts.push(lerp(i / n, 1.45)); r.push(1.7);
      fl.push(lerp(i / n, 0.95)); fr.push(1.3);
    }
    if (!this.path(pts, r, 'remove')) return false;
    this.path(fl, fr, 'remove');
    for (let i = 0; i <= n; i++) this.smoothSphere(lerp(i / n, 1.2), 2.4, 1);
    return true;
  }
}

/** Inigo Quilez's exact round-cone SDF (godot_voxel SdfRoundCone). */
function roundCone(a: Vec3, b: Vec3, r1: number, r2: number): (x: number, y: number, z: number) => number {
  const bax = b.x - a.x, bay = b.y - a.y, baz = b.z - a.z;
  const l2 = bax * bax + bay * bay + baz * baz;
  const rr = r1 - r2;
  const a2 = l2 - rr * rr;
  const il2 = l2 > 0 ? 1 / l2 : 0;
  return (x, y, z) => {
    const pax = x - a.x, pay = y - a.y, paz = z - a.z;
    if (l2 < 1e-8) return Math.hypot(pax, pay, paz) - r1;
    const yy = pax * bax + pay * bay + paz * baz;
    const z0 = yy - l2;
    const qx = pax * l2 - bax * yy, qy = pay * l2 - bay * yy, qz = paz * l2 - baz * yy;
    const x2 = qx * qx + qy * qy + qz * qz;
    const y2 = yy * yy * l2;
    const z2 = z0 * z0 * l2;
    const k = Math.sign(rr) * rr * rr * x2;
    if (Math.sign(z0) * a2 * z2 > k) return Math.sqrt(x2 + z2) * il2 - r2;
    if (Math.sign(yy) * a2 * y2 < k) return Math.sqrt(x2 + y2) * il2 - r1;
    return (Math.sqrt(x2 * a2 * il2) + yy * rr) * il2 - r1;
  };
}

export { CHUNK };
