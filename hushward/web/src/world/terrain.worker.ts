/// <reference lib="webworker" />
// Terrain worker: generates SDF samples with the Godot generator graph and meshes them with Surface Nets.
// Everything heavy for the terrain happens here; the main thread only uploads the results.
import { CHUNK, EXACT_BAND, CRAG_AMP, MISSING, P, P3, PAD, SDF_Q_INV, quant, chunkKey } from './constants';
import { TerrainGenerator } from './generator';
import { meshSurfaceNets, type MeshData } from './surfaceNets';
import type { ChunkResult, ColumnJob, Job, JobResult, RemeshJob } from './protocol';

let gen: TerrainGenerator | null = null;
const getGen = (seed: number): TerrainGenerator => {
  if (!gen || gen.seed !== (seed | 0)) gen = new TerrainGenerator(seed);
  return gen;
};

const qgrid = new Int16Array(P3);
const fgrid = new Float32Array(P3);

function runColumn(job: ColumnJob): JobResult {
  const t0 = performance.now();
  const g = getGen(job.seed);
  const s = 1 << job.level;
  const S = CHUNK * s;
  const X0 = job.cx * S, Z0 = job.cz * S;
  const hmap = new Float32Array(P * P);
  let hmin = Infinity, hmax = -Infinity;
  for (let k = 0; k < P; k++)
    for (let i = 0; i < P; i++) {
      const h = g.height2d(X0 + (i - PAD) * s, Z0 + (k - PAD) * s);
      hmap[i + P * k] = h;
      if (h < hmin) hmin = h;
      if (h > hmax) hmax = h;
    }
  const margin = CRAG_AMP + 1 + 2 * s;
  let cyMin = Math.floor((hmin - margin) / S);
  let cyMax = Math.floor((hmax + margin) / S);
  if (job.extraYMin <= job.extraYMax) {
    cyMin = Math.min(cyMin, Math.floor((job.extraYMin - 2 * s) / S));
    cyMax = Math.max(cyMax, Math.floor((job.extraYMax + 2 * s) / S));
  }
  let dMin = cyMin, dMax = cyMax;
  if (job.wantData) {
    dMin = Math.min(cyMin, Math.floor((hmin - EXACT_BAND - 2) / S));
    dMax = Math.max(cyMax, Math.floor((hmax + EXACT_BAND + 2) / S));
  }
  // edited level-0 chunks inside this column's padded region
  const ov = new Map<string, Int16Array>();
  const ovCols = new Set<string>();
  for (const o of job.overrides) {
    ov.set(chunkKey(o.cx, o.cy, o.cz), o.data);
    ovCols.add(o.cx + ',' + o.cz);
  }
  const chunks: ChunkResult[] = [];
  for (let cy = dMin; cy <= dMax; cy++) {
    const Y0 = cy * S;
    for (let k = 0; k < P; k++) {
      const wz = Z0 + (k - PAD) * s;
      for (let i = 0; i < P; i++) {
        const wx = X0 + (i - PAD) * s;
        const h = hmap[i + P * k];
        const hasOv = ovCols.size > 0 && ovCols.has(Math.floor(wx / CHUNK) + ',' + Math.floor(wz / CHUNK));
        for (let j = 0; j < P; j++) {
          const wy = Y0 + (j - PAD) * s;
          const n = i + P * (j + P * k);
          let q: number;
          const o = hasOv ? ov.get(chunkKey(Math.floor(wx / CHUNK), Math.floor(wy / CHUNK), Math.floor(wz / CHUNK))) : undefined;
          if (o) {
            const lx = wx - Math.floor(wx / CHUNK) * CHUNK, ly = wy - Math.floor(wy / CHUNK) * CHUNK, lz = wz - Math.floor(wz / CHUNK) * CHUNK;
            q = o[lx + CHUNK * (ly + CHUNK * lz)];
          } else {
            q = quant(g.sdfWithH(wx, wy, wz, h));
          }
          qgrid[n] = q;
          fgrid[n] = q * SDF_Q_INV;
        }
      }
    }
    let data: Int16Array | null = null;
    if (job.wantData) {
      data = new Int16Array(CHUNK * CHUNK * CHUNK);
      for (let z = 0; z < CHUNK; z++)
        for (let y = 0; y < CHUNK; y++) {
          const src = PAD + P * (y + PAD + P * (z + PAD));
          data.set(qgrid.subarray(src, src + CHUNK), CHUNK * (y + CHUNK * z));
        }
    }
    let mesh: MeshData | null = null;
    if (cy >= cyMin && cy <= cyMax) mesh = meshSurfaceNets(fgrid, s, job.level > 0);
    if (mesh || data) chunks.push({ cy, mesh, data });
  }
  return { type: 'column', id: job.id, level: job.level, cx: job.cx, cz: job.cz, hmap, hmin, hmax, chunks, ms: performance.now() - t0 };
}

function runRemesh(job: RemeshJob): JobResult {
  const t0 = performance.now();
  const g = getGen(job.seed);
  const X0 = job.cx * CHUNK, Y0 = job.cy * CHUNK, Z0 = job.cz * CHUNK;
  const grid = job.grid;
  for (let k = 0; k < P; k++)
    for (let i = 0; i < P; i++) {
      let h = NaN;
      for (let j = 0; j < P; j++) {
        const n = i + P * (j + P * k);
        let q = grid[n];
        if (q === MISSING) {
          const wx = X0 + i - PAD, wy = Y0 + j - PAD, wz = Z0 + k - PAD;
          if (h !== h) h = g.height2d(wx, wz);
          q = quant(g.sdfWithH(wx, wy, wz, h));
        }
        fgrid[n] = q * SDF_Q_INV;
      }
    }
  const mesh = meshSurfaceNets(fgrid, 1, false);
  return { type: 'remesh', id: job.id, cx: job.cx, cy: job.cy, cz: job.cz, mesh, ms: performance.now() - t0 };
}

function transferables(r: JobResult): Transferable[] {
  const out: Transferable[] = [];
  const addMesh = (m: MeshData | null): void => {
    if (!m) return;
    out.push(m.positions.buffer, m.normals.buffer, m.indices.buffer);
  };
  if (r.type === 'column') {
    out.push(r.hmap.buffer);
    for (const c of r.chunks) {
      addMesh(c.mesh);
      if (c.data) out.push(c.data.buffer);
    }
  } else addMesh(r.mesh);
  return out;
}

self.onmessage = (e: MessageEvent<Job>) => {
  const job = e.data;
  const r = job.type === 'column' ? runColumn(job) : runRemesh(job);
  (self as unknown as Worker).postMessage(r, transferables(r));
};
