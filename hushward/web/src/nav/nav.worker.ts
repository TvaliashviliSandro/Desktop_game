/// <reference lib="webworker" />
// Navmesh worker (nav_baker.gd): meshes the live voxels of one 32 m column with Surface Nets (one ring of
// extra quads so neighbouring tiles join) and bakes a Recast/Detour tile from it. Nothing of this runs on
// the main thread: it only assembles voxel grids it already has (or none: then the generator fills in here)
// and adds the finished tile to its NavMesh.
import {
  init as recastInit, RecastChunkyTriMesh, TrianglesArray, VerticesArray, type RecastPolyMesh,
  freeCompactHeightfield, freeContourSet, freeHeightfield, freePolyMesh, freePolyMeshDetail, type RecastPolyMeshDetail,
} from '@recast-navigation/core';
import { buildTiledNavMeshRcConfig, generateTileNavMeshData } from '@recast-navigation/generators';
import recastWasm from '@recast-navigation/wasm/wasm';
import { CHUNK, CRAG_AMP, MISSING, P, P3, PAD, SDF_Q_INV, chunkKey, quant } from '../world/constants';
import { TerrainGenerator } from '../world/generator';
import { meshSurfaceNets } from '../world/surfaceNets';
import { VoxelStore } from '../world/VoxelStore';
import { NAV, TILE, type NavReply, type NavRequest, type TileDebug } from './protocol';

let gen: TerrainGenerator | null = null;
/** player-edited chunks (the truth wherever they exist) */
const overrides = new Map<string, Int16Array>();
let rcConfig: ReturnType<typeof buildTiledNavMeshRcConfig>['config'] | null = null;
let ready: Promise<void> | null = null;

const fgrid = new Float32Array(P3);
const qgrid = new Int16Array(P3);
/** copies of the level-0 columns the main thread has loaded (edits included): no generator work there */
const mirror = new VoxelStore();
const hcol = new Float32Array(P * P);

function post(r: NavReply, transfer: Transferable[] = []): void {
  (self as unknown as Worker).postMessage(r, transfer);
}

async function setup(seed: number): Promise<void> {
  gen = new TerrainGenerator(seed);
  await recastInit(recastWasm);
  const climb = Math.floor(NAV.agentMaxClimb / NAV.ch);
  rcConfig = buildTiledNavMeshRcConfig({
    recastConfig: {
      cs: NAV.cs, ch: NAV.ch, tileSize: TILE / NAV.cs, borderSize: 0,
      walkableSlopeAngle: NAV.agentMaxSlope,
      walkableHeight: Math.ceil(NAV.agentHeight / NAV.ch),
      walkableClimb: climb,
      walkableRadius: Math.ceil(NAV.agentRadius / NAV.cs),
      maxEdgeLen: 0,
      maxSimplificationError: NAV.edgeMaxError,
      minRegionArea: NAV.regionMinSize,
      mergeRegionArea: NAV.regionMergeSize,
      maxVertsPerPoly: 6,
      detailSampleDist: NAV.detailSampleDistance,
      detailSampleMaxError: NAV.detailSampleMaxError,
    },
    navMeshBounds: [[0, 0, 0], [TILE, 10, TILE]],
  }).config;
  post({ type: 'ready' });
}

