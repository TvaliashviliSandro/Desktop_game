// boulders.gd on JoltPhysics.js (npm jolt-physics, WASM). Loose boulders rest on the slopes, frozen (a
// static sphere) until the ground under them is carved away or an avalanche throws them down; then they
// are dynamic Jolt spheres rolling on the terrain. A rolling boulder knocks the light out of a pilgrim it
// hits and crushes shades; one that comes to rest becomes static again and is reported to the navmesh
// (`boulder:settled`, `obstacles()`).
//
// Terrain collision is built only where it is needed: 16 m tiles of triangles copied from the level-0
// chunk meshes around each moving boulder (≤ ~3 ms of building per frame; rebuilt when an edit re-meshes them,
// dropped when no boulder needs them). Jolt loads in the background while the world streams in.
import * as THREE from 'three';
import type { Game, System } from '../core/Game';
import { GodotRandom } from '../core/GodotRandom';
import { nodeKey } from '../world/constants';
import { navOf, pilgrimsOf } from './adapters';
import { ROCK_VARIANTS, rockGeometry, rockMaterial } from './props';
import type { Systems } from './index';

const PER_BEACON = 14;
const TILE = 8;
const PER_COL = 32 / TILE;
const L_STATIC = 0, L_MOVING = 1;

type J = any; // the Jolt module (typed loosely: only a handful of calls are used)

interface Boulder {
  /** the body's transform (a group; the scaled rock mesh is its child) */
  obj: THREE.Object3D;
  r: number;
  /** frozen: static sphere; pending: loosened, waiting for its terrain tiles; rolling: dynamic */
  state: 'frozen' | 'pending' | 'rolling';
  body: any | null;
  vel: THREE.Vector3;
  speed: number;
  slowT: number;
  pendingT: number;
  impulse: THREE.Vector3;
  hitCd: Map<unknown, number>;
}

interface Tile { body: any; sig: number; used: number }

export class Boulders implements System {
  readonly rng = new GodotRandom(99173);
  readonly list: Boulder[] = [];
  private J: J | null = null;
  private jolt: any = null;
  private bi: any = null;
  private tiles = new Map<string, Tile>();
  /** main-thread ms spent building terrain tiles this frame, and the per-frame budget */
  private tileSpent = 0;
  private tileBudgetMs = 3;
  private now = 0;
  private group = new THREE.Group();
  ready: Promise<void>;
  /** stats for tests */
  stats = { tilesBuilt: 0, tileMs: 0, tileMaxMs: 0, scanMs: 0, tris: 0, stepMs: 0, stepMaxMs: 0 };
  private tmp = new THREE.Vector3();
  private tmpQ = new THREE.Quaternion();

  constructor(private game: Game, private sys: Systems) {
    this.group.name = 'boulders';
    game.renderer.scene.add(this.group);
    this.ready = this.load();
  }

  private async load(): Promise<void> {
    try {
      const mod = await import('jolt-physics/wasm');
      const Jolt = await (mod.default as unknown as () => Promise<J>)();
      const settings = new Jolt.JoltSettings();
      settings.mMaxBodies = 4096;
      const objFilter = new Jolt.ObjectLayerPairFilterTable(2);
      objFilter.EnableCollision(L_STATIC, L_MOVING);
      objFilter.EnableCollision(L_MOVING, L_MOVING);
      const bpStatic = new Jolt.BroadPhaseLayer(0), bpMoving = new Jolt.BroadPhaseLayer(1);
      const bpi = new Jolt.BroadPhaseLayerInterfaceTable(2, 2);
      bpi.MapObjectToBroadPhaseLayer(L_STATIC, bpStatic);
      bpi.MapObjectToBroadPhaseLayer(L_MOVING, bpMoving);
      settings.mObjectLayerPairFilter = objFilter;
      settings.mBroadPhaseLayerInterface = bpi;
      settings.mObjectVsBroadPhaseLayerFilter = new Jolt.ObjectVsBroadPhaseLayerFilterTable(bpi, 2, objFilter, 2);
      this.jolt = new Jolt.JoltInterface(settings);
      Jolt.destroy(settings);
      this.bi = this.jolt.GetPhysicsSystem().GetBodyInterface();
      this.J = Jolt;
      for (const b of this.list) if (b.state === 'frozen') this.makeStatic(b);
    } catch (e) {
      console.warn('jolt-physics failed to load: boulders stay frozen', e);
    }
  }

