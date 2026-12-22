// NavBaker: port of nav_baker.gd. A tiled Recast/Detour navmesh over the live voxel terrain.
//
// Godot baked one box around the pilgrims and their goal (meshing on a worker thread, Recast on its own
// thread, but a main-thread voxel copy that hitched). Here the box is split into 32 m tiles (one per voxel
// column) and each tile is meshed + baked in nav.worker.ts. The main thread only assembles the voxel grids
// it already holds (≤ 1 column per frame, measured) and adds finished tiles to its Detour NavMesh, which
// the pilgrims query synchronously (paths are fast; bakes are not).
//
//   nav.cover(points)        ask for tiles covering these points (+ MARGIN, clamped like Godot): cheap, call often
//   nav.notifyEdit(box)      terrain changed: rebake the touched tiles after a 0.35 s debounce
//   nav.findPath(a, b, out)  straight path (Godot NavigationAgent3D path) + reachability of b
//   nav.closestPoint(p)      nearest navmesh point (map_get_closest_point)
//   nav.onBaked(fn)          a tile was added/replaced (walk view, repaths)
import * as THREE from 'three';
import {
  init as recastInit, NavMesh, NavMeshParams, NavMeshQuery, UnsignedCharArray, Detour, statusFailed, QueryFilter,
} from '@recast-navigation/core';
import recastWasm from '@recast-navigation/wasm/wasm';
import { CHUNK, EXACT_BAND, chunkKey, colKey } from '../world/constants';
import type { World } from '../world/World';
import type { EditBox } from '../world/TerrainEditor';
import { TILE, type NavReply, type TileDebug } from './protocol';

/** nav_baker.gd */
export const MAX_HALF_EXTENT = 90;
export const MARGIN = 18;
const EDIT_DEBOUNCE = 0.35;
const MAX_IN_FLIGHT = 2;
const MAX_TILES = 512;
/** main-thread ms per frame for mirroring voxel columns into the worker */
const MIRROR_BUDGET_MS = 1.0;

interface Tile {
  tx: number;
  tz: number;
  /** generation wanted (bumped by edits); `have` = generation of the tile in the navmesh, -1 = none */
  want: number;
  have: number;
  inFlight: boolean;
  ref: number;
  polys: number;
  debug: TileDebug | null;
  used: number;
  /** polygon centres from the worker (x, y, z each) and whether each polygon is inside the bake box now */
  centers: Float32Array | null;
  inBox: Uint8Array | null;
}

/** Detour polygon flags: walkable, and walkable but outside Godot's bake box (paths never use those) */
const FLAG_WALK = 1, FLAG_OUTSIDE = 2;

export interface PathResult {
  ok: boolean;
  /** the path ends within `reach` of the target (Godot is_target_reachable) */
  reachable: boolean;
  /** last point of the path (Godot get_final_position) */
  final: THREE.Vector3;
}

const tkey = (tx: number, tz: number): string => `${tx},${tz}`;

/** nav_baker.gd cover(): the points' bounds grown by MARGIN (12 m more below and above), clamped around the centre */
function needBox(x0: number, z0: number, x1: number, z1: number, y0: number, y1: number): { cx: number; cz: number; cy: number; hx: number; hz: number; hy: number } {
  x0 -= MARGIN; z0 -= MARGIN; x1 += MARGIN; z1 += MARGIN;
  y0 -= MARGIN + 12; y1 += MARGIN + 12;
  return {
    cx: (x0 + x1) / 2, cz: (z0 + z1) / 2, cy: (y0 + y1) / 2,
    hx: Math.min((x1 - x0) / 2, MAX_HALF_EXTENT), hz: Math.min((z1 - z0) / 2, MAX_HALF_EXTENT), hy: Math.min((y1 - y0) / 2, 70),
  };
}