/** The column's surface as world-space triangles (Surface Nets with a one-cell overlap ring). */
function meshColumn(cx: number, cz: number): { pos: Float32Array; idx: Int32Array } {
  const g = gen!;
  const X0 = cx * CHUNK, Z0 = cz * CHUNK;
  // generated heights over the padded column
  let hmin = Infinity, hmax = -Infinity;
  for (let k = 0; k < P; k++)
    for (let i = 0; i < P; i++) {
      const h = g.height2d(X0 + i - PAD, Z0 + k - PAD);
      hcol[i + P * k] = h;
      if (h < hmin) hmin = h;
      if (h > hmax) hmax = h;
    }
  const cys = new Set<number>();
  for (let cy = Math.floor((hmin - CRAG_AMP - 3) / CHUNK); cy <= Math.floor((hmax + CRAG_AMP + 3) / CHUNK); cy++) cys.add(cy);
  // edited chunks in this column or touching its padding
  for (const k of overrides.keys()) {
    const [ox, oy, oz] = k.split(',').map(Number);
    if (Math.abs(ox - cx) <= 1 && Math.abs(oz - cz) <= 1) cys.add(oy);
  }
  const mirrored = mirror.isColumnLoaded(cx, cz);
  const parts: { p: Float32Array; i: Uint16Array | Uint32Array; n: number }[] = [];
  let nv = 0, ni = 0;
  for (const cy of [...cys].sort((a, b) => a - b)) {
    const Y0 = cy * CHUNK;
    const q = mirrored ? mirror.assemble(cx, cy, cz, qgrid) : null;
    for (let k = 0; k < P; k++)
      for (let i = 0; i < P; i++) {
        const wx = X0 + i - PAD, wz = Z0 + k - PAD;
        const h = hcol[i + P * k];
        const ocx = Math.floor(wx / CHUNK), ocz = Math.floor(wz / CHUNK);
        for (let j = 0; j < P; j++) {
          const n = i + P * (j + P * k);
          let v = q ? q[n] : MISSING;
          if (v === MISSING) {
            const wy = Y0 + j - PAD;
            const o = overrides.size ? overrides.get(chunkKey(ocx, Math.floor(wy / CHUNK), ocz)) : undefined;
            if (o) {
              const lx = wx - ocx * CHUNK, ly = wy - Math.floor(wy / CHUNK) * CHUNK, lz = wz - ocz * CHUNK;
              v = o[lx + CHUNK * (ly + CHUNK * lz)];
            } else v = quant(g.sdfWithH(wx, wy, wz, h));
          }
          fgrid[n] = v * SDF_Q_INV;
        }
      }
    const m = meshSurfaceNets(fgrid, 1, true);
    if (!m) continue;
    const p = m.positions;
    for (let v = 0; v < m.vertexCount; v++) {
      p[v * 3] += X0;
      p[v * 3 + 1] += Y0;
      p[v * 3 + 2] += Z0;
    }
    parts.push({ p, i: m.indices, n: m.vertexCount });
    nv += m.vertexCount;
    ni += m.indexCount;
  }
  const pos = new Float32Array(nv * 3);
  const idx = new Int32Array(ni);
  let ov = 0, oi = 0;
  for (const pt of parts) {
    pos.set(pt.p.subarray(0, pt.n * 3), ov * 3);
    for (let k = 0; k < pt.i.length; k++) idx[oi++] = pt.i[k] + ov;
    ov += pt.n;
  }
  return { pos, idx };
}

/** Boulders as boxes of their size (x, y, z, r per obstacle): Recast sees a block nobody can climb. */
function addBoxes(pos: Float32Array, idx: Int32Array, ob: number[]): { pos: Float32Array; idx: Int32Array } {
  const n = ob.length / 4;
  const np = new Float32Array(pos.length + n * 24), ni = new Int32Array(idx.length + n * 36);
  np.set(pos);
  ni.set(idx);
  const F = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7];
  let v = pos.length / 3, o = idx.length;
  for (let i = 0; i < n; i++) {
    const [x, y, z, r] = ob.slice(i * 4, i * 4 + 4);
    const base = v;
    for (const [sy, corners] of [[-r, 0], [r * 1.6, 1]] as const) {
      void corners;
      for (const [sx, sz] of [[-r, -r], [r, -r], [r, r], [-r, r]]) {
        np[v * 3] = x + sx; np[v * 3 + 1] = y + sy; np[v * 3 + 2] = z + sz;
        v++;
      }
    }
    for (const f of F) ni[o++] = base + f;
  }
  return { pos: np, idx: ni };
}

/** Height of the actual (Surface Nets) ground nearest to y at (x, z): the walk view is draped on it.
 *  Recast's detail heights sit on the voxelised spans, ~0.25-0.5 m above the real surface on slopes. */
