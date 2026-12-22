// Streams the endless terrain around a focus point as a quadtree of columns (clipmap-like LOD):
// level L cells are CHUNK*2^L metres wide and sampled every 2^L metres, so every column costs the same.
// Level 0 (1 m voxels) is the editable area; its samples are kept on the main thread (VoxelStore).
//
// Main-thread work per frame is bounded: results are consumed within `budgetMs`, at most
// `maxUploads` new meshes per frame, and swaps between LOD levels happen only once the replacing
// columns are ready (no holes, no popping gaps).
import * as THREE from 'three';
import { CHUNK, P3, chunkKey, colKey, nodeKey } from './constants';
import { GeometryPool } from './GeometryPool';
import { WorkerPool } from './WorkerPool';
import type { VoxelStore } from './VoxelStore';
import type { ChunkOverride, ColumnResult, JobResult, RemeshResult } from './protocol';
import type { EditBox } from './TerrainEditor';
import type { MeshData } from './surfaceNets';

export interface StreamerConfig {
  /** horizontal view distance in metres (coarse levels reach this far) */
  viewDistance: number;
  /** a level-L cell splits into 4 finer ones when the focus is closer than lodFactor * its size */
  lodFactor: number;
  /** coarsest level */
  maxLevel: number;
  /** main-thread milliseconds per frame for streaming work */
  budgetMs: number;
  /** new/updated meshes uploaded per frame at most */
  maxUploads: number;
  workers: number;
  shadows: boolean;
}

interface Node {
  key: string;
  level: number;
  cx: number;
  cz: number;
  size: number;
  state: 'loading' | 'ready';
  shown: boolean;
  group: THREE.Group;
  meshes: Map<number, THREE.Mesh>;
  submitSerial: number;
  hmin: number;
  hmax: number;
  pending: ColumnResult | null; // result waiting for upload budget
  pendingIdx: number;
}

const rectDist = (x: number, z: number, x0: number, z0: number, s: number): number => {
  const dx = Math.max(x0 - x, 0, x - (x0 + s));
  const dz = Math.max(z0 - z, 0, z - (z0 + s));
  return Math.hypot(dx, dz);
};

export class ChunkStreamer {
  readonly root = new THREE.Group();
  readonly pool: WorkerPool;
  readonly geoms = new GeometryPool();
  readonly nodes = new Map<string, Node>();
  private desired = new Set<string>();
  private split = new Set<string>();
  private lastFocus = new THREE.Vector3(Infinity, 0, Infinity);
  private focus = new THREE.Vector3();
  private frustum = new THREE.Frustum();
  private tmpBox = new THREE.Box3();
  private jobId = 1;
  private visDirty = true;
  private dirty = new Set<string>(); // level-0 chunk keys to re-mesh
  private remeshInFlight = new Map<string, number>();
  /** stats for the debug overlay */
  stats = { uploads: 0, results: 0, lastMs: 0, maxMs: 0, phaseMax: { desired: 0, consume: 0, vis: 0, remesh: 0 } };

  constructor(
    readonly store: VoxelStore,
    readonly material: THREE.Material,
    readonly seed: number,
    readonly cfg: StreamerConfig,
  ) {
    this.pool = new WorkerPool(cfg.workers);
    this.root.name = 'terrain';
  }

  get queueLength(): number {
    return this.pool.queued + this.pool.inFlight + this.pool.results.length;
  }

  /** True when every desired column is shown (used for the loading screen). */
  isSettled(): boolean {
    for (const k of this.desired) {
      const n = this.nodes.get(k);
      if (!n || !n.shown) return false;
    }
    return this.desired.size > 0;
  }

  /** Fraction of desired columns that are shown. */
  progress(): number {
    let s = 0;
    for (const k of this.desired) if (this.nodes.get(k)?.shown) s++;
    return this.desired.size ? s / this.desired.size : 0;
  }

  /** Level-0 columns near `p` are all loaded (radius in metres). */
  nearReady(p: THREE.Vector3, radius: number): boolean {
    for (let cz = Math.floor((p.z - radius) / CHUNK); cz <= Math.floor((p.z + radius) / CHUNK); cz++)
      for (let cx = Math.floor((p.x - radius) / CHUNK); cx <= Math.floor((p.x + radius) / CHUNK); cx++) {
        const n = this.nodes.get(nodeKey(0, cx, cz));
        if (!n || !n.shown) return false;
      }
    return true;
  }

