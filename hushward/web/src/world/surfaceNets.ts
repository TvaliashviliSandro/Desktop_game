// Surface Nets mesher (runs in workers). Smooth vertices (one per surface cell, at the mean of its
// edge crossings) and smooth normals (trilinear blend of central-difference gradients at the cell corners).
//
// Input: a padded grid of P^3 SDF samples (metres, negative = rock), sample (i, j, k) at local
// coordinate (i - PAD, j - PAD, k - PAD) * stride. Each chunk owns the edges whose base sample is in
// [0, CHUNK) on every axis, so neighbouring chunks of the same level join seamlessly.
// `overlap` widens that to [-1, CHUNK] (one extra ring of quads) for coarse LOD chunks: their skirt
// hides cracks against a finer neighbour.
import { CHUNK, P, PAD } from './constants';

export interface MeshData {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint16Array | Uint32Array;
  vertexCount: number;
  indexCount: number;
}

const CORNERS = [
  [0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0],
  [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1],
];
// the 12 cell edges as corner index pairs
const EDGES = [
  [0, 1], [2, 3], [4, 5], [6, 7], // x
  [0, 2], [1, 3], [4, 6], [5, 7], // y
  [0, 4], [1, 5], [2, 6], [3, 7], // z
];

// scratch buffers, reused between calls in the same worker
let vPos = new Float32Array(3 * 8192);
let vNrm = new Float32Array(3 * 8192);
let idx = new Uint32Array(6 * 8192);
const cellVert = new Int32Array(P * P * P);
const gx = new Float32Array(P * P * P);
const gy = new Float32Array(P * P * P);
const gz = new Float32Array(P * P * P);

function grow(): void {
  const np = new Float32Array(vPos.length * 2); np.set(vPos); vPos = np;
  const nn = new Float32Array(vNrm.length * 2); nn.set(vNrm); vNrm = nn;
}
function growIdx(): void {
  const ni = new Uint32Array(idx.length * 2); ni.set(idx); idx = ni;
}