function groundLookup(pos: Float32Array, idx: Int32Array): (x: number, y: number, z: number) => number {
  const cells = new Map<number, number[]>();
  const key = (cx: number, cz: number): number => (cx + 4096) * 8192 + (cz + 4096);
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
    const x0 = Math.floor(Math.min(pos[a], pos[b], pos[c])), x1 = Math.floor(Math.max(pos[a], pos[b], pos[c]));
    const z0 = Math.floor(Math.min(pos[a + 2], pos[b + 2], pos[c + 2])), z1 = Math.floor(Math.max(pos[a + 2], pos[b + 2], pos[c + 2]));
    for (let cz = z0; cz <= z1; cz++) for (let cx = x0; cx <= x1; cx++) {
      const k = key(cx, cz);
      let l = cells.get(k);
      if (!l) cells.set(k, (l = []));
      l.push(t);
    }
  }
  return (x, y, z) => {
    const l = cells.get(key(Math.floor(x), Math.floor(z)));
    if (!l) return y;
    let best = y, bd = 1.2;
    for (const t of l) {
      const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
      const ax = pos[a], az = pos[a + 2], bx = pos[b], bz = pos[b + 2], cx = pos[c], cz = pos[c + 2];
      const den = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(den) < 1e-9) continue;
      const u = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / den;
      const v = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / den;
      if (u < -1e-4 || v < -1e-4 || u + v > 1 + 1e-4) continue;
      const h = u * pos[a + 1] + v * pos[b + 1] + (1 - u - v) * pos[c + 1];
      const d = Math.abs(h - y);
      if (d < bd) { bd = d; best = h; }
    }
    return best;
  };
}

/** walk_view.gd data. Godot's navmesh polygons are Recast's *detail* triangles (they follow the ground within
 *  a few cm); the coarse polygons only touch the ground at their corners and float over / cut through bumps.
 *  So the view is drawn from the detail mesh: fill triangles (x,y,z per vertex) with a 0/1 rim flag per vertex
 *  and the polygon each triangle belongs to (the view hides polygons the pilgrims can't use), plus the outer
 *  edges (sides with no neighbour) as draped segments with their polygon. */
