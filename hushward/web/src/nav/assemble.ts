// VoxelStore.assemble, split by z-slabs so the main thread can spread one padded grid over several frames.
import { CHUNK, EXACT_BAND, MISSING, P, PAD, colKey, quant } from '../world/constants';
import type { VoxelStore } from '../world/VoxelStore';

const C = CHUNK;
const fdiv = (v: number): number => Math.floor(v / C);

/** Fill rows k0..k1-1 (z) of the padded P³ grid around level-0 chunk (cx, cy, cz); MISSING where unknown. */
export function assembleSlab(st: VoxelStore, cx: number, cy: number, cz: number, out: Int16Array, k0: number, k1: number): void {
  const X0 = cx * C - PAD, Y0 = cy * C - PAD, Z0 = cz * C - PAD;
  for (let k = k0; k < k1; k++) {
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
        const d = st.getChunk(ocx, ocy, ocz, false);
        if (d) {
          const src = lx + C * (ly + C * lz);
          out.set(d.subarray(src, src + run), dst);
        } else {
          const hm = st.hmaps.get(colKey(ocx, ocz));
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
}