/** Returns null when the grid has no surface in this chunk's range. */
export function meshSurfaceNets(grid: Float32Array, stride: number, overlap: boolean): MeshData | null {
  const lo = overlap ? -1 : 0; // edge base range [lo, hi)
  const hi = overlap ? CHUNK + 1 : CHUNK;
  const cLo = lo - 1; // cell range [cLo, hi)
  // quick reject: any sign change at all?
  let neg = false, pos = false;
  for (let k = cLo + PAD; k <= hi + PAD; k++)
    for (let j = cLo + PAD; j <= hi + PAD; j++) {
      const row = (j + P * k) * P;
      for (let i = cLo + PAD; i <= hi + PAD; i++) {
        if (grid[row + i] < 0) neg = true; else pos = true;
      }
      if (neg && pos) break;
    }
  if (!(neg && pos)) return null;

  const SY = P, SZ = P * P;
  // gradients at the samples we need (cells cLo..hi-1 → corners cLo..hi)
  for (let k = cLo + PAD; k <= hi + PAD; k++)
    for (let j = cLo + PAD; j <= hi + PAD; j++)
      for (let i = cLo + PAD; i <= hi + PAD; i++) {
        const n = i + P * (j + P * k);
        const xm = i > 0 ? n - 1 : n, xp = i < P - 1 ? n + 1 : n;
        const ym = j > 0 ? n - SY : n, yp = j < P - 1 ? n + SY : n;
        const zm = k > 0 ? n - SZ : n, zp = k < P - 1 ? n + SZ : n;
        gx[n] = grid[xp] - grid[xm];
        gy[n] = grid[yp] - grid[ym];
        gz[n] = grid[zp] - grid[zm];
      }

  let vc = 0;
  const cv = new Float32Array(8);
  const co = new Int32Array(8);
  for (let c = 0; c < 8; c++) co[c] = CORNERS[c][0] + CORNERS[c][1] * SY + CORNERS[c][2] * SZ;

  for (let k = cLo; k < hi; k++)
    for (let j = cLo; j < hi; j++)
      for (let i = cLo; i < hi; i++) {
        const base = (i + PAD) + P * ((j + PAD) + P * (k + PAD));
        let mask = 0;
        for (let c = 0; c < 8; c++) {
          const v = grid[base + co[c]];
          cv[c] = v;
          if (v < 0) mask |= 1 << c;
        }
        if (mask === 0 || mask === 255) {
          cellVert[base] = -1;
          continue;
        }
        let sx = 0, sy = 0, sz = 0, cnt = 0;
        for (let e = 0; e < 12; e++) {
          const a = EDGES[e][0], b = EDGES[e][1];
          const ia = (mask >> a) & 1, ib = (mask >> b) & 1;
          if (ia === ib) continue;
          const va = cv[a], vb = cv[b];
          const t = va / (va - vb);
          sx += CORNERS[a][0] + (CORNERS[b][0] - CORNERS[a][0]) * t;
          sy += CORNERS[a][1] + (CORNERS[b][1] - CORNERS[a][1]) * t;
          sz += CORNERS[a][2] + (CORNERS[b][2] - CORNERS[a][2]) * t;
          cnt++;
        }
        const fx = sx / cnt, fy = sy / cnt, fz = sz / cnt;
        // trilinear blend of corner gradients
        let nx = 0, ny = 0, nz = 0;
        for (let c = 0; c < 8; c++) {
          const w = (CORNERS[c][0] ? fx : 1 - fx) * (CORNERS[c][1] ? fy : 1 - fy) * (CORNERS[c][2] ? fz : 1 - fz);
          const n = base + co[c];
          nx += gx[n] * w; ny += gy[n] * w; nz += gz[n] * w;
        }
        const l = Math.hypot(nx, ny, nz) || 1;
        if ((vc + 1) * 3 > vPos.length) grow();
        vPos[vc * 3] = (i + fx) * stride;
        vPos[vc * 3 + 1] = (j + fy) * stride;
        vPos[vc * 3 + 2] = (k + fz) * stride;
        vNrm[vc * 3] = nx / l;
        vNrm[vc * 3 + 1] = ny / l;
        vNrm[vc * 3 + 2] = nz / l;
        cellVert[base] = vc++;
      }

  let ic = 0;
  const quad = (v0: number, v1: number, v2: number, v3: number, flip: boolean): void => {
    if (v0 < 0 || v1 < 0 || v2 < 0 || v3 < 0) return;
    if (ic + 6 > idx.length) growIdx();
    if (flip) {
      idx[ic++] = v0; idx[ic++] = v2; idx[ic++] = v1;
      idx[ic++] = v1; idx[ic++] = v2; idx[ic++] = v3;
    } else {
      idx[ic++] = v0; idx[ic++] = v1; idx[ic++] = v2;
      idx[ic++] = v1; idx[ic++] = v3; idx[ic++] = v2;
    }
  };
  for (let k = lo; k < hi; k++)
    for (let j = lo; j < hi; j++)
      for (let i = lo; i < hi; i++) {
        const n = (i + PAD) + P * ((j + PAD) + P * (k + PAD));
        const s0 = grid[n] < 0;
        // x edge: cells around it differ in y and z
        if (s0 !== grid[n + 1] < 0) {
          quad(cellVert[n - SY - SZ], cellVert[n - SZ], cellVert[n - SY], cellVert[n], !s0);
        }
        // y edge: cells differ in x and z
        if (s0 !== grid[n + SY] < 0) {
          quad(cellVert[n - 1 - SZ], cellVert[n - 1], cellVert[n - SZ], cellVert[n], !s0);
        }
        // z edge: cells differ in x and y
        if (s0 !== grid[n + SZ] < 0) {
          quad(cellVert[n - 1 - SY], cellVert[n - SY], cellVert[n - 1], cellVert[n], !s0);
        }
      }
  if (ic === 0) return null;
  const indices = vc > 65535 ? idx.slice(0, ic) : Uint16Array.from(idx.subarray(0, ic));
  return {
    positions: vPos.slice(0, vc * 3),
    normals: vNrm.slice(0, vc * 3),
    indices,
    vertexCount: vc,
    indexCount: ic,
  };
}