function debugFrom(pm: RecastPolyMesh, dm: RecastPolyMeshDetail | null | undefined, ground: (x: number, y: number, z: number) => number): TileDebug {
  const nvp = pm.nvp(), np = pm.npolys(), nvt = pm.nverts();
  const bmin = pm.bmin(), cs = pm.cs(), ch = pm.ch();
  const vx = new Float32Array(nvt * 3);
  for (let v = 0; v < nvt; v++) {
    vx[v * 3] = bmin.x + pm.verts(v * 3) * cs;
    vx[v * 3 + 1] = bmin.y + (pm.verts(v * 3 + 1) + 1) * ch; // +1: like Detour, the surface sits a cell up
    vx[v * 3 + 2] = bmin.z + pm.verts(v * 3 + 2) * cs;
  }
  // rim sides of each polygon (x0, z0, x1, z1)
  const rims: number[][] = [];
  const polys: number[][] = [];
  for (let p = 0; p < np; p++) {
    const base = p * nvp * 2;
    const vs: number[] = [];
    for (let j = 0; j < nvp; j++) {
      const v = pm.polys(base + j);
      if (v === 0xffff) break;
      vs.push(v);
    }
    const r: number[] = [];
    for (let j = 0; j < vs.length; j++) {
      if (pm.polys(base + nvp + j) !== 0xffff) continue;
      const a = vs[j], b = vs[(j + 1) % vs.length];
      r.push(vx[a * 3], vx[a * 3 + 2], vx[b * 3], vx[b * 3 + 2]);
    }
    rims.push(r);
    polys.push(vs);
  }
  const onRim = (p: number, x: number, z: number): boolean => {
    const r = rims[p];
    for (let k = 0; k < r.length; k += 4) {
      const ax = r[k], az = r[k + 1], bx = r[k + 2], bz = r[k + 3];
      const ex = bx - ax, ez = bz - az, l2 = ex * ex + ez * ez || 1;
      const t = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / l2));
      if (Math.hypot(ax + ex * t - x, az + ez * t - z) < 0.13) return true;
    }
    return false;
  };
  const fill: number[] = [], rim: number[] = [], tpoly: number[] = [], edges: number[] = [], epoly: number[] = [];
  if (dm && dm.nmeshes() === np) {
    for (let p = 0; p < np; p++) {
      const vb = dm.meshes(p * 4), tb = dm.meshes(p * 4 + 2), tn = dm.meshes(p * 4 + 3);
      for (let t = 0; t < tn; t++) {
        const ti = (tb + t) * 4;
        const ids = [dm.tris(ti), dm.tris(ti + 1), dm.tris(ti + 2)];
        const flags = dm.tris(ti + 3);
        const P = ids.map((i) => { const x = dm.verts((vb + i) * 3), z = dm.verts((vb + i) * 3 + 2); return [x, ground(x, dm.verts((vb + i) * 3 + 1), z), z]; });
        for (const k of [0, 2, 1]) {
          fill.push(P[k][0], P[k][1], P[k][2]);
          rim.push(rims[p].length && onRim(p, P[k][0], P[k][2]) ? 1 : 0);
        }
        tpoly.push(p);
        if (!rims[p].length) continue;
        for (let e = 0; e < 3; e++) {
          if (!((flags >> (e * 2)) & 3)) continue; // not on the polygon's boundary
          const a = P[e], b = P[(e + 1) % 3];
          if (!onRim(p, (a[0] + b[0]) / 2, (a[2] + b[2]) / 2)) continue;
          edges.push(a[0], a[1], a[2], b[0], b[1], b[2]);
          epoly.push(p);
        }
      }
    }
  } else {
    // no detail mesh: the coarse polygons, fan-triangulated
    for (let p = 0; p < np; p++) {
      const vs = polys[p];
      for (let k = 1; k < vs.length - 1; k++) {
        for (const v of [vs[0], vs[k + 1], vs[k]]) {
          fill.push(vx[v * 3], vx[v * 3 + 1], vx[v * 3 + 2]);
          rim.push(onRim(p, vx[v * 3], vx[v * 3 + 2]) ? 1 : 0);
        }
        tpoly.push(p);
      }
    }
  }
  return { fill: new Float32Array(fill), rim: new Uint8Array(rim), poly: new Uint16Array(tpoly), edges: new Float32Array(edges), edgePoly: new Uint16Array(epoly) };
}

/** Centre of every polygon (Detour keeps the poly mesh's order): x, y, z per polygon. */
function polyCenters(pm: RecastPolyMesh): Float32Array {
  const nvp = pm.nvp(), np = pm.npolys();
  const bmin = pm.bmin(), cs = pm.cs(), ch = pm.ch();
  const out = new Float32Array(np * 3);
  for (let p = 0; p < np; p++) {
    let x = 0, y = 0, z = 0, n = 0;
    for (let j = 0; j < nvp; j++) {
      const v = pm.polys(p * nvp * 2 + j);
      if (v === 0xffff) break;
      x += pm.verts(v * 3);
      y += pm.verts(v * 3 + 1);
      z += pm.verts(v * 3 + 2);
      n++;
    }
    out[p * 3] = bmin.x + (x / n) * cs;
    out[p * 3 + 1] = bmin.y + (y / n + 1) * ch;
    out[p * 3 + 2] = bmin.z + (z / n) * cs;
  }
  return out;
}