  get physicsReady(): boolean {
    return !!this.J;
  }

  // ------------------------------------------------------------------------------- placing

  /** boulders.gd scatter: boulders on steep-ish ground between two points (the next leg of the climb) */
  scatter(a: THREE.Vector3, b: THREE.Vector3): void {
    // spread over frames: 14 tries (a quarter) per job
    const w = this.game.world, rng = this.rng;
    const st = { placed: 0, i: 0 };
    const step = (): void => {
      const end = Math.min(st.i + 14, PER_BEACON * 4);
      for (; st.i < end && st.placed < PER_BEACON; st.i++) {
        const t = rng.randf();
        const px = a.x + (b.x - a.x) * t + rng.randfRange(-30, 30);
        const pz = a.z + (b.z - a.z) * t + rng.randfRange(-12, 12);
        const h = w.groundHeight(px, pz);
        const hx = w.groundHeight(px + 2, pz), hz = w.groundHeight(px, pz + 2);
        const slope = Math.max(Math.abs(hx - h), Math.abs(hz - h)) / 2;
        if (slope < 0.35 || slope > 1.4) continue; // on slopes, above the danger, not on cliffs
        if (h < this.game.hushLevel + 6) continue;
        if (Math.hypot(px - a.x, pz - a.z) < 45 || Math.hypot(px - b.x, pz - b.z) < 20) continue; // never block the camp or the beacon
        this.spawn(new THREE.Vector3(px, h, pz), rng.randfRange(0.8, 1.9));
        st.placed++;
      }
      if (st.i < PER_BEACON * 4 && st.placed < PER_BEACON) this.sys.run.clock.queue(step);
    };
    this.sys.run.clock.queue(step);
  }

  private spawn(ground: THREE.Vector3, r: number): Boulder {
    const rng = this.rng;
    const variant = rng.randi() % ROCK_VARIANTS;
    const mesh = new THREE.Mesh(rockGeometry(variant), rockMaterial(this.game.quality.level === 'phone'));
    // the mesh spans roughly 0.8-1.1 of its radius: scale it to sit within the collision sphere
    const sx = rng.randfRange(0.98, 1.12), sy = rng.randfRange(0.92, 1.05), sz = rng.randfRange(0.98, 1.12);
    const inner = new THREE.Group();
    mesh.scale.set(sx * r, sy * r, sz * r);
    mesh.rotation.y = rng.randf() * Math.PI * 2;
    mesh.castShadow = mesh.receiveShadow = this.game.quality.shadows;
    inner.add(mesh);
    inner.position.copy(ground).setY(ground.y + r * 0.7);
    inner.rotation.set(rng.randf() * Math.PI * 2, rng.randf() * Math.PI * 2, 0);
    this.group.add(inner);
    const b: Boulder = {
      obj: inner, r, state: 'frozen', body: null, vel: new THREE.Vector3(), speed: 0, slowT: 0, pendingT: 0,
      impulse: new THREE.Vector3(), hitCd: new Map(),
    };
    this.list.push(b);
    if (this.J) this.makeStatic(b);
    return b;
  }

  /** the boulder's world position (Object3D) */
  private pos(b: Boulder): THREE.Vector3 {
    return b.obj.position;
  }

