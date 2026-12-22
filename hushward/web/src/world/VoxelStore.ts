// Main-thread voxel data for the editable (level-0) area, plus the player's edits.
// Chunks are CHUNK^3 Int16 samples (quantized SDF, like godot_voxel), index x + C*(y + C*z).
import { CHUNK, EXACT_BAND, MISSING, P, P3, PAD, SDF_Q_INV, chunkKey, colKey, quant } from './constants';

const C = CHUNK;
const fdiv = (v: number): number => Math.floor(v / C);

export class VoxelStore {
  /** loaded level-0 chunk samples (edited ones are the same arrays as in `edited`) */
  readonly chunks = new Map<string, Int16Array>();
  /** player-edited chunks: kept when their column unloads, saved to IndexedDB */
  readonly edited = new Map<string, Int16Array>();
  /** cy values of edited chunks, per column */
  readonly editedCols = new Map<string, Set<number>>();
  /** generated heights (P×P, stride 1, padded) of every loaded level-0 column */
  readonly hmaps = new Map<string, Float32Array>();
  /** edited chunks waiting to be written to IndexedDB */
  readonly unsaved = new Set<string>();
  /** bumped on every edit; columns remember the last edit that touched them */
  editSerial = 0;
  readonly colEditSerial = new Map<string, number>();

  // one-entry cache for get()
  private lastKey = '';
  private lastData: Int16Array | null = null;

  isColumnLoaded(cx: number, cz: number): boolean {
    return this.hmaps.has(colKey(cx, cz));
  }

  /** A level-0 column arrived from a worker. Data of edited chunks is kept (it is the truth). */
  addColumn(cx: number, cz: number, hmap: Float32Array, chunks: { cy: number; data: Int16Array | null }[]): void {
    this.hmaps.set(colKey(cx, cz), hmap);
    for (const c of chunks) {
      if (!c.data) continue;
      const k = chunkKey(cx, c.cy, cz);
      const e = this.edited.get(k);
      this.chunks.set(k, e ?? c.data);
    }
    const ec = this.editedCols.get(colKey(cx, cz));
    if (ec) for (const cy of ec) this.chunks.set(chunkKey(cx, cy, cz), this.edited.get(chunkKey(cx, cy, cz))!);
    this.lastKey = '';
  }

  removeColumn(cx: number, cz: number): void {
    const ck = colKey(cx, cz);
    this.hmaps.delete(ck);
    for (const k of [...this.chunks.keys()]) {
      const p = k.split(',');
      if (+p[0] === cx && +p[2] === cz) this.chunks.delete(k);
    }
    this.lastKey = '';
  }

  /** Chunk data, creating it lazily (far from the surface the field is y - H) in a loaded column. */
  getChunk(cx: number, cy: number, cz: number, create: boolean): Int16Array | null {
    const k = chunkKey(cx, cy, cz);
    if (k === this.lastKey) return this.lastData;
    let d = this.chunks.get(k) ?? null;
    if (!d && create) {
      const hm = this.hmaps.get(colKey(cx, cz));
      if (hm) {
        d = new Int16Array(C * C * C);
        const y0 = cy * C;
        for (let z = 0; z < C; z++)
          for (let x = 0; x < C; x++) {
            const h = hm[x + PAD + P * (z + PAD)];
            for (let y = 0; y < C; y++) d[x + C * (y + C * z)] = quant(y0 + y - h);
          }
        this.chunks.set(k, d);
      }
    }
    if (d) {
      this.lastKey = k;
      this.lastData = d;
    }
    return d;
  }

  /** SDF at an integer voxel (metres), NaN if unknown. Like VoxelTool.get_voxel_f. */
  get(x: number, y: number, z: number): number {
    const cx = fdiv(x), cy = fdiv(y), cz = fdiv(z);
    const d = this.getChunk(cx, cy, cz, false);
    if (!d) {
      // outside the stored range of a loaded column: far from the surface, y - H
      const hm = this.hmaps.get(colKey(cx, cz));
      if (!hm) return NaN;
      const h = hm[x - cx * C + PAD + P * (z - cz * C + PAD)];
      const v = y - h;
      return v > EXACT_BAND || v < -EXACT_BAND ? v : NaN;
    }
    return d[x - cx * C + C * (y - cy * C + C * (z - cz * C))] * SDF_Q_INV;
  }

  /** Trilinear SDF at any point; NaN where unknown. */
  sample(x: number, y: number, z: number): number {
    const x0 = Math.floor(x), y0 = Math.floor(y), z0 = Math.floor(z);
    const fx = x - x0, fy = y - y0, fz = z - z0;
    const c000 = this.get(x0, y0, z0), c100 = this.get(x0 + 1, y0, z0);
    const c010 = this.get(x0, y0 + 1, z0), c110 = this.get(x0 + 1, y0 + 1, z0);
    const c001 = this.get(x0, y0, z0 + 1), c101 = this.get(x0 + 1, y0, z0 + 1);
    const c011 = this.get(x0, y0 + 1, z0 + 1), c111 = this.get(x0 + 1, y0 + 1, z0 + 1);
    const a = c000 + (c100 - c000) * fx, b = c010 + (c110 - c010) * fx;
    const c = c001 + (c101 - c001) * fx, d = c011 + (c111 - c011) * fx;
    const e = a + (b - a) * fy, f = c + (d - c) * fy;
    return e + (f - e) * fz;
  }