function bake(tx: number, tz: number, genN: number, wantDebug: boolean, obstacles: number[]): void {
  const t0 = performance.now();
  let { pos, idx } = meshColumn(tx, tz);
  if (obstacles.length) ({ pos, idx } = addBoxes(pos, idx, obstacles));
  const t1 = performance.now();
  const reply = (data: Uint8Array | null, polys: number, debug: TileDebug | null, error?: string, centers: Float32Array | null = null): void => {
    const tr: Transferable[] = [];
    if (data) tr.push(data.buffer);
    if (centers) tr.push(centers.buffer);
    if (debug) tr.push(debug.fill.buffer, debug.rim.buffer, debug.edges.buffer, debug.poly.buffer, debug.edgePoly.buffer);
    post({ type: 'tile', tx, tz, gen: genN, data, polys, tris: idx.length / 3, msMesh: t1 - t0, msBake: performance.now() - t1, debug, centers, error }, tr);
  };
  if (idx.length === 0) return reply(null, 0, null);
  let ymin = Infinity, ymax = -Infinity;
  for (let v = 1; v < pos.length; v += 3) {
    if (pos[v] < ymin) ymin = pos[v];
    if (pos[v] > ymax) ymax = pos[v];
  }
  const verts = new VerticesArray();
  verts.copy(pos);
  const tris = new TrianglesArray();
  tris.copy(idx);
  const chunky = new RecastChunkyTriMesh();
  try {
    if (!chunky.init(verts, tris, idx.length / 3, 256)) return reply(null, 0, null, 'chunky');
    const r = generateTileNavMeshData(verts, tris, rcConfig!, chunky, {
      x: tx, y: tz, bmin: [tx * TILE, ymin - 1, tz * TILE], bmax: [(tx + 1) * TILE, ymax + 2, (tz + 1) * TILE],
    }, { buildBvTree: true }, true);
    const pm = r.intermediates.polyMesh;
    const npolys = pm ? pm.npolys() : 0;
    const debug = wantDebug && pm ? debugFrom(pm, r.intermediates.polyMeshDetail, groundLookup(pos, idx)) : null;
    const centers = pm ? polyCenters(pm) : null;
    // free the intermediates we kept for the debug view
    const it = r.intermediates;
    freeAll(it);
    if (!r.success) return reply(null, 0, null, r.error);
    if (!r.data) return reply(null, 0, debug);
    const bytes = r.data.toTypedArray().slice();
    r.data.destroy();
    reply(bytes, npolys, debug, undefined, centers);
  } finally {
    chunky.destroy();
    verts.destroy();
    tris.destroy();
  }
}

// keepIntermediates=true leaves these alive: free them here
function freeAll(it: { heightfield?: unknown; compactHeightfield?: unknown; contourSet?: unknown; polyMesh?: unknown; polyMeshDetail?: unknown }): void {
  if (it.heightfield) freeHeightfield(it.heightfield as never);
  if (it.compactHeightfield) freeCompactHeightfield(it.compactHeightfield as never);
  if (it.contourSet) freeContourSet(it.contourSet as never);
  if (it.polyMesh) freePolyMesh(it.polyMesh as never);
  if (it.polyMeshDetail) freePolyMeshDetail(it.polyMeshDetail as never);
}

self.onmessage = async (e: MessageEvent<NavRequest>) => {
  const m = e.data;
  if (m.type === 'init') {
    ready = setup(m.seed);
    return;
  }
  await ready;
  if (m.type === 'edits') {
    for (const c of m.chunks) overrides.set(chunkKey(c.cx, c.cy, c.cz), c.data);
  } else if (m.type === 'column') {
    if (mirror.isColumnLoaded(m.cx, m.cz)) mirror.removeColumn(m.cx, m.cz);
    mirror.addColumn(m.cx, m.cz, m.hmap, m.chunks);
  } else if (m.type === 'drop') {
    for (const c of m.cols) mirror.removeColumn(c.cx, c.cz);
  } else if (m.type === 'bake') {
    try {
      bake(m.tx, m.tz, m.gen, m.debug, m.obstacles ?? []);
    } catch (err) {
      post({ type: 'tile', tx: m.tx, tz: m.tz, gen: m.gen, data: null, polys: 0, tris: 0, msMesh: 0, msBake: 0, debug: null, centers: null, error: String(err) });
    }
  }
};