  /** A shaping edit happened: wake boulders whose support may be gone. */
  onEdit(center: THREE.Vector3, radius: number): void {
    const w = this.game.world;
    for (const b of this.list) {
      if (b.state !== 'frozen') continue;
      const p = this.pos(b);
      const d = p.distanceTo(center);
      if (d > radius + b.r + 3) continue;
      // is there still ground right under it?
      let ground = false;
      for (let t = 0; t <= b.r + 0.6; t += 0.25) if (w.sdf(p.x, p.y - t, p.z) < 0) { ground = true; break; }
      if (!ground || d < radius + b.r * 0.5) this.loosen(b);
    }
  }

  /** Avalanche: a few boulders break loose above a spot and roll down the slope (timed event in Dangers). */
  avalanche(at: THREE.Vector3, count: number): void {
    const w = this.game.world, rng = this.rng;
    for (let i = 0; i < count; i++) {
      const px = at.x + rng.randfRange(-7, 7), pz = at.z + rng.randfRange(-7, 7);
      const top = w.surfaceY(px, pz, at.y + 40);
      if (!Number.isFinite(top)) continue;
      const b = this.spawn(new THREE.Vector3(px, top + 4 + i * 1.5, pz), rng.randfRange(0.7, 1.3));
      this.loosen(b);
    }
  }

  loosen(b: Boulder): void {
    if (b.state !== 'frozen') return;
    this.removeBody(b);
    b.state = 'pending';
    b.pendingT = 0;
    // boulders.gd: a random horizontal impulse of half its mass → 0.5 m/s
    b.impulse.set(this.rng.randfRange(-1, 1), 0, this.rng.randfRange(-1, 1)).multiplyScalar(0.5);
  }

  /** a rolling boulder (> 2 m/s) within its radius + `extra` of p (shades) */
  crushes(p: THREE.Vector3, extra: number): boolean {
    for (const b of this.list) if (b.state === 'rolling' && b.speed > 2 && this.pos(b).distanceTo(p) < b.r + extra) return true;
    return false;
  }

  /** resting boulders as obstacles for the navmesh (boulders.gd add_to_nav_source) */
  obstacles(): { position: THREE.Vector3; radius: number }[] {
    return this.list.filter((b) => b.state === 'frozen').map((b) => ({ position: this.pos(b).clone(), radius: b.r }));
  }

  // ------------------------------------------------------------------------------- Jolt bodies

  private makeStatic(b: Boulder): void {
    const J = this.J;
    if (!J || b.body) return;
    const p = this.pos(b);
    const s = new J.BodyCreationSettings(new J.SphereShape(b.r), new J.RVec3(p.x, p.y, p.z), new J.Quat(0, 0, 0, 1), J.EMotionType_Static, L_STATIC);
    b.body = this.addBody(s, false);
  }

  private makeDynamic(b: Boulder): void {
    const J = this.J;
    const p = this.pos(b), q = b.obj.quaternion;
    const s = new J.BodyCreationSettings(new J.SphereShape(b.r), new J.RVec3(p.x, p.y, p.z), new J.Quat(q.x, q.y, q.z, q.w), J.EMotionType_Dynamic, L_MOVING);
    s.mMotionQuality = J.EMotionQuality_LinearCast; // continuous_cd
    s.mFriction = 0.9;
    s.mRestitution = 0.15;
    s.mAngularDamping = 0.1;
    s.mLinearDamping = 0.1;
    b.body = this.addBody(s, true);
    const v = new J.Vec3(b.impulse.x + b.vel.x, b.impulse.y + b.vel.y, b.impulse.z + b.vel.z);
    this.bi.SetLinearVelocity(b.body.GetID(), v);
    J.destroy(v);
    b.state = 'rolling';
    b.slowT = 0;
  }

  /** Create + add a body. Keep the Body (a stable pointer), never a returned BodyID: Jolt.js returns
   *  value types in shared temporaries that the next call overwrites. */
  private addBody(s: any, activate: boolean): any {
    const J = this.J;
    const body = this.bi.CreateBody(s);
    J.destroy(s);
    this.bi.AddBody(body.GetID(), activate ? J.EActivation_Activate : J.EActivation_DontActivate);
    return body;
  }

