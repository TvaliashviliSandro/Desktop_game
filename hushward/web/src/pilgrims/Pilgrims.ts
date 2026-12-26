// Pilgrims: the System that owns the group (the pilgrim half of main.gd plus the pilgrim extras).
//
//   game.pilgrims.spawnGroup(at, n)        start of a run (main.gd: 6 in a 2.2 m ring)
//   game.pilgrims.spawn(at, identity?)     strays, gathering, rescue, continue (same rng draws as Godot)
//   game.pilgrims.setGoal(pos)             the current beacon (guide lanterns come first)
//   game.pilgrims.halted                   Stop/Go (also follows game.state.halted when the rules port exists)
//   game.pilgrims.all() / alive() / count() / centroid() / serialize()
//   events: pilgrim:arrived {p}, pilgrim:lost {p, reason}, pilgrim:stuck {p, stuck}, pilgrim:joined {p},
//           pilgrim:rescued {p}, walkview:changed {on}
//
// Also here: the navmesh baker (game.nav), guide lanterns (game.guides), trails, footprints, barks, rescue,
// the walkability view (V), tap-to-follow, the lantern light pool, and the ?testpilgrims harness.
import * as THREE from 'three';
import type { Game, System } from '../core/Game';
import { NavBaker } from '../nav/NavBaker';
import { Barks } from './Barks';
import { Footprints } from './Footprints';
import { Guides } from './Guides';
import { WorldLabels, type Label } from './Labels';
import { LightPool, type ExternalLights, type LightEmitter } from './LightPool';
import { PState, Pilgrim, Role, type PilgrimIdentity } from './Pilgrim';
import { PilgrimRenderer } from './PilgrimRenderer';
import { Rescue } from './Rescue';
import { Trails } from './Trails';
import { WalkView } from './WalkView';
import { TestHarness } from './TestHarness';

export { Pilgrim, PState, Role, type PilgrimIdentity };

/** What this port reads from the rules port (B) when it exists: all optional. */
interface RunStateLike { started: boolean; halted: boolean; gameOver: boolean; lost: number }
interface BeaconLike { position: THREE.Vector3; lit: boolean }
interface ExtGame {
  state?: RunStateLike;
  beacons?: { current: BeaconLike | null };
  dangers?: { speedFactor?: () => number; storm?: number };
  shades?: { near?: (p: THREE.Vector3, r: number) => boolean; list?: { position?: THREE.Vector3; object?: THREE.Object3D; dying?: boolean }[] };
  boulders?: { obstacles?: () => { position: THREE.Vector3; radius: number }[] };
  fx?: { burst?: (p: THREE.Vector3, scale: number) => void };
  spendEcho?: (n: number) => boolean;
}


interface PerPilgrim {
  name: Label;
  marker: Label;
  light: LightEmitter;
}

export class Pilgrims implements System {
  readonly nav: NavBaker;
  readonly renderer = new PilgrimRenderer();
  readonly lights: LightPool;
  readonly labels: WorldLabels;
  readonly trails: Trails;
  readonly footprints: Footprints;
  readonly guides: Guides;
  readonly barks: Barks;
  readonly rescue: Rescue;
  readonly walkView: WalkView;
  /** the current beacon (setGoal) */
  private _goal: THREE.Vector3 | null = null;
  /** where the group walks after the guide lanterns: the rules port's current beacon, else setGoal() */
  get goal(): THREE.Vector3 | null {
    return this.ext.beacons?.current?.position ?? this._goal;
  }
  /** distance to the goal of the furthest-behind walking pilgrim (main.gd group_back) */
  groupBack = 0;
  /** pilgrim under the cursor (desktop) */
  hovered: Pilgrim | null = null;
  /** pilgrim the camera follows (tap/click) */
  followed: Pilgrim | null = null;
  private tappedT = 0;
  private list: Pilgrim[] = [];
  private per = new Map<number, PerPilgrim>();
  private nextIndex = 0;
  private _halted = false;
  private wasHalted = false;
  private centroidV = new THREE.Vector3();
  private coverPts: THREE.Vector3[] = [];
  /** more points the navmesh must cover (tests, the rules port's look-ahead) */
  readonly extraCover: THREE.Vector3[] = [];
  private extraCovered = false;
  private gameDtAcc = 0;
  private harness: TestHarness | null = null;
  private tmp = new THREE.Vector3();