export class NavBaker {
  ready = false;
  bakeCount = 0;
  lastBakeMs = 0;
  /** bumped every time the navmesh changes (pilgrims repath) */
  version = 0;
  /** main-thread ms spent by the baker in the worst frame since reset (perf tests) */
  worstMainMs = 0;
  lastMainMs = 0;
  /** worker ms (mesh + bake) of the last tiles */
  stats = { tiles: 0, workerMs: 0, worstWorkerMs: 0, mirrorMs: 0, worstMirrorMs: 0, columnsSent: 0, addMs: 0, worstAddMs: 0 };
  /** ask the worker for the walk-view polygons with each tile (small) */
  debugWanted = true;
  /** navmesh obstacles (section B: game.boulders.obstacles) */
  obstacles: (() => { position: THREE.Vector3; radius: number }[]) | null = null;

  readonly tiles = new Map<string, Tile>();
  private worker: Worker;
  private navMesh: NavMesh | null = null;
  private query: NavMeshQuery | null = null;
  private filter: QueryFilter | null = null;
  /** every polygon, in or out of the box: for a pilgrim left outside it (the box is clamped to 180 m) */
  private anyFilter: QueryFilter | null = null;
  private inFlight = 0;
  private box = { x0: 0, z0: 0, x1: 0, z1: 0, set: false };
  /** nav_baker.gd _box: the sticky bake box (points + MARGIN, clamped, then grown 10 m; replaced only when the
   *  needed box no longer fits). Godot's navmesh is exactly this box; here every tile it touches is baked, and
   *  the polygons outside it are flagged off, so paths are the ones Godot finds: no 150 m detours around the
   *  mountain through tiles that happen to be cached from earlier, which split the group and lead it away. */
  readonly gbox = { x0: 0, y0: 0, z0: 0, x1: 0, y1: 0, z1: 0, set: false };
  /** tiles whose polygon flags must be brought in line with the box (a few per frame) */
  private flagsDirty = new Set<Tile>();
  private boxPts: THREE.Vector3[] = [];
  private editT = -1;
  private dirtyChunks = new Set<string>();
  private dirtyTiles = new Set<string>();
  private results: NavReply[] = [];
  private listeners: ((tx: number, tz: number) => void)[] = [];
  private frame = 0;
  private bakeStart = new Map<string, number>();