  private destroyBody(body: any): void {
    this.bi.RemoveBody(body.GetID());
    this.bi.DestroyBody(body.GetID());
  }

  private removeBody(b: Boulder): void {
    if (!b.body || !this.J) return;
    this.destroyBody(b.body);
    b.body = null;
  }

  // ------------------------------------------------------------------------------- terrain tiles

  private tileKey(tx: number, tz: number): string {
    return `${tx},${tz}`;
  }

  /** column meshes of the level-0 chunk holding tile (tx, tz), with a signature that changes on re-mesh */
  private column(tx: number, tz: number): { meshes: THREE.Mesh[]; sig: number } | null {
    const cx = Math.floor((tx * TILE) / 32), cz = Math.floor((tz * TILE) / 32);
    const n = (this.game.world.streamer.nodes as Map<string, any>).get(nodeKey(0, cx, cz));
    if (!n || n.state !== 'ready') return null;
    const meshes = [...(n.meshes as Map<number, THREE.Mesh>).values()];
    let sig = 17;
    for (const m of meshes) {
      const g = m.geometry;
      sig = (Math.imul(sig, 31) + g.id * 7 + (g.getAttribute('position') as THREE.BufferAttribute).version * 131 + g.drawRange.count) | 0;
    }
    return { meshes, sig };
  }

  /** the column's triangles bucketed into its 2×2 tiles (one pass per re-mesh, cached by signature) */
  private colTris = new Map<string, { sig: number; buckets: number[][] }>();