  constructor(readonly game: Game) {
    const g = game as unknown as { pilgrims: Pilgrims; nav: NavBaker; guides: Guides; walkView: WalkView };
    g.pilgrims = this;
    const scene = game.renderer.scene;
    this.nav = new NavBaker(game.world, game.seed);
    g.nav = this.nav;
    this.lights = new LightPool(scene, game.quality.level === 'phone' ? 4 : 8, () => (game as unknown as { fx?: { lights?: ExternalLights } }).fx?.lights ?? null);
    this.labels = new WorldLabels(game.ui.root, game.renderer.camera);
    this.trails = new Trails(game.renderer.mountainUniforms);
    this.footprints = new Footprints(game.world);
    this.guides = new Guides(game, this, this.labels);
    g.guides = this.guides;
    this.barks = new Barks(this, this.labels);
    this.rescue = new Rescue(game, this, this.labels);
    this.walkView = new WalkView(this.nav, game.events, () => this.alive().map((p) => p.position));
    g.walkView = this.walkView; // the dock's Walk view button (UI port)
    scene.add(this.renderer.root, this.footprints.mesh, this.guides.root, this.rescue.root, this.walkView.root);

    const ev = game.events;
    ev.on('terrain:edited', ({ box }) => {
      this.nav.notifyEdit(box);
      const c = this.tmp.set((box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2, (box.z0 + box.z1) / 2);
      this.unbury(c, Math.max(box.x1 - box.x0, box.y1 - box.y0, box.z1 - box.z0) / 2);
    });
    ev.on('lantern:place', ({ x, y, z }) => this.guides.toggleAt(new THREE.Vector3(x, y, z)));
    ev.on('input:tap', ({ x, y }) => this.pick(x, y));
    ev.on('camera:follow', ({ on }) => {
      if (on && !game.rig.followTarget) this.followed = null;
    });
    if (new URLSearchParams(location.search).has('testpilgrims')) this.harness = new TestHarness(game, this);
  }

  // ------------------------------------------------------------------ contract API

  all(): Pilgrim[] {
    return this.list;
  }

  /** alive members of the group (strays excluded until they join: main.gd `pilgrims`) */
  alive(): Pilgrim[] {
    return this.list.filter((p) => p.alive && !p.stray);
  }

  count(): number {
    let n = 0;
    for (const p of this.list) if (p.alive && !p.stray) n++;
    return n;
  }

  /** main.gd pilgrim_centroid (the spawn point when nobody is left) */
  centroid(): THREE.Vector3 {
    const c = this.centroidV.set(0, 0, 0);
    let n = 0;
    for (const p of this.list) {
      if (!p.alive || p.stray) continue;
      c.add(p.position);
      n++;
    }
    return n ? c.divideScalar(n) : c.copy(this.game.spawn);
  }

  /** centroid of the interpolated (rendered) positions: what the camera follows, so it never judders
   *  with the number of fixed steps per frame */
  private rc = new THREE.Vector3();
  renderCentroid(): THREE.Vector3 {
    const c = this.rc.set(0, 0, 0);
    let n = 0;
    for (const p of this.list) {
      if (!p.alive || p.stray) continue;
      c.add(p.renderPos);
      n++;
    }
    return n ? c.divideScalar(n) : c.copy(this.game.spawn);
  }

  get halted(): boolean {
    return this._halted || !!this.ext.state?.halted;
  }

  set halted(v: boolean) {
    this._halted = v;
  }

  /** start of a run: n pilgrims in a 2.2 m ring around `at` (main.gd) */
  spawnGroup(at: THREE.Vector3, n: number): void {
    for (let i = 0; i < n; i++) {
      const a = (Math.PI * 2 * i) / n;
      const p = new THREE.Vector3(at.x + Math.cos(a) * 2.2, 0, at.z + Math.sin(a) * 2.2);
      p.y = this.game.world.surfaceY(p.x, p.z) + 0.3;
      this.spawn(p, undefined);
    }
  }

  /** main.gd _add_pilgrim (+ Pilgrim.restore_next for rescue / continue) */
  spawn(at: THREE.Vector3, identity?: PilgrimIdentity): Pilgrim {
    const p = new Pilgrim(this);
    p.setup(this.game.rng, this.nextIndex++, identity);
    p.place(at);
    if (this.goal) p.yaw = Math.atan2(-(this.goal.x - at.x), -(this.goal.z - at.z));
    this.list.push(p);
    const name = this.labels.add('pl-name');
    name.text = p.label;
    const marker = this.labels.add('pl-marker');
    marker.text = '?';
    const lc = new THREE.Color().setRGB(p.lantern[0], p.lantern[1], p.lantern[2], THREE.SRGBColorSpace);
    this.per.set(p.id, { name, marker, light: { position: p.lanternPos, color: lc, energy: 0, range: p.role === Role.LAMPBEARER ? 15 : 9, priority: p.role === Role.LAMPBEARER ? 2 : 1 } });
    if (this.goal && this.started && !p.stray) this.guides.retarget();
    // its body now: the start group spawns behind the loading screen (six bodies built on the first frame
    // after it were a 55 ms frame on the throttled phone profile, as the title appeared)
    this.renderer.prepare(p);
    return p;
  }

  /** the current beacon: the group walks there (through any guide lanterns first) */
  setGoal(pos: THREE.Vector3): void {
    this._goal = pos.clone();
    this.guides.retarget();
  }

  /** checkpoint: the identities of the group (main.gd _write_checkpoint "pilgrims") */
  serialize(): PilgrimIdentity[] {
    return this.alive().map((p) => p.identity());
  }

  /** continue from a checkpoint: the same pilgrims in a ring around `at` (main.gd _restore_checkpoint) */
  restore(ids: PilgrimIdentity[], at: THREE.Vector3): void {
    ids.forEach((id, i) => {
      const a = (Math.PI * 2 * i) / Math.max(ids.length, 1);
      const p = new THREE.Vector3(at.x + Math.cos(a) * 2.2, 0, at.z + Math.sin(a) * 2.2);
      p.y = this.game.world.surfaceY(p.x, p.z) + 0.3;
      this.spawn(p, id);
    });
  }

  /** remove everyone (restart) */
  clear(): void {
    for (const p of this.list) this.dropLabels(p);
    this.list = [];
    this.guides.clear();
    this.followed = null;
  }

  // ------------------------------------------------------------------ helpers used by Pilgrim

  get world() {
    return this.game.world;
  }

  get hushLevel(): number {
    return this.game.hushLevel;
  }

  get ext(): ExtGame {
    return this.game as unknown as ExtGame;
  }

  get state(): RunStateLike | undefined {
    return this.ext.state;
  }

  get fx(): { burst: (p: THREE.Vector3, s: number) => void } | null {
    const f = this.ext.fx;
    return f?.burst ? { burst: (p, s) => f.burst!(p, s) } : null;
  }

  /** the real rules port (section B) is installed (not the UI's stub state) */
  get rulesPort(): boolean {
    const st = this.ext.state as (RunStateLike & { isStub?: boolean }) | undefined;
    return !!st && !st.isStub;
  }

  /** journey begun (rules port) or, without it, a goal has been set */
  get started(): boolean {
    const st = this.ext.state;
    return st ? st.started : this.goal !== null;
  }

  get gameOver(): boolean {
    return !!this.ext.state?.gameOver;
  }

  spendEcho(n: number): boolean {
    const f = this.ext.spendEcho;
    return f ? f.call(this.game, n) : this.game.economy.spend(n);
  }

  dangerSpeedFactor(): number {
    return this.ext.dangers?.speedFactor?.() ?? 1;
  }

  storm(): number {
    return this.ext.dangers?.storm ?? 0;
  }

  shadeNear(p: THREE.Vector3, r: number): boolean {
    const s = this.ext.shades;
    if (!s) return false;
    if (s.near) return s.near(p, r);
    return !!s.list?.some((sh) => !sh.dying && (sh.position ?? sh.object?.position)!.distanceTo(p) < r);
  }

  tip(key: string, text: string): void {
    (this.game.events.emit as (t: string, p: unknown) => void)('tip', { key, text });
  }

  /** main.gd lanterns_near: other group lanterns within r, plus a lit beacon within 20 m */
  lanternsNear(pos: THREE.Vector3, r: number, except: Pilgrim): number {
    let n = 0;
    for (const p of this.list) if (p !== except && p.alive && !p.stray && p.position.distanceTo(pos) < r) n++;
    const b = this.ext.beacons?.current;
    if (b && b.lit && b.position.distanceTo(pos) < 20) n++;
    return n;
  }

  roleNear(role: Role, pos: THREE.Vector3, r: number, except: Pilgrim): boolean {
    for (const p of this.list) if (p !== except && p.alive && !p.stray && p.role === role && p.position.distanceTo(pos) < r) return true;
    return false;
  }

  /** pilgrim.gd _separation: soft crowd push */
  separation(me: Pilgrim, out: THREE.Vector3): THREE.Vector3 {
    out.set(0, 0, 0);
    for (const o of this.list) {
      if (o === me || !o.alive) continue;
      const dx = me.position.x - o.position.x, dz = me.position.z - o.position.z;
      const l = Math.hypot(dx, dz);
      if (l < 1.1 && l > 0.001) {
        out.x += (dx / l) * (1.1 - l);
        out.z += (dz / l) * (1.1 - l);
      }
    }
    return out;
  }

  showName(p: Pilgrim): boolean {
    return p === this.hovered || (p === this.followed && this.tappedT > 0);
  }

  /** main.gd unbury: lift anyone buried by Raise/Smooth/Bridge to the surface */
  unbury(center: THREE.Vector3, radius: number): void {
    for (const p of this.list) if (p.alive && p.position.distanceTo(center) <= radius + 2.5) p.unbury();
  }

  onArrived(p: Pilgrim): void {
    this.game.events.emit('pilgrim:arrived', { p });
  }

  onLost(p: Pilgrim, reason: string): void {
    this.game.events.emit('pilgrim:lost', { p, reason });
    this.rescue.onLost(p);
    this.fx?.burst(this.tmp.copy(p.position).setY(p.position.y + 1), 0.25);
  }

  onStuck(p: Pilgrim, stuck: boolean): void {
    this.game.events.emit('pilgrim:stuck', { p, stuck });
    if (stuck && p.marker === '?') this.game.events.emit('hud:message', { text: `${p.name} can't find a way.`, seconds: 2.5 });
  }

  // ------------------------------------------------------------------ tap / follow

  private pick(sx: number, sy: number): void {
    const cam = this.game.renderer.camera;
    const canvas = this.game.renderer.renderer.domElement;
    const r = canvas.getBoundingClientRect();
    let best: Pilgrim | null = null, bd = this.game.quality.level === 'phone' ? 40 : 26;
    for (const p of this.list) {
      if (!p.alive) continue;
      const v = this.tmp.copy(p.position);
      v.y += 0.9 * PilgrimRenderer.scaleOf(p);
      v.project(cam);
      if (v.z > 1 || v.z < -1) continue;
      const x = r.left + (v.x * 0.5 + 0.5) * r.width, y = r.top + (-v.y * 0.5 + 0.5) * r.height;
      const d = Math.hypot(x - sx, y - sy);
      if (d < bd) {
        bd = d;
        best = p;
      }
    }
    if (best) this.follow(best);
  }

  /** spirit.gd _click_pilgrim: the camera follows this pilgrim (F / Follow returns to the group) */
  follow(p: Pilgrim): void {
    const rig = this.game.rig;
    this.followed = p;
    this.tappedT = 3.5;
    rig.followTarget = () => (p.alive ? p.renderPos : null);
    rig.following = true;
    rig.distance = Math.min(rig.distance, 22);
    this.game.events.emit('camera:follow', { on: true });
    this.game.events.emit('hud:message', { text: `Following ${p.name}. Follow (F) returns to the whole group.`, seconds: 2.5 });
  }

  // ------------------------------------------------------------------ System

  async start(): Promise<void> {
    await this.renderer.ready; // the wizards' model + its shader variants, before the second precompile
    this.game.rig.groupCentroid = () => (this.count() > 0 ? this.renderCentroid() : null);
    // No rules port yet (B): the UI's stub state, or none. Stand in for it so a normal run still has
    // pilgrims: the group waits at the camp, and walks uphill once the journey begins.
    if (!this.harness && !this.rulesPort && this.list.length === 0) this.harness = new TestHarness(this.game, this, true);
    this.harness?.start();
    this.nav.obstacles = () => this.ext.boulders?.obstacles?.() ?? [];
  }

  /** main-thread ms of this system (worst since resetPerf) */
  readonly perf = { fixed: 0, fixedWorst: 0, update: 0, updateWorst: 0 };
  /** worst ms per part since resetPerf (find the spikes) */
  readonly parts: Record<string, number> = {};
  private t0 = 0;
  private part(name: string): void {
    const ms = performance.now() - this.t0;
    if (!(ms <= (this.parts[name] ?? 0))) this.parts[name] = +ms.toFixed(2);
  }
  resetPerf(): void {
    for (const k in this.parts) delete this.parts[k];
    this.perf.fixedWorst = this.perf.updateWorst = 0;
    this.nav.worstMainMs = 0;
  }

  fixedUpdate(dt: number): void {
    const t0 = performance.now();
    this.fixedStep(dt);
    this.perf.fixed = performance.now() - t0;
    this.perf.fixedWorst = Math.max(this.perf.fixedWorst, this.perf.fixed);
  }

  update(dt: number, alpha: number): void {
    const t0 = performance.now();
    this.frameUpdate(dt, alpha);
    this.perf.update = performance.now() - t0;
    this.perf.updateWorst = Math.max(this.perf.updateWorst, this.perf.update);
  }

  private fixedStep(dt: number): void {
    const game = this.game;
    this.gameDtAcc += dt;
    // Navmesh must always cover everyone and their goal.
    const pts = this.coverPts;
    pts.length = 0;
    for (const p of this.list) if (p.alive) pts.push(p.position);
    if (this.goal) pts.push(this.goal);
    for (const l of this.guides.lanterns) pts.push(l);
    for (const l of this.extraCover) pts.push(l);
    if (this.extraCovered && !this.extraCover.length) this.nav.resetBox(); // beacon chosen: back to a tight box
    this.extraCovered = this.extraCover.length > 0;
    this.t0 = performance.now();
    this.nav.cover(pts);
    this.part('cover');

    // Go after Stop: walk on through the lanterns
    const h = this.halted;
    if (this.wasHalted && !h) this.guides.retarget();
    this.wasHalted = h;

    // hovered pilgrim (desktop cursor): nearest to the cursor hit within 3 m
    this.hovered = null;
    const hit = game.tools.hit;
    if (hit && !game.tools.pointer) {
      let bd = 3.0;
      for (const p of this.list) {
        const d = p.position.distanceTo(hit.point);
        if (p.alive && d < bd) {
          bd = d;
          this.hovered = p;
        }
      }
    }
    this.groupBack = 0;
    if (this.goal) for (const p of this.list) if (p.alive && !p.stuck && !p.stray) this.groupBack = Math.max(this.groupBack, p.flatDistanceToTarget());

    // (strays have no target: they wait where they are, with gravity, and still feel the Hush)
    this.t0 = performance.now();
    for (const p of this.list) p.fixedUpdate(dt);
    this.part('walk');

    // Strays: lone pilgrims waiting on the mountainside join when the group passes.
    // (The rules port does this itself, and emits pilgrim:joined, when it is installed.)
    if (!this.rulesPort) for (const st of this.list) {
      if (!st.stray || !st.alive) continue;
      for (const p of this.list) {
        if (p !== st && p.alive && !p.stray && p.position.distanceTo(st.position) < 7.0) {
          st.stray = false;
          this.guides.retarget();
          game.events.emit('hud:message', { text: `${st.name} joins the climb.`, seconds: 3 });
          game.events.emit('pilgrim:joined', { p: st });
          break;
        }
      }
    }

    // forget the quieted once their fade-out is over
    for (let i = this.list.length - 1; i >= 0; i--) {
      const p = this.list[i];
      if (p.state === PState.QUIETED && p.quietT > 2.3) {
        this.dropLabels(p);
        this.list.splice(i, 1);
        if (this.followed === p) this.followed = null;
      }
    }
    this.t0 = performance.now();
    this.guides.fixedUpdate();
    this.part('guidesF');
    this.t0 = performance.now();
    this.footprints.fixedUpdate(game.time, this.list);
    this.part('footprints');
    this.t0 = performance.now();
    this.barks.fixedUpdate(dt);
    this.part('barks');
    this.harness?.fixedUpdate(dt);
  }

  private dropLabels(p: Pilgrim): void {
    const pp = this.per.get(p.id);
    if (!pp) return;
    this.labels.remove(pp.name);
    this.labels.remove(pp.marker);
    this.per.delete(p.id);
  }

  private frameUpdate(dt: number, alpha: number): void {
    const game = this.game;
    const gameDt = this.gameDtAcc;
    this.gameDtAcc = 0;
    this.t0 = performance.now();
    this.nav.update(dt);
    this.part('nav');
    this.tappedT -= dt;
    if (this.followed && !this.followed.alive) {
      this.followed = null;
      if (game.rig.followTarget) game.rig.followTarget = null;
    }
    this.t0 = performance.now();
    this.renderer.update(this.list, alpha, game.time);
    this.part('render');
    // lights: pilgrims, guides, ghosts → the fixed pool; glows for all
    this.lights.begin();
    for (const p of this.list) {
      const pp = this.per.get(p.id);
      if (!pp) continue;
      const e = p.state === PState.QUIETED ? p.anim.lightEnergy * Math.max(0, 1 - p.quietT / 1.5) : p.anim.lightEnergy;
      pp.light.energy = e;
      this.lights.add(pp.light);
      // labels
      const top = 2.05 * PilgrimRenderer.scaleOf(p);
      pp.name.pos.copy(p.position).y += top;
      pp.name.alpha = p.anim.nameAlpha;
      pp.name.visible = p.alive && p.anim.nameAlpha > 0.01;
      pp.marker.pos.copy(p.position).y += top + 0.25;
      pp.marker.visible = p.alive && p.stuck;
      if (pp.marker.visible) {
        pp.marker.text = p.marker;
        pp.marker.el.classList.toggle('refuse', p.marker === '!');
      }
    }
    this.t0 = performance.now();
    this.guides.update(dt, this.lights, this.renderer.glows);
    this.part('guides');
    this.t0 = performance.now();
    this.rescue.update(dt, gameDt, this.lights, this.renderer.glows);
    this.part('rescue');
    this.renderer.glows.end();
    this.lights.end(game.rig.focusS);
    this.barks.update(dt);
    this.t0 = performance.now();
    this.trails.update(dt, this.started && this.count() > 0 ? this.centroid() : null);
    this.part('trails');
    this.t0 = performance.now();
    this.walkView.update(game.time);
    this.part('walkview');
    this.harness?.update(dt);
    this.t0 = performance.now();
    this.labels.update();
    this.part('labels');
  }

  dispose(): void {
    this.nav.dispose();
  }
}