  constructor(private world: World, seed: number) {
    this.worker = new Worker(new URL('./nav.worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e: MessageEvent<NavReply>) => this.results.push(e.data);
    this.worker.onerror = (e) => console.error('nav worker error', e.message);
    this.worker.postMessage({ type: 'init', seed });
    // edits restored from a save: the worker needs them where the main thread has no voxels
    const chunks = [...world.store.edited].map(([k, d]) => {
      const [cx, cy, cz] = k.split(',').map(Number);
      return { cx, cy, cz, data: d.slice() };
    });
    if (chunks.length) this.worker.postMessage({ type: 'edits', chunks }, chunks.map((c) => c.data.buffer));
    void this.initDetour();
  }

  private async initDetour(): Promise<void> {
    await recastInit(recastWasm);
    // Grow the wasm heap once, now (behind the loading screen): growing it later, when a tile is added
    // mid-journey, copies the whole heap on the main thread (the 10-20 ms addTile frames).
    const pre = new UnsignedCharArray();
    pre.resize(32 << 20);
    pre.destroy();
    const nm = new NavMesh();
    const params = NavMeshParams.create({ orig: { x: 0, y: 0, z: 0 }, tileWidth: TILE, tileHeight: TILE, maxTiles: MAX_TILES, maxPolys: 1 << 13 });
    if (!nm.initTiled(params)) throw new Error('navmesh init failed');
    this.navMesh = nm;
    this.query = new NavMeshQuery(nm, { maxNodes: 8192 });
    this.filter = this.query.defaultFilter;
    this.filter.excludeFlags = FLAG_OUTSIDE;
    this.anyFilter = new QueryFilter();
    this.anyFilter.includeFlags = 0xffff;
    this.anyFilter.excludeFlags = 0;
    this.ready = true;
  }

  onBaked(fn: (tx: number, tz: number) => void): () => void {
    this.listeners.push(fn);
    return () => (this.listeners = this.listeners.filter((f) => f !== fn));
  }

  /** nav_baker.gd cover(): the tiles of the box around these points must be baked. */
  cover(points: THREE.Vector3[]): void {
    if (!points.length) return;
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (const p of points) {
      x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x);
      z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z);
    }
    let y0 = Infinity, y1 = -Infinity;
    for (const p of points) {
      y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y);
    }
    const { cx, cz, cy, hx, hz, hy } = needBox(x0, z0, x1, z1, y0, y1);
    const g = this.gbox;
    if (!(g.set && cx - hx >= g.x0 && cx + hx <= g.x1 && cz - hz >= g.z0 && cz + hz <= g.z1 && cy - hy >= g.y0 && cy + hy <= g.y1)) {
      // only when the needed box is not already inside the current one: the new box, grown 10 m
      Object.assign(g, { x0: cx - hx - 10, x1: cx + hx + 10, z0: cz - hz - 10, z1: cz + hz + 10, y0: cy - hy - 10, y1: cy + hy + 10, set: true });
      for (const t of this.tiles.values()) if (t.ref) this.flagsDirty.add(t);
      this.version++;
    }
    this.box = { x0: g.x0, z0: g.z0, x1: g.x1, z1: g.z1, set: true };
    this.boxPts = points;
    for (let tz = Math.floor(this.box.z0 / TILE); tz <= Math.floor(this.box.z1 / TILE); tz++)
      for (let tx = Math.floor(this.box.x0 / TILE); tx <= Math.floor(this.box.x1 / TILE); tx++) {
        const k = tkey(tx, tz);
        let t = this.tiles.get(k);
        if (!t) this.tiles.set(k, (t = { tx, tz, want: 0, have: -1, inFlight: false, ref: 0, polys: 0, debug: null, used: 0, centers: null, inBox: null }));
        t.used = this.frame;
      }
  }

  /** Forget the sticky box: the next cover() fits it to its points again (beacon candidates were covered
   *  while one was chosen; keeping their wider box would let paths wander far around the mountain). */
  resetBox(): void {
    this.gbox.set = false;
  }

  /** Every tile of the current box is baked and up to date (no partial-coverage "stuck"). */
  coverComplete(): boolean {
    if (!this.box.set) return false;
    for (const t of this.tiles.values()) if (t.used === this.frame && (t.have < t.want || t.have < 0)) return false;
    return this.flagsDirty.size === 0;
  }

  isTileBakedAt(x: number, z: number): boolean {
    const t = this.tiles.get(tkey(Math.floor(x / TILE), Math.floor(z / TILE)));
    return !!t && t.have >= 0;
  }

  /** nav_baker.gd notify_edit(): rebake what the edit touched (debounced). */
  notifyEdit(boxOrCenter: EditBox | THREE.Vector3, radius = 0): void {
    const b: EditBox = 'x0' in boxOrCenter ? boxOrCenter : {
      x0: Math.floor(boxOrCenter.x - radius), y0: Math.floor(boxOrCenter.y - radius), z0: Math.floor(boxOrCenter.z - radius),
      x1: Math.ceil(boxOrCenter.x + radius), y1: Math.ceil(boxOrCenter.y + radius), z1: Math.ceil(boxOrCenter.z + radius),
    };
    for (let cz = Math.floor((b.z0 - 2) / CHUNK); cz <= Math.floor((b.z1 + 2) / CHUNK); cz++)
      for (let cy = Math.floor((b.y0 - 2) / CHUNK); cy <= Math.floor((b.y1 + 2) / CHUNK); cy++)
        for (let cx = Math.floor((b.x0 - 2) / CHUNK); cx <= Math.floor((b.x1 + 2) / CHUNK); cx++) this.dirtyChunks.add(`${cx},${cy},${cz}`);
    // a tile reads its column plus a 1-2 m ring of the neighbours
    for (let tz = Math.floor((b.z0 - 3) / TILE); tz <= Math.floor((b.z1 + 3) / TILE); tz++)
      for (let tx = Math.floor((b.x0 - 3) / TILE); tx <= Math.floor((b.x1 + 3) / TILE); tx++) {
        if (this.tiles.has(tkey(tx, tz))) this.dirtyTiles.add(tkey(tx, tz));
      }
    this.editT = EDIT_DEBOUNCE;
  }

  /** Per frame (real time): results, debounced edits, new bake requests. Main-thread work is measured. */
  update(dt: number): void {
    const t0 = performance.now();
    this.frame++;
    // keep the current box marked as used (cover() may not be called every frame)
    if (this.box.set) for (const t of this.tiles.values()) if (this.inBox(t)) t.used = this.frame;
    let ta = performance.now();
    if (this.ready) this.collect();
    this.phase('collect', ta);
    if (this.editT >= 0) {
      this.editT -= dt;
      ta = performance.now();
      if (this.editT < 0) this.flushEdits();
      this.phase('flush', ta);
    }
    ta = performance.now();
    if (this.ready) this.request();
    this.phase('request', ta);
    ta = performance.now();
    if (this.ready) this.updateFlags(ta);
    this.phase('flags', ta);
    this.evict();
    if (this.frame % 120 === 0) this.dropColumns();
    const ms = performance.now() - t0;
    this.lastMainMs = ms;
    if (ms > this.worstMainMs) this.worstMainMs = ms;
  }

  /** worst ms per phase of update() */
  readonly phases: Record<string, number> = {};
  private phase(name: string, t0: number): void {
    const ms = performance.now() - t0;
    if (!(ms <= (this.phases[name] ?? 0))) this.phases[name] = +ms.toFixed(2);
  }

  private inBox(t: Tile): boolean {
    const b = this.box;
    return (t.tx + 1) * TILE > b.x0 && t.tx * TILE <= b.x1 && (t.tz + 1) * TILE > b.z0 && t.tz * TILE <= b.z1;
  }

  private flushEdits(): void {
    const chunks: { cx: number; cy: number; cz: number; data: Int16Array }[] = [];
    for (const k of this.dirtyChunks) {
      const d = this.world.store.edited.get(k);
      if (!d) continue;
      const [cx, cy, cz] = k.split(',').map(Number);
      chunks.push({ cx, cy, cz, data: d.slice() });
    }
    this.dirtyChunks.clear();
    if (chunks.length) this.worker.postMessage({ type: 'edits', chunks }, chunks.map((c) => c.data.buffer));
    for (const k of this.dirtyTiles) {
      const t = this.tiles.get(k);
      if (t) t.want++;
    }
    this.dirtyTiles.clear();
  }

  /** a tile whose voxel grids are being assembled, one chunk per frame */
  /** columns the worker holds a copy of, with the store's edit serial at the time they were sent */
  private sentCols = new Map<string, number>();
  /** the tile being prepared (its columns are being mirrored into the worker, a few per frame) */
  private pending: Tile | null = null;

  private request(): void {
    if (!this.pending) {
      if (this.inFlight >= MAX_IN_FLIGHT || this.editT >= 0) return;
      let best: Tile | null = null, bestD = Infinity;
      for (const t of this.tiles.values()) {
        if (t.inFlight || t.have >= t.want && t.have >= 0) continue;
        if (t.used !== this.frame) continue;
        const cx = (t.tx + 0.5) * TILE, cz = (t.tz + 0.5) * TILE;
        let d = Infinity;
        for (const p of this.boxPts) d = Math.min(d, Math.hypot(p.x - cx, p.z - cz));
        if (t.have >= 0) d -= 1000; // stale tiles the pilgrims stand on come first
        if (d < bestD) { bestD = d; best = t; }
      }
      if (!best) return;
      best.inFlight = true;
      this.inFlight++;
      this.bakeStart.set(tkey(best.tx, best.tz), performance.now());
      this.pending = best;
    }
    // Mirror the tile's column and its 8 neighbours (the padding reaches into them) into the worker:
    // plain copies of chunk arrays the main thread already has (~20 µs per 64 KB chunk), within a budget.
    const t = this.pending;
    const ta = performance.now();
    const st = this.world.store;
    for (let dz = -1; dz <= 1; dz++)
      for (let dx = -1; dx <= 1; dx++) {
        const cx = t.tx + dx, cz = t.tz + dz;
        const k = colKey(cx, cz);
        if (!st.hmaps.has(k)) continue; // not loaded here: the worker generates it (+ edits)
        const serial = st.colEditSerial.get(k) ?? 0;
        if (this.sentCols.get(k) === serial) continue;
        if (performance.now() - ta > MIRROR_BUDGET_MS) {
          this.phaseMs(ta);
          return; // more next frame
        }
        this.sendColumn(cx, cz, serial);
      }
    this.phaseMs(ta);
    this.pending = null;
    // resting boulders are obstacles (boulders.gd add_to_nav_source)
    const obstacles: number[] = [];
    for (const o of this.obstacles?.() ?? []) {
      const x0 = t.tx * TILE - o.radius - 2, z0 = t.tz * TILE - o.radius - 2;
      if (o.position.x > x0 && o.position.x < x0 + TILE + 2 * o.radius + 4 && o.position.z > z0 && o.position.z < z0 + TILE + 2 * o.radius + 4)
        obstacles.push(o.position.x, o.position.y, o.position.z, o.radius);
    }
    this.worker.postMessage({ type: 'bake', tx: t.tx, tz: t.tz, gen: t.want, debug: this.debugWanted, obstacles });
  }

  private phaseMs(ta: number): void {
    const ms = performance.now() - ta;
    this.stats.mirrorMs = ms;
    this.stats.worstMirrorMs = Math.max(this.stats.worstMirrorMs, ms);
  }

  private sendColumn(cx: number, cz: number, serial: number): void {
    const st = this.world.store;
    const k = colKey(cx, cz);
    const chunks: { cy: number; data: Int16Array }[] = [];
    const hm = st.hmaps.get(k)!;
    let hmin = Infinity, hmax = -Infinity;
    for (let i = 0; i < hm.length; i++) {
      if (hm[i] < hmin) hmin = hm[i];
      if (hm[i] > hmax) hmax = hm[i];
    }
    // every stored chunk row of this column (the store keeps the ones near the surface + edited ones)
    const cy0 = Math.floor((hmin - EXACT_BAND - 4) / CHUNK), cy1 = Math.floor((hmax + EXACT_BAND + 4) / CHUNK);
    const rows = new Set<number>();
    for (let cy = cy0; cy <= cy1; cy++) rows.add(cy);
    const ed = st.editedCols.get(k);
    if (ed) for (const cy of ed) rows.add(cy);
    for (const cy of rows) {
      const d = st.chunks.get(chunkKey(cx, cy, cz));
      if (d) chunks.push({ cy, data: d.slice() });
    }
    const h = hm.slice();
    this.worker.postMessage({ type: 'column', cx, cz, hmap: h, chunks }, [h.buffer, ...chunks.map((c) => c.data.buffer)]);
    this.sentCols.set(k, serial);
    this.stats.columnsSent++;
  }

  /** Columns the main thread unloaded: the worker drops its copy too (edits stay in its overrides). */
  private dropColumns(): void {
    const st = this.world.store;
    const gone: { cx: number; cz: number }[] = [];
    for (const k of this.sentCols.keys()) {
      if (st.hmaps.has(k)) continue;
      const [cx, cz] = k.split(',').map(Number);
      gone.push({ cx, cz });
      this.sentCols.delete(k);
    }
    if (gone.length) this.worker.postMessage({ type: 'drop', cols: gone });
  }

  private collect(): void {
    // add at most 1 tile per frame (addTile links neighbours: cheap, but keep frames flat)
    let n = 0;
    while (this.results.length && n < 1) {
      const r = this.results.shift()!;
      if (r.type !== 'tile') continue;
      n++;
      this.inFlight--;
      const k = tkey(r.tx, r.tz);
      const t = this.tiles.get(k);
      if (r.error) console.warn('nav tile', k, r.error);
      const ms = r.msMesh + r.msBake;
      this.stats.tiles++;
      this.stats.workerMs = ms;
      this.stats.worstWorkerMs = Math.max(this.stats.worstWorkerMs, ms);
      if (!t) continue;
      t.inFlight = false;
      const ta = performance.now();
      if (t.ref) {
        this.navMesh!.removeTile(t.ref);
        t.ref = 0;
      }
      if (r.data && r.data.length) {
        const arr = new UnsignedCharArray();
        arr.copy(r.data);
        const res = this.navMesh!.addTile(arr, Detour.DT_TILE_FREE_DATA, 0);
        if (statusFailed(res.status)) {
          console.warn('addTile failed', k, res.status);
          arr.destroy();
        } else {
          t.ref = res.tileRef;
          // every polygon starts walkable (generator flags = 1): flag off the ones outside the box right away
          t.centers = r.centers;
          t.inBox = r.centers ? new Uint8Array(r.centers.length / 3).fill(1) : null;
          this.flagsDirty.delete(t);
          this.flagTile(t);
        }
        // the wrapper's array object is released by Detour (DT_TILE_FREE_DATA) with the tile
      }
      this.stats.addMs = performance.now() - ta;
      this.stats.worstAddMs = Math.max(this.stats.worstAddMs, this.stats.addMs);
      t.polys = r.polys;
      t.debug = r.debug;
      t.have = r.gen;
      this.bakeCount++;
      this.lastBakeMs = performance.now() - (this.bakeStart.get(k) ?? performance.now());
      this.version++;
      for (const l of this.listeners) l(r.tx, r.tz);
    }
  }

  /** Flag the polygons of dirty tiles in or out of the bake box, within ~1 ms a frame (setPolyFlags only for
   *  the ones that change: tiles well inside or well outside the box cost a loop over their centres). */
  private updateFlags(t0: number): void {
    let changed = false;
    for (const t of this.flagsDirty) {
      this.flagsDirty.delete(t);
      changed = this.flagTile(t) || changed;
      if (performance.now() - t0 > 1.0) break;
    }
    if (changed) this.version++;
  }

  private flagTile(t: Tile): boolean {
    const c = t.centers, inb = t.inBox;
    if (!t.ref || !c || !inb) return false;
    const nm = this.navMesh!;
    const tile = nm.getTileByRef(t.ref);
    if (!tile) return false;
    const base = nm.getPolyRefBase(tile);
    const g = this.gbox;
    let changed = false;
    for (let i = 0; i < inb.length; i++) {
      const x = c[i * 3], y = c[i * 3 + 1], z = c[i * 3 + 2];
      const want = x >= g.x0 && x <= g.x1 && z >= g.z0 && z <= g.z1 && y >= g.y0 && y <= g.y1 ? 1 : 0;
      if (want === inb[i]) continue;
      inb[i] = want;
      nm.setPolyFlags(base + i, want ? FLAG_WALK : FLAG_OUTSIDE);
      changed = true;
    }
    return changed;
  }

  /** Forget far tiles when there are too many (Detour has room for MAX_TILES). */
  private evict(): void {
    if (this.tiles.size < MAX_TILES - 64 || this.frame % 60) return;
    const b = this.box;
    const cx = (b.x0 + b.x1) / 2, cz = (b.z0 + b.z1) / 2;
    const list = [...this.tiles.values()].filter((t) => !t.inFlight && t.used !== this.frame);
    list.sort((a, c) => Math.hypot(c.tx * TILE - cx, c.tz * TILE - cz) - Math.hypot(a.tx * TILE - cx, a.tz * TILE - cz));
    for (const t of list.slice(0, 128)) {
      if (t.ref) this.navMesh!.removeTile(t.ref);
      this.flagsDirty.delete(t);
      this.tiles.delete(tkey(t.tx, t.tz));
    }
    this.version++;
  }

  private ext = { x: 2, y: 4, z: 2 };
  private extEnd = { x: 6, y: 12, z: 6 };
  private extFar = { x: 40, y: 40, z: 40 };

  /** Nearest navmesh point within (6, 12, 6) m, or null (NavigationServer3D.map_get_closest_point). */
  closestPoint(p: THREE.Vector3, out = new THREE.Vector3(), ext = this.extEnd): THREE.Vector3 | null {
    if (!this.query) return null;
    const r = this.query.findNearestPoly(p, { halfExtents: ext });
    if (!r.success || !r.nearestRef) return null;
    return out.set(r.nearestPoint.x, r.nearestPoint.y, r.nearestPoint.z);
  }

  /**
   * Straight path from `from` to `to` into `out` (reused Vector3s). Like a NavigationAgent3D path: when the
   * target can't be reached the path ends at the closest reachable point (Detour partial path).
   */
  path(from: THREE.Vector3, to: THREE.Vector3, out: THREE.Vector3[], reach = 1.2): PathResult {
    const res: PathResult = { ok: false, reachable: false, final: from.clone() };
    out.length = 0;
    const q = this.query;
    if (!q) return res;
    let filter = this.filter!;
    let s = q.findNearestPoly(from, { halfExtents: this.ext, filter });
    if (!s.success || !s.nearestRef) {
      // a pilgrim outside the (clamped) bake box: Godot left them without a navmesh, standing; here they find
      // their way back over the tiles that are still loaded
      filter = this.anyFilter!;
      s = q.findNearestPoly(from, { halfExtents: this.ext, filter });
    }
    if (!s.success || !s.nearestRef) return res;
    let e = q.findNearestPoly(to, { halfExtents: this.extEnd, filter });
    // Godot asks the whole map for the point closest to the target (map_get_closest_point): a goal far from
    // any walkable ground (a spire, a ledge) still gets a route toward the nearest ground around it
    if (!e.success || !e.nearestRef) e = q.findNearestPoly(to, { halfExtents: this.extFar, filter });
    let endRef = e.success ? e.nearestRef : 0;
    let endPos = e.success && endRef ? e.nearestPoint : to;
    if (!endRef) {
      // goal outside the baked area: head for the reachable point closest to it
      endRef = s.nearestRef;
      endPos = s.nearestPoint;
    }
    const fp = q.findPath(s.nearestRef, endRef, s.nearestPoint, endPos, { maxPathPolys: 1024, filter });
    if (!fp.success || fp.polys.size <= 0) {
      fp.polys.destroy();
      return res;
    }
    let goal = endPos;
    const last = fp.polys.get(fp.polys.size - 1);
    if (last !== endRef || !e.success || !e.nearestRef) {
      const c = q.closestPointOnPoly(last, to);
      if (c.success) goal = c.closestPoint;
    }
    const sp = q.findStraightPath(s.nearestPoint, goal, fp.polys, { maxStraightPathPoints: 256 });
    fp.polys.destroy();
    if (sp.success) {
      for (let i = 0; i < sp.straightPathCount; i++) out.push(new THREE.Vector3(sp.straightPath.get(i * 3), sp.straightPath.get(i * 3 + 1), sp.straightPath.get(i * 3 + 2)));
    }
    sp.straightPath.destroy();
    sp.straightPathFlags.destroy();
    sp.straightPathRefs.destroy();
    if (!out.length) return res;
    res.ok = true;
    res.final.copy(out[out.length - 1]);
    const f = res.final;
    res.reachable = Math.hypot(f.x - to.x, f.z - to.z) <= reach && Math.abs(f.y - to.y) < 2.5;
    return res;
  }

  /** Detour ref of the first polygon of a tile (walk view), 0 when the tile isn't in the navmesh. */
  tileBase(k: string): number {
    const t = this.tiles.get(k);
    if (!t?.ref || !this.navMesh) return 0;
    const tile = this.navMesh.getTileByRef(t.ref);
    return tile ? this.navMesh.getPolyRefBase(tile) : 0;
  }

  /** Every polygon (inside the bake box) the pilgrims standing at these points can walk to: the walk view
   *  shows only those (islands nobody can reach and ground outside the box are what Detour never uses). */
  reachable(points: THREE.Vector3[]): Set<number> | null {
    const q = this.query;
    if (!q || !this.filter) return null;
    const set = new Set<number>();
    for (const p of points) {
      const s = q.findNearestPoly(p, { halfExtents: this.ext, filter: this.filter });
      if (!s.success || !s.nearestRef || set.has(s.nearestRef)) continue;
      const r = q.findPolysAroundCircle(s.nearestRef, s.nearestPoint, 1000, { filter: this.filter, maxPolys: 8192 });
      if (!r.success) continue;
      for (let i = 0; i < r.resultCount; i++) set.add(r.resultRefs[i]);
    }
    return set;
  }

  /** Centres of the polygons the group at `from` can walk to (over the current box), for choosing a beacon
   *  site when none of the drawn candidates can be reached. */
  reachableSpots(from: THREE.Vector3): THREE.Vector3[] {
    const set = this.reachable([from]);
    const out: THREE.Vector3[] = [];
    if (!set || !this.navMesh) return out;
    for (const [k, t] of this.tiles) {
      const c = t.centers;
      if (!c) continue;
      const base = this.tileBase(k);
      if (!base) continue;
      for (let i = 0; i < c.length / 3; i++) if (set.has(base + i)) out.push(new THREE.Vector3(c[i * 3], c[i * 3 + 1], c[i * 3 + 2]));
    }
    return out;
  }

  /**
   * Would `to` be reachable once the bake box is fitted to `points` (the group + `to`)? While a beacon is
   * chosen the box is stretched over every candidate, so a plain path() can find a route that leaves the
   * box the group will really have (its polygons get flagged off right after): the beacon then sits on a
   * step nobody can reach. The route is searched over every polygon, then every corner must lie in that box.
   */
  reachableInBox(from: THREE.Vector3, to: THREE.Vector3, points: THREE.Vector3[], reach = 2.5): boolean {
    let x0 = to.x, z0 = to.z, x1 = to.x, z1 = to.z, y0 = to.y, y1 = to.y;
    for (const p of points) {
      x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z);
      y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y);
    }
    const b = needBox(x0, z0, x1, z1, y0, y1);
    // the box once it is set: grown 10 m (cover())
    const bx0 = b.cx - b.hx - 10, bx1 = b.cx + b.hx + 10, bz0 = b.cz - b.hz - 10, bz1 = b.cz + b.hz + 10, by0 = b.cy - b.hy - 10, by1 = b.cy + b.hy + 10;
    const keep = this.filter;
    if (!keep || !this.anyFilter) return false;
    const out: THREE.Vector3[] = [];
    this.filter = this.anyFilter;
    let r: PathResult;
    try {
      r = this.path(from, to, out, reach);
    } finally {
      this.filter = keep;
    }
    if (!r.reachable) return false;
    return out.every((p) => p.x >= bx0 && p.x <= bx1 && p.z >= bz0 && p.z <= bz1 && p.y >= by0 && p.y <= by1);
  }

  /** Section B's shape (shades, ledges): a fresh straight path, [] when there is none. */
  findPath(from: THREE.Vector3, to: THREE.Vector3): THREE.Vector3[] {
    const out: THREE.Vector3[] = [];
    this.path(from, to, out);
    return out;
  }

  dispose(): void {
    this.worker.terminate();
    this.query?.destroy();
    this.navMesh?.destroy();
  }
}