  /** Generated 2D height from a loaded column's map (bilinear), NaN if not loaded. */
  hmapHeight(x: number, z: number): number {
    const cx = fdiv(x), cz = fdiv(z);
    const hm = this.hmaps.get(colKey(cx, cz));
    if (!hm) return NaN;
    const lx = x - cx * C + PAD, lz = z - cz * C + PAD;
    const i = Math.min(P - 2, Math.floor(lx)), k = Math.min(P - 2, Math.floor(lz));
    const fx = lx - i, fz = lz - k;
    const a = hm[i + P * k], b = hm[i + 1 + P * k], c = hm[i + P * (k + 1)], d = hm[i + 1 + P * (k + 1)];
    return (a + (b - a) * fx) * (1 - fz) + (c + (d - c) * fx) * fz;
  }

  /** True if every column touched by the box [min, max] has level-0 data. */
  canEdit(minX: number, minZ: number, maxX: number, maxZ: number): boolean {
    for (let cz = fdiv(Math.floor(minZ)); cz <= fdiv(Math.ceil(maxZ)); cz++)
      for (let cx = fdiv(Math.floor(minX)); cx <= fdiv(Math.ceil(maxX)); cx++) if (!this.isColumnLoaded(cx, cz)) return false;
    return true;
  }

  /** Mark a chunk as edited (persisted, survives unloading). */
  markEdited(cx: number, cy: number, cz: number, d: Int16Array): void {
    const k = chunkKey(cx, cy, cz);
    if (!this.edited.has(k)) {
      this.edited.set(k, d);
      const ck = colKey(cx, cz);
      let s = this.editedCols.get(ck);
      if (!s) this.editedCols.set(ck, (s = new Set()));
      s.add(cy);
    }
    this.unsaved.add(k);
  }

  /**
   * Visit every voxel of the integer box [x0..x1]×[y0..y1]×[z0..z1] (inclusive) in loaded columns,
   * chunk by chunk: fn(x, y, z, value) returns the new SDF value (metres). Marks touched chunks edited.
   */
  edit(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, fn: (x: number, y: number, z: number, v: number) => number): void {
    this.editSerial++;
    for (let cz = fdiv(z0); cz <= fdiv(z1); cz++)
      for (let cx = fdiv(x0); cx <= fdiv(x1); cx++) {
        if (!this.isColumnLoaded(cx, cz)) continue;
        this.colEditSerial.set(colKey(cx, cz), this.editSerial);
        for (let cy = fdiv(y0); cy <= fdiv(y1); cy++) {
          const d = this.getChunk(cx, cy, cz, true)!;
          const bx = cx * C, by = cy * C, bz = cz * C;
          const lx0 = Math.max(x0, bx) - bx, lx1 = Math.min(x1, bx + C - 1) - bx;
          const ly0 = Math.max(y0, by) - by, ly1 = Math.min(y1, by + C - 1) - by;
          const lz0 = Math.max(z0, bz) - bz, lz1 = Math.min(z1, bz + C - 1) - bz;
          let changed = false;
          for (let z = lz0; z <= lz1; z++)
            for (let y = ly0; y <= ly1; y++) {
              const row = C * (y + C * z);
              for (let x = lx0; x <= lx1; x++) {
                const old = d[row + x];
                const nv = quant(fn(bx + x, by + y, bz + z, old * SDF_Q_INV));
                if (nv !== old) {
                  d[row + x] = nv;
                  changed = true;
                }
              }
            }
          if (changed) this.markEdited(cx, cy, cz, d);
        }
      }
  }

  /** Copy the padded P^3 grid around a level-0 chunk (for re-meshing); MISSING where unknown. */
  assemble(cx: number, cy: number, cz: number, out: Int16Array = new Int16Array(P3)): Int16Array {
    const X0 = cx * C - PAD, Y0 = cy * C - PAD, Z0 = cz * C - PAD;
    for (let k = 0; k < P; k++) {
      const wz = Z0 + k;
      const ocz = fdiv(wz), lz = wz - ocz * C;
      for (let j = 0; j < P; j++) {
        const wy = Y0 + j;
        const ocy = fdiv(wy), ly = wy - ocy * C;
        let i = 0;
        while (i < P) {
          const wx = X0 + i;
          const ocx = fdiv(wx), lx = wx - ocx * C;
          const run = Math.min(P - i, C - lx);
          const dst = i + P * (j + P * k);
          const d = this.getChunk(ocx, ocy, ocz, false);
          if (d) {
            const src = lx + C * (ly + C * lz);
            out.set(d.subarray(src, src + run), dst);
          } else {
            const hm = this.hmaps.get(colKey(ocx, ocz));
            for (let r = 0; r < run; r++) {
              let q = MISSING;
              if (hm) {
                const v = wy - hm[lx + r + PAD + P * (lz + PAD)];
                if (v > EXACT_BAND || v < -EXACT_BAND) q = quant(v);
              }
              out[dst + r] = q;
            }
          }
          i += run;
        }
      }
    }
    return out;
  }

  /** Copy the voxels of a box (for undo). */
  copyBox(x0: number, y0: number, z0: number, sx: number, sy: number, sz: number): Float32Array {
    const out = new Float32Array(sx * sy * sz);
    let n = 0;
    for (let z = 0; z < sz; z++) for (let y = 0; y < sy; y++) for (let x = 0; x < sx; x++) out[n++] = this.get(x0 + x, y0 + y, z0 + z);
    return out;
  }

  /** Write back a box copied with copyBox (NaN entries are skipped). */
  pasteBox(x0: number, y0: number, z0: number, sx: number, sy: number, sz: number, src: Float32Array): void {
    this.edit(x0, y0, z0, x0 + sx - 1, y0 + sy - 1, z0 + sz - 1, (x, y, z, v) => {
      const s = src[x - x0 + sx * (y - y0 + sy * (z - z0))];
      return s === s ? s : v;
    });
  }
}