  // ---------------------------------------------------------------------------------------------

  update(focus: THREE.Vector3, camera: THREE.Camera): void {
    const t0 = performance.now();
    const deadline = t0 + this.cfg.budgetMs;
    this.focus.copy(focus);
    this.frustum.setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));

    const pm = this.stats.phaseMax;
    let t = t0;
    const lap = (k: keyof typeof pm): void => {
      const n = performance.now();
      pm[k] = Math.max(pm[k], n - t);
      t = n;
    };
    if (Math.hypot(focus.x - this.lastFocus.x, focus.z - this.lastFocus.z) > 4) {
      this.lastFocus.copy(focus);
      this.computeDesired();
      this.pool.prune();
    }
    lap('desired');
    this.consumeResults(deadline);
    lap('consume');
    if (this.visDirty) this.updateVisibility();
    lap('vis');
    this.submitRemeshes(deadline);
    lap('remesh');
    const ms = performance.now() - t0;
    this.stats.lastMs = ms;
    this.stats.maxMs = Math.max(this.stats.maxMs * 0.995, ms);
  }

  // ---- quadtree ---------------------------------------------------------------------------------

  private computeDesired(): void {
    const cfg = this.cfg;
    const fx = this.focus.x, fz = this.focus.z;
    const L = cfg.maxLevel;
    const S = CHUNK << L;
    const r = Math.ceil(cfg.viewDistance / S) + 1;
    const rcx = Math.floor(fx / S), rcz = Math.floor(fz / S);
    const want = new Set<string>();
    const split = new Set<string>();
    const visit = (level: number, cx: number, cz: number): void => {
      const s = CHUNK << level;
      const d = rectDist(fx, fz, cx * s, cz * s, s);
      if (level === L && d > cfg.viewDistance) return;
      const key = nodeKey(level, cx, cz);
      // hysteresis: a split cell stays split a little further out
      const thr = cfg.lodFactor * s * (this.split.has(key) ? 1.2 : 1.0);
      if (level > 0 && d < thr) {
        split.add(key);
        for (let k = 0; k < 4; k++) visit(level - 1, cx * 2 + (k & 1), cz * 2 + (k >> 1));
      } else want.add(key);
    };
    for (let z = rcz - r; z <= rcz + r; z++) for (let x = rcx - r; x <= rcx + r; x++) visit(L, x, z);
    this.split = split;
    this.desired = want;
    for (const key of want) {
      if (!this.nodes.has(key)) this.createNode(key);
    }
    // nodes neither wanted nor shown can go right away
    for (const [key, n] of this.nodes) {
      if (!want.has(key) && !n.shown) this.removeNode(n);
    }
    this.visDirty = true;
  }

  private createNode(key: string): void {
    const [lv, rest] = key.split(':');
    const [cx, cz] = rest.split(',').map(Number);
    const level = +lv;
    const size = CHUNK << level;
    const group = new THREE.Group();
    group.visible = false;
    group.name = key;
    const n: Node = {
      key, level, cx, cz, size, state: 'loading', shown: false, group, meshes: new Map(),
      submitSerial: this.store.editSerial, hmin: 0, hmax: 0, pending: null, pendingIdx: 0,
    };
    this.nodes.set(key, n);
    this.root.add(group);
    this.submitColumn(n);
  }

  private submitColumn(n: Node): void {
    // player edits in (or bordering) this column are sent along: the worker uses them instead of the generator
    const pad = 2 << n.level;
    const x0 = Math.floor((n.cx * n.size - pad) / CHUNK), x1 = Math.floor(((n.cx + 1) * n.size + pad) / CHUNK);
    const z0 = Math.floor((n.cz * n.size - pad) / CHUNK), z1 = Math.floor(((n.cz + 1) * n.size + pad) / CHUNK);
    const overrides: ChunkOverride[] = [];
    let yMin = Infinity, yMax = -Infinity;
    for (const [ck, cys] of this.store.editedCols) {
      const [ecx, ecz] = ck.split(',').map(Number);
      if (ecx < x0 || ecx > x1 || ecz < z0 || ecz > z1) continue;
      for (const cy of cys) {
        overrides.push({ cx: ecx, cy, cz: ecz, data: this.store.edited.get(chunkKey(ecx, cy, ecz))!.slice() });
        if (ecx * CHUNK >= n.cx * n.size && ecx * CHUNK < (n.cx + 1) * n.size && ecz * CHUNK >= n.cz * n.size && ecz * CHUNK < (n.cz + 1) * n.size) {
          yMin = Math.min(yMin, cy * CHUNK);
          yMax = Math.max(yMax, (cy + 1) * CHUNK);
        }
      }
    }
    n.submitSerial = this.store.editSerial;
    const id = this.jobId++;
    n.group.userData.jobId = id;
    const box = this.tmpBox;
    this.pool.submit(
      { type: 'column', id, seed: this.seed, level: n.level, cx: n.cx, cz: n.cz, wantData: n.level === 0, overrides, extraYMin: yMin, extraYMax: yMax },
      () => {
        let p = rectDist(this.focus.x, this.focus.z, n.cx * n.size, n.cz * n.size, n.size);
        box.min.set(n.cx * n.size, this.focus.y - 120, n.cz * n.size);
        box.max.set((n.cx + 1) * n.size, this.focus.y + 120, (n.cz + 1) * n.size);
        if (!this.frustum.intersectsBox(box)) p += 150;
        return p;
      },
      () => this.nodes.get(n.key) !== n,
      overrides.map((o) => o.data.buffer),
    );
  }

  private removeNode(n: Node): void {
    this.nodes.delete(n.key);
    this.root.remove(n.group);
    for (const m of n.meshes.values()) this.geoms.release(m.geometry);
    n.meshes.clear();
    if (n.level === 0) {
      this.store.removeColumn(n.cx, n.cz);
      for (const k of [...this.dirty]) {
        const p = k.split(',');
        if (+p[0] === n.cx && +p[2] === n.cz) this.dirty.delete(k);
      }
    }
  }

  private updateVisibility(): void {
    this.visDirty = false;
    const shownStale: Node[] = [];
    const desiredNodes: Node[] = [];
    for (const n of this.nodes.values()) {
      if (this.desired.has(n.key)) desiredNodes.push(n);
      else if (n.shown) shownStale.push(n);
    }
    const overlaps = (a: Node, b: Node): boolean =>
      a.cx * a.size < (b.cx + 1) * b.size && b.cx * b.size < (a.cx + 1) * a.size &&
      a.cz * a.size < (b.cz + 1) * b.size && b.cz * b.size < (a.cz + 1) * a.size;
    const blocked = new Set<Node>();
    for (const x of shownStale) {
      const cover = desiredNodes.filter((d) => overlaps(d, x));
      if (cover.every((d) => d.state === 'ready')) {
        this.removeNode(x);
        for (const d of cover) this.show(d);
      } else for (const d of cover) blocked.add(d);
    }
    for (const d of desiredNodes) if (d.state === 'ready' && !d.shown && !blocked.has(d)) this.show(d);
  }

  private show(n: Node): void {
    n.shown = true;
    n.group.visible = true;
  }

  // ---- results ----------------------------------------------------------------------------------

  private consumeResults(deadline: number): void {
    let uploads = 0;
    const res = this.pool.results;
    // finish partially uploaded columns first
    for (const n of this.nodes.values()) {
      if (n.pending) {
        uploads = this.uploadColumn(n, uploads);
        if (uploads >= this.cfg.maxUploads || performance.now() > deadline) return;
      }
    }
    while (res.length && uploads < this.cfg.maxUploads && performance.now() < deadline) {
      const r = res.shift()!;
      this.stats.results++;
      if (r.type === 'column') uploads = this.onColumn(r, uploads);
      else uploads += this.onRemesh(r);
    }
    this.stats.uploads = uploads;
  }

  private onColumn(r: ColumnResult, uploads: number): number {
    const n = this.nodes.get(nodeKey(r.level, r.cx, r.cz));
    if (!n || n.group.userData.jobId !== r.id) return uploads; // no longer wanted
    n.hmin = r.hmin;
    n.hmax = r.hmax;
    if (n.level === 0) {
      this.store.addColumn(n.cx, n.cz, r.hmap, r.chunks);
      // edits made while this column was being generated (here or next door): re-mesh it
      let stale = false;
      for (let dz = -1; dz <= 1; dz++)
        for (let dx = -1; dx <= 1; dx++)
          if ((this.store.colEditSerial.get(colKey(n.cx + dx, n.cz + dz)) ?? 0) > n.submitSerial) stale = true;
      if (stale) for (const c of r.chunks) this.dirty.add(chunkKey(n.cx, c.cy, n.cz));
    }
    n.pending = r;
    n.pendingIdx = 0;
    return this.uploadColumn(n, uploads);
  }

  private uploadColumn(n: Node, uploads: number): number {
    const r = n.pending!;
    while (n.pendingIdx < r.chunks.length) {
      if (uploads >= this.cfg.maxUploads) return uploads;
      const c = r.chunks[n.pendingIdx++];
      if (!c.mesh) continue;
      this.setChunkMesh(n, c.cy, c.mesh);
      uploads++;
    }
    n.pending = null;
    n.state = 'ready';
    this.visDirty = true;
    return uploads;
  }

  private setChunkMesh(n: Node, cy: number, m: MeshData | null): void {
    const old = n.meshes.get(cy);
    if (!m) {
      if (old) {
        n.group.remove(old);
        this.geoms.release(old.geometry);
        n.meshes.delete(cy);
      }
      return;
    }
    if (old && this.geoms.fill(old.geometry, m)) return;
    const g = this.geoms.acquire(m, n.level === 0 ? 1.3 : 1.0);
    const s = n.size;
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(s / 2, s / 2, s / 2), s * 0.9 + 4);
    g.boundingBox = new THREE.Box3(new THREE.Vector3(-4, -4, -4), new THREE.Vector3(s + 4, s + 4, s + 4));
    if (old) {
      this.geoms.release(old.geometry);
      old.geometry = g;
      return;
    }
    const mesh = new THREE.Mesh(g, this.material);
    mesh.position.set(n.cx * s, cy * s, n.cz * s);
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    mesh.castShadow = this.cfg.shadows;
    mesh.receiveShadow = this.cfg.shadows;
    mesh.userData.level = n.level;
    n.meshes.set(cy, mesh);
    n.group.add(mesh);
  }

  // ---- edits ------------------------------------------------------------------------------------

  /** An edit changed voxels in `box`: re-mesh every level-0 chunk whose padded grid sees them. */
  markEdited(b: EditBox): void {
    const lo = (v: number): number => Math.ceil((v - CHUNK - 2) / CHUNK);
    const hi = (v: number): number => Math.floor((v + 2) / CHUNK);
    for (let cz = lo(b.z0); cz <= hi(b.z1); cz++)
      for (let cx = lo(b.x0); cx <= hi(b.x1); cx++) {
        const n = this.nodes.get(nodeKey(0, cx, cz));
        if (!n || n.state !== 'ready') continue;
        for (let cy = lo(b.y0); cy <= hi(b.y1); cy++) this.dirty.add(chunkKey(cx, cy, cz));
      }
  }

  private submitRemeshes(deadline: number): void {
    for (const k of this.dirty) {
      if (this.remeshInFlight.has(k)) continue;
      if (performance.now() > deadline) return;
      this.dirty.delete(k);
      const [cx, cy, cz] = k.split(',').map(Number);
      const grid = new Int16Array(P3); // transferred to the worker
      this.store.assemble(cx, cy, cz, grid);
      const id = this.jobId++;
      this.remeshInFlight.set(k, id);
      this.pool.submit({ type: 'remesh', id, seed: this.seed, cx, cy, cz, grid }, () => -1e9 + id, () => false, [grid.buffer]);
    }
  }

  private onRemesh(r: RemeshResult): number {
    const k = chunkKey(r.cx, r.cy, r.cz);
    if (this.remeshInFlight.get(k) === r.id) this.remeshInFlight.delete(k);
    const n = this.nodes.get(nodeKey(0, r.cx, r.cz));
    if (!n || n.state !== 'ready') return 0;
    this.setChunkMesh(n, r.cy, r.mesh);
    return 1;
  }

  /** Number of meshes currently drawn (before frustum culling). */
  visibleMeshes(): number {
    let c = 0;
    for (const n of this.nodes.values()) if (n.shown) c += n.meshes.size;
    return c;
  }

  dispose(): void {
    this.pool.dispose();
    for (const n of [...this.nodes.values()]) this.removeNode(n);
  }
}

export type { JobResult };