  private tileTriangles(tx: number, tz: number, col: { meshes: THREE.Mesh[]; sig: number }): number[] {
    const cx = Math.floor((tx * TILE) / 32), cz = Math.floor((tz * TILE) / 32);
    const key = `${cx},${cz}`;
    let c = this.colTris.get(key);
    if (!c || c.sig !== col.sig) {
      const t0 = performance.now();
      const buckets: number[][] = [];
      for (let i = 0; i < PER_COL * PER_COL; i++) buckets.push([]);
      const bx0 = cx * 32, bz0 = cz * 32;
      for (const m of col.meshes) {
        const g = m.geometry;
        const pa = (g.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;
        const ia = g.getIndex()!.array;
        const ox = m.position.x, oy = m.position.y, oz = m.position.z;
        const end = Math.min(ia.length, g.drawRange.start + g.drawRange.count);
        for (let i = g.drawRange.start; i + 2 < end; i += 3) {
          const a = ia[i] * 3, b = ia[i + 1] * 3, c3 = ia[i + 2] * 3;
          const lx = (pa[a] + pa[b] + pa[c3]) / 3 + ox - bx0, lz = (pa[a + 2] + pa[b + 2] + pa[c3 + 2]) / 3 + oz - bz0;
          const k = THREE.MathUtils.clamp(Math.floor(lx / TILE), 0, PER_COL - 1) + THREE.MathUtils.clamp(Math.floor(lz / TILE), 0, PER_COL - 1) * PER_COL;
          // terrain meshes are counter-clockwise from outside, like Jolt
          buckets[k].push(pa[a] + ox, pa[a + 1] + oy, pa[a + 2] + oz, pa[b] + ox, pa[b + 1] + oy, pa[b + 2] + oz, pa[c3] + ox, pa[c3 + 1] + oy, pa[c3 + 2] + oz);
        }
      }
      c = { sig: col.sig, buckets };
      this.colTris.set(key, c);
      this.stats.scanMs += performance.now() - t0;
    }
    const k = (tx - cx * PER_COL) + (tz - cz * PER_COL) * PER_COL;
    return c.buckets[k];
  }

  private buildTile(tx: number, tz: number, col: { meshes: THREE.Mesh[]; sig: number }): Tile {
    const J = this.J;
    const verts = this.tileTriangles(tx, tz, col);
    const nt = verts.length / 9;
    let body: any = null;
    if (nt > 0) {
      const vl = new J.VertexList();
      vl.resize(nt * 3);
      const tl = new J.IndexedTriangleList();
      tl.resize(nt);
      // write straight into the WASM heap (vectors are contiguous); strides measured, not assumed
      const v0 = J.getPointer(vl.at(0)), vStride = nt * 3 > 1 ? J.getPointer(vl.at(1)) - v0 : 12;
      const t0 = J.getPointer(tl.at(0)), tStride = nt > 1 ? J.getPointer(tl.at(1)) - t0 : 20;
      const F = J.HEAPF32 as Float32Array, U = J.HEAPU32 as Uint32Array;
      for (let i = 0; i < nt * 3; i++) {
        const o = (v0 + i * vStride) >> 2;
        F[o] = verts[i * 3]; F[o + 1] = verts[i * 3 + 1]; F[o + 2] = verts[i * 3 + 2];
      }
      for (let i = 0; i < nt; i++) {
        const o = (t0 + i * tStride) >> 2;
        U[o] = i * 3; U[o + 1] = i * 3 + 1; U[o + 2] = i * 3 + 2;
        for (let k = 3; k < tStride / 4; k++) U[o + k] = 0;
      }
      const ml = new J.PhysicsMaterialList();
      const ss = new J.MeshShapeSettings(vl, tl, ml);
      const res = ss.Create();
      if (res.IsValid()) {
        const s = new J.BodyCreationSettings(res.Get(), new J.RVec3(0, 0, 0), new J.Quat(0, 0, 0, 1), J.EMotionType_Static, L_STATIC);
        s.mFriction = 0.9;
        body = this.addBody(s, false);
      }
      J.destroy(ss);
      J.destroy(vl);
      J.destroy(tl);
      J.destroy(ml);
    }
    this.stats.tilesBuilt++;
    this.stats.tris += nt;
    return { body, sig: col.sig, used: this.now };
  }

  private dropTile(k: string): void {
    const t = this.tiles.get(k)!;
    if (t.body) this.destroyBody(t.body);
    this.tiles.delete(k);
  }

  /** make sure the tiles around p exist (true when all are there); builds within the budget */
  private ensureTiles(p: THREE.Vector3, reach: number): 'ok' | 'later' | 'nodata' {
    let ok: 'ok' | 'later' | 'nodata' = 'ok';
    for (let tz = Math.floor((p.z - reach) / TILE); tz <= Math.floor((p.z + reach) / TILE); tz++)
      for (let tx = Math.floor((p.x - reach) / TILE); tx <= Math.floor((p.x + reach) / TILE); tx++) {
        const k = this.tileKey(tx, tz);
        const t = this.tiles.get(k);
        const col = this.column(tx, tz);
        if (t) {
          t.used = this.now;
          if (col && col.sig !== t.sig && this.tileSpent < this.tileBudgetMs) { // re-meshed (an edit): rebuild
            this.dropTile(k);
            this.tiles.set(k, this.timed(() => this.buildTile(tx, tz, col)));
          }
          continue;
        }
        if (!col) { ok = 'nodata'; continue; }
        if (this.tileSpent >= this.tileBudgetMs) { if (ok === 'ok') ok = 'later'; continue; }
        this.tiles.set(k, this.timed(() => this.buildTile(tx, tz, col)));
      }
    return ok;
  }

  private timed<T>(fn: () => T): T {
    const t0 = performance.now();
    const r = fn();
    const ms = performance.now() - t0;
    this.tileSpent += ms;
    this.stats.tileMs += ms;
    this.stats.tileMaxMs = Math.max(this.stats.tileMaxMs, ms);
    return r;
  }

  // ------------------------------------------------------------------------------- simulation

  fixedUpdate(dt: number): void {
    this.now += dt;
    if (!this.J) return;
    const J = this.J;
    let moving = 0;
    for (const b of this.list) {
      if (b.state === 'frozen') continue;
      const p = this.pos(b);
      const ok = this.ensureTiles(p, b.r + 2 + b.speed * 0.35);
      if (b.state === 'pending') {
        b.pendingT += dt;
        if (ok === 'ok') this.makeDynamic(b);
        else if (b.pendingT > 5) { b.state = 'frozen'; this.makeStatic(b); } // no ground data here (far away)
      } else if (ok === 'nodata') {
        // rolled off the loaded terrain: hold it until the ground is there
        b.vel.copy(this.readVel(b));
        this.removeBody(b);
        b.state = 'pending';
        b.impulse.set(0, 0, 0);
      }
      if (b.state === 'rolling') moving++;
    }
    if (moving) {
      const t0 = performance.now();
      this.jolt.Step(dt, 1);
      const ms = performance.now() - t0;
      this.stats.stepMs = ms;
      this.stats.stepMaxMs = Math.max(this.stats.stepMaxMs, ms);
    }
    const ps = pilgrimsOf(this.game)?.alive() ?? [];
    for (const b of [...this.list]) {
      if (b.state !== 'rolling') continue;
      const o = b.obj;
      const rp = b.body.GetPosition();
      o.position.set(rp.GetX(), rp.GetY(), rp.GetZ());
      const rq = b.body.GetRotation();
      o.quaternion.copy(this.tmpQ.set(rq.GetX(), rq.GetY(), rq.GetZ(), rq.GetW()));
      b.vel.copy(this.readVel(b));
      b.speed = b.vel.length();
      // a rolling boulder knocks the light out of pilgrims it hits (pilgrim.gd struck)
      if (b.speed > 4) for (const p of ps) this.hitPilgrim(b, p);
      // swallowed by the Hush
      if (o.position.y < this.game.hushLevel - 30) {
        this.removeBody(b);
        o.removeFromParent();
        this.list.splice(this.list.indexOf(b), 1);
        continue;
      }
      // come to rest: static again, and an obstacle for the navmesh
      b.slowT = b.speed < 0.15 || !b.body.IsActive() ? b.slowT + dt : 0;
      if (b.slowT > 0.3) {
        this.removeBody(b);
        b.state = 'frozen';
        b.speed = 0;
        b.vel.set(0, 0, 0);
        this.makeStatic(b);
        navOf(this.game)?.notifyEdit?.(o.position.clone(), 3);
        this.game.events.emit('boulder:settled', { x: o.position.x, y: o.position.y, z: o.position.z, r: b.r });
      }
    }
    // free terrain tiles no boulder needed for a while
    for (const [k, t] of this.tiles) if (this.now - t.used > 5) this.dropTile(k);
    if (!this.tiles.size) this.colTris.clear();
    void J;
  }

  update(): void {
    this.tileSpent = 0;
  }

  private readVel(b: Boulder): THREE.Vector3 {
    if (!b.body) return this.tmp.set(0, 0, 0);
    const v = b.body.GetLinearVelocity();
    return this.tmp.set(v.GetX(), v.GetY(), v.GetZ());
  }

  private hitPilgrim(b: Boulder, p: { position: THREE.Vector3; struck?(v: THREE.Vector3): void; quiet(r: string): void }): void {
    const c = this.pos(b);
    // pilgrim as a capsule from the feet to 1.7 m
    const y = THREE.MathUtils.clamp(c.y, p.position.y, p.position.y + 1.7);
    const d = Math.hypot(c.x - p.position.x, c.y - y, c.z - p.position.z);
    if (d > b.r + 0.35) return;
    const last = b.hitCd.get(p) ?? -10;
    if (this.now - last < 1) return;
    b.hitCd.set(p, this.now);
    if (p.struck) p.struck(b.vel.clone());
    else if (b.speed > 7.5) p.quiet('boulder');
  }

  dispose(): void {
    this.group.removeFromParent();
  }
}
