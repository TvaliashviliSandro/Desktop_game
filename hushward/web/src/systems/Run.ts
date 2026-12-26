// main.gd's game rules: the beacon chain (every third beacon special, The Crown at index 8, victory and
// endless mode), regions (fog, sky, Hush tint, snow; region cards), STORY lines, diff() scaling, Echo regen
// and income, the Hush rate rising per beacon, strays and the Gathering Fire, shades spawning, unbury,
// win/lose, max climb, tips, and save & continue (serializeRun / restoreRun).
//
// Seed compatibility: every call on game.rng happens in the same order as in main.gd (spawn site in
// Game.init, then the first beacon, the six pilgrims (section A's spawnGroup), strays, shades...).
import * as THREE from 'three';
import type { Game, System } from '../core/Game';
import { isTouchDevice } from '../core/Quality';
import { ToolId } from '../game/Tools';
import type { EditBox } from '../world/TerrainEditor';
import { Beacon, BeaconKind, KIND_NAMES } from './Beacon';
import { Clock } from './Clock';
import { emitAny, groupCentroid, groupOf, guidesOf, navOf, onAny, pilgrimsOf, roleIs, type PilgrimLike } from './adapters';
import { REGIONS, STORY } from './Regions';
import type { Systems } from './index';

export const START_PILGRIMS = 6;
export const CROWN_INDEX = 8;
const CONTINUE_KEY = 'hushward.continue';

const lin = (c: [number, number, number]): THREE.Color => new THREE.Color().setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace);

export interface RunSave {
  v: 1;
  seed: number;
  rngState: string;
  difficulty: number;
  lit: number;
  litPos: [number, number, number];
  nextPos: [number, number, number];
  echo: number;
  hushRel: number;
  hushRate: number;
  pilgrims: unknown[];
  groupPos: [number, number, number];
  lost: number;
  climb: number;
  baseY: number;
}

const arr = (v: THREE.Vector3): [number, number, number] => [v.x, v.y, v.z];
const vec = (a: number[]): THREE.Vector3 => new THREE.Vector3(a[0], a[1], a[2]);

interface PendingBeacon {
  from: THREE.Vector3; cands: { p: THREE.Vector3; score: number }[]; best: THREE.Vector3; t0: number; then: () => void;
  job?: Generator<void, THREE.Vector3 | null>; waited?: number; chooseMs?: number; worstStepMs?: number;
  /** the chosen site (null: none reachable) and the frame it was chosen on */
  pick?: THREE.Vector3 | null; pickFrame?: number;
}
interface BeaconNav {
  path(a: THREE.Vector3, b: THREE.Vector3, out: THREE.Vector3[], reach: number): { reachable: boolean }; coverComplete(): boolean;
  reachableInBox?(a: THREE.Vector3, b: THREE.Vector3, pts: THREE.Vector3[], reach: number): boolean;
  reachableSpots?(from: THREE.Vector3): THREE.Vector3[];
}
/** wall-clock ms per fixed step for choosing a beacon site */
const CHOOSE_BUDGET_MS = 2;

export class Run implements System {
  // ---- game.state (CONTRACT.md B)
  started = false;
  halted = false;
  gameOver = false;
  victory = false;
  /** 0 Gentle, 1 Normal, 2 Harsh */
  difficulty = 1;
  beaconsLit = 0;
  maxClimb = 0;
  lost = 0;
  shadesCrushed = 0;
  /** main.gd _region (-1 until the first beacon) */
  regionIndex = -1;
  /** the run is set up (first beacon and pilgrims placed): the title screen can show */
  ready = false;

  // ---- game.beacons
  readonly list: Beacon[] = [];
  current: Beacon | null = null;

  readonly clock = new Clock();
  spawn = new THREE.Vector3();
  baseY = 0;
  private singT = -1;
  private shadeT = 45;
  private tipT = 0;
  /** game seconds someone has been stuck on this leg, and how many "make them a way" hints this leg had */
  private stuckT = 0;
  private wayHints = 0;
  private wayLeg = -1;
  private tipsShown = new Set<string>();
  private loaded: RunSave | null = null;
  /** after a Continue applied before the saved place had streamed in: lift/drop the group onto the live ground */
  private resettle = false;
  private regionFog = REGIONS[0].fogDensity;
  private centroidV = new THREE.Vector3();
  private tmp = new THREE.Vector3();

  constructor(private game: Game, private sys: Systems) {
    try {
      const raw = sessionStorage.getItem(CONTINUE_KEY);
      if (raw) {
        sessionStorage.removeItem(CONTINUE_KEY);
        const d = JSON.parse(raw) as RunSave;
        if (d && d.v === 1 && d.seed === game.seed) this.loaded = d;
      }
    } catch { /* storage unavailable */ }
    if (this.loaded) this.difficulty = this.loaded.difficulty;
    game.world.onEdited((box) => this.onTerrainEdited(box));
    onAny(game.events, 'pilgrim:arrived', ({ p }) => this.onArrived(p));
    onAny(game.events, 'pilgrim:lost', ({ p }) => this.onLost(p));
    onAny(game.events, 'pilgrim:stuck', ({ p, stuck }) => {
      if (stuck && this.started && !this.gameOver) this.msg(`${p.name} can't find a way.`, 2.5);
    });
    game.events.on('world:ready', () => this.setup());
  }

  get region(): number {
    return Math.max(0, this.regionIndex);
  }

  /** main.gd diff(gentle, normal, harsh) */
  diff(gentle: number, normal: number, harsh: number): number {
    return [gentle, normal, harsh][THREE.MathUtils.clamp(this.difficulty, 0, 2)];
  }

  // ------------------------------------------------------------------------------------- start

  /** main.ts calls this right after game.init(): a Continue moves the camera (and so the streaming)
   *  to the saved group before the world is declared ready. */
  afterInit(): void {
    const d = this.loaded;
    this.spawn.copy(this.game.spawn);
    this.baseY = this.spawn.y;
    if (!d) return;
    this.baseY = d.baseY;
    this.spawn.copy(vec(d.groupPos));
    this.game.spawn.copy(this.spawn);
    this.game.rig.focus.copy(this.spawn);
    this.game.rig.snap();
  }

  /** main.gd _try_start_world: once the ground around the camp is there */
  private setup(): void {
    if (this.ready) return;
    const g = this.game;
    if (!this.loaded) {
      this.spawn.copy(g.spawn);
      this.baseY = this.spawn.y; // generated height, like Godot (before surface_y)
    } else if (this.spawn.distanceTo(vec(this.loaded.groupPos)) > 1) {
      // restored at world:ready without the early camera move: go there, settle the group once it streams in
      this.baseY = this.loaded.baseY;
      this.spawn.copy(vec(this.loaded.groupPos));
      g.spawn.copy(this.spawn);
      g.rig.focus.copy(this.spawn);
      g.rig.snap();
      this.resettle = true;
    }
    this.spawn.y = g.world.surfaceY(this.spawn.x, this.spawn.z, this.loaded ? this.spawn.y + 30 : NaN);
    if (!g.rig.groupCentroid) g.rig.groupCentroid = () => this.centroid();
    g.rig.obstacles = () => this.list; // the camera never goes into a cairn
    if (this.loaded) this.applyRestore(this.loaded);
    else {
      this.sys.hush.setLevel(g.spawn.y - 26);
      // the strays (rng) wait for the beacon, as in Godot (they need it to exist)
      this.placeNextBeacon(this.spawn, () => {
        this.placeStrays();
        if (this.started) this.sendPilgrims();
      });
      pilgrimsOf(g)?.spawnGroup(this.spawn.clone(), START_PILGRIMS);
    }
    if (this.loaded) this.placeStrays();
    this.ready = true;
    this.game.events.emit('run:ready', { continued: !!this.loaded });
    if (new URLSearchParams(location.search).has('autostart')) this.begin();
  }

  /** main.gd begin_journey */
  begin(): void {
    if (this.started || !this.ready) return;
    this.started = true;
    const h = this.sys.hush;
    h.rate = 0.045 * this.diff(0.75, 1.0, 1.25);
    if (this.loaded) {
      h.rate = this.loaded.hushRate ?? h.rate;
      this.msg(`The pilgrimage goes on from beacon ${this.beaconsLit}.`, 5);
    } else this.msg('They climb. You are the mountain: shape a way for them.', 5);
    this.game.events.emit('run:begin', {});
    this.sendPilgrims();
  }

  toggleHalt(): void {
    if (!this.started || this.gameOver) return;
    this.halted = !this.halted;
    const ps = pilgrimsOf(this.game);
    if (ps) ps.halted = this.halted;
    if (this.halted) {
      this.msg(isTouchDevice() ? 'The pilgrims wait. Shape their road, then tap Go to send them.' : 'The pilgrims wait. Shape their road, then press Space to send them.', 4);
      this.tip('halt', 'While they wait you can Carve, Raise, Bridge, Tunnel and place guide lanterns. The glowing dots show the route they\'ll take. The Hush keeps rising, so don\'t wait too long.');
    } else {
      this.msg('They walk on.', 2);
      this.sendPilgrims();
    }
    this.game.events.emit('run:halt', { halted: this.halted });
  }

  /** Keep climbing after the Crown: endless mode. */
  continueEndless(): void {
    if (!this.victory || !this.gameOver) return;
    this.gameOver = false;
    this.game.economy.gameOver = false;
    this.sys.hush.rate = 0.045 + 0.012 * this.beaconsLit;
    this.msg('The pilgrimage goes on, into the unmapped peaks.', 5);
    this.game.events.emit('run:endless', {});
  }

  /** main.gd: R after game over reloads the scene */
  restart(): void {
    location.reload();
  }

  // ------------------------------------------------------------------------------------- beacons

  /** candidates drawn, waiting for the navmesh to cover them (see placeNextBeacon) */
  private pendingBeacon: PendingBeacon | null = null;

  /**
   * main.gd _place_next_beacon. The rng calls are Godot's (the direction, then all 14 candidates are drawn
   * up front); the choice then prefers a site the pilgrims can actually reach: once the navmesh tiles
   * around the candidates are baked (a few seconds, behind the title screen or the singing), the best-scoring
   * candidate whose base the navmesh reaches from the group within 2.5 m wins. Old choice if none can be
   * reached (or no navmesh within 12 s). `then` runs once the beacon exists (strays, routing).
   */
  private placeNextBeacon(from: THREE.Vector3, then: () => void = () => {}): void {
    const g = this.game, rng = g.rng, w = g.world;
    const idx = this.list.length;
    const spacing = Math.min(55 + idx * 12, 100);
    const dirAngle = rng.randfRange(-0.55, 0.55);
    const guess = new THREE.Vector3(from.x + Math.sin(dirAngle) * spacing, from.y, from.z - Math.cos(dirAngle) * spacing);
    // the first cairn is a gentle introduction: a little higher than the camp, on fairly level ground
    const wantY = idx === 0 ? from.y + 8 : Infinity;
    const best = guess.clone();
    let bestY = -Infinity, bestScore = Infinity;
    const cands: { p: THREE.Vector3; score: number }[] = [];
    for (let i = 0; i < 14; i++) {
      const cx = guess.x + rng.randfRange(-22, 22);
      const cz = guess.z + rng.randfRange(-22, 22);
      const y = w.groundHeight(cx, cz);
      const score = wantY === Infinity ? -y : Math.abs(y - wantY) + Math.abs(w.groundHeight(cx + 3, cz) - y) * 3;
      cands.push({ p: new THREE.Vector3(cx, y, cz), score });
      if (score < bestScore) {
        bestScore = score;
        bestY = y;
        best.set(cx, 0, cz);
      }
    }
    best.y = bestY;
    const nav = navOf(g) as { path?: unknown } | undefined;
    const ps = pilgrimsOf(g) as unknown as { extraCover?: THREE.Vector3[] } | undefined;
    if (nav?.path && ps?.extraCover) {
      ps.extraCover.push(...cands.map((c) => c.p));
      this.pendingBeacon = { from: from.clone(), cands, best, t0: performance.now(), then };
      return;
    }
    this.finishBeacon(from, best);
    then();
  }

  /** a pending beacon: choose once its candidates are on the navmesh (called every fixed step). The choice
   *  (up to ~26 Detour path searches + a scan of every reachable polygon) is a generator run ≤ CHOOSE_BUDGET_MS
   *  per step: done in one go it was the 50-120 ms frame when the first cairn was placed. */
  private pollBeacon(): void {
    const pb = this.pendingBeacon;
    if (!pb) return;
    const frame = this.game.renderer.renderer.info.render.frame;
    if (pb.pick !== undefined) {
      // chosen: build it on a later frame than the last search (each was ~15-30 ms of a frame's work)
      if (frame !== pb.pickFrame) this.placePending(pb, pb.pick);
      return;
    }
    if (!pb.job) {
      const nav = navOf(this.game) as unknown as BeaconNav;
      const waited = performance.now() - pb.t0;
      if (!nav.coverComplete() && waited < 12000) return;
      pb.waited = waited;
      pb.job = this.chooseBeacon(pb, nav);
    }
    const t0 = performance.now();
    let r = pb.job.next();
    while (!r.done && performance.now() - t0 < CHOOSE_BUDGET_MS) r = pb.job.next();
    const stepMs = performance.now() - t0;
    pb.chooseMs = (pb.chooseMs ?? 0) + stepMs;
    pb.worstStepMs = Math.max(pb.worstStepMs ?? 0, stepMs);
    if (!r.done) return;
    pb.pick = r.value;
    pb.pickFrame = frame;
  }

  private placePending(pb: PendingBeacon, pick: THREE.Vector3 | null): void {
    const ps = pilgrimsOf(this.game) as unknown as { extraCover?: THREE.Vector3[] } | undefined;
    if (ps?.extraCover) ps.extraCover.length = 0;
    this.pendingBeacon = null;
    const waited = pb.waited ?? 0;
    console.info(`BEACON ${this.list.length}: ${pick ? 'reachable site' : 'no reachable candidate, old choice'} after ${(waited / 1000).toFixed(1)} s (${(pb.chooseMs ?? 0).toFixed(1)} ms to choose over ${(performance.now() - pb.t0 - waited).toFixed(0)} ms, worst step ${(pb.worstStepMs ?? 0).toFixed(1)} ms)`);
    this.finishBeacon(pb.from, (pick ?? pb.best).clone());
    pb.then();
  }

  /** yields after every path search (the caller stops when its time is up) */
  private *chooseBeacon(pb: PendingBeacon, nav: BeaconNav): Generator<void, THREE.Vector3 | null> {
    const from = groupOf(this.game).length ? this.centroid().clone() : this.spawn.clone();
    const out: THREE.Vector3[] = [];
    // the box the navmesh will have once this beacon is the goal: the pilgrims, their guide lanterns, the beacon
    const ps0 = pilgrimsOf(this.game) as unknown as { alive?(): { position: THREE.Vector3 }[] } | undefined;
    const pts = [...(ps0?.alive?.() ?? []).map((p) => p.position.clone()), ...((guidesOf(this.game) as { lanterns?: THREE.Vector3[] } | undefined)?.lanterns ?? []).map((l) => l.clone())];
    for (const c of [...pb.cands].sort((a, b) => a.score - b.score)) {
      const ok = nav.reachableInBox ? nav.reachableInBox(from, c.p, pts, 2.5) : nav.path(from, c.p, out, 2.5).reachable;
      if (ok) return c.p;
      yield;
    }
    if (nav.reachableInBox && nav.reachableSpots) return yield* this.reachableSite(pb, from, pts, nav as Required<BeaconNav>);
    return null;
  }

  /** None of Godot's 14 candidates can be walked to (the PC version then leaves the group under a step
   *  until the player builds a way): pick the best-scoring walkable spot in the same area instead, scored
   *  like the candidates (first cairn: about 8 m above the camp on level ground; later: as high as possible).
   *  No rng draws, so every later choice stays Godot's. */
  private *reachableSite(pb: PendingBeacon, from: THREE.Vector3, pts: THREE.Vector3[], nav: Required<BeaconNav>): Generator<void, THREE.Vector3 | null> {
    const w = this.game.world, idx = this.list.length;
    let gx = 0, gz = 0;
    for (const c of pb.cands) { gx += c.p.x; gz += c.p.z; }
    gx /= pb.cands.length; gz /= pb.cands.length;
    const spacing = Math.hypot(gx - pb.from.x, gz - pb.from.z);
    const wantY = idx === 0 ? pb.from.y + 8 : Infinity;
    const spots: { p: THREE.Vector3; score: number }[] = [];
    const all = nav.reachableSpots(from);
    yield;
    for (let i = 0; i < all.length; i++) {
      const s = all[i];
      if ((i & 7) === 7) yield;
      const dg = Math.hypot(s.x - gx, s.z - gz), df = Math.hypot(s.x - pb.from.x, s.z - pb.from.z);
      // the first cairn may come closer (a camp in a hollow still gets a walkable first goal)
      if (dg > (idx === 0 ? 60 : 34) || df < (idx === 0 ? Math.min(25, spacing * 0.55) : spacing * 0.55) || s.y < this.game.hushLevel + 6) continue;
      const y = w.groundHeight(s.x, s.z);
      if (Math.abs(y - s.y) > 1.5) continue; // under an overhang / on a bridge: not a beacon site
      const flat = Math.abs(w.groundHeight(s.x + 3, s.z) - y) + Math.abs(w.groundHeight(s.x, s.z + 3) - y);
      spots.push({ p: new THREE.Vector3(s.x, y, s.z), score: (wantY === Infinity ? -y : Math.abs(y - wantY)) + flat * 3 + dg * 0.05 });
    }
    spots.sort((a, b) => a.score - b.score);
    for (const s of spots.slice(0, 12)) {
      yield;
      if (nav.reachableInBox(from, s.p, pts, 2.5)) return s.p;
    }
    return null;
  }

  private finishBeacon(from: THREE.Vector3, best: THREE.Vector3): void {
    const g = this.game;
    const b = this.makeBeacon(this.list.length, best);
    this.current = b;
    this.updateRegion(b.index);
    this.clock.after(3, () => {
      if (this.current === b || this.list.includes(b)) this.sys.dangers.scatterLedges(this.centroid().clone(), b.position);
    });
    this.sys.boulders.scatter(from.clone(), best.clone());
    g.events.emit('beacon:next', { index: b.index, kind: b.kind, position: b.position.clone() });
  }

  private makeBeacon(index: number, pos: THREE.Vector3): Beacon {
    let kind = BeaconKind.CAIRN;
    if (index === CROWN_INDEX) kind = BeaconKind.CROWN;
    else if (index % 3 === 2) kind = Math.floor(index / 3) % 2 === 0 ? BeaconKind.DEEP_BELL : BeaconKind.GATHERING;
    const b = new Beacon(index, kind, pos.clone(), this.sys.fx, this.game.quality.level === 'phone');
    this.game.renderer.scene.add(b.object);
    // meshes on later frames, a step at a time (a job re-queues itself until the beacon is built)
    const steps = b.buildSteps();
    const step = (): void => {
      if (!steps.next().done && this.list.includes(b)) this.clock.queue(step);
    };
    this.clock.queue(step);
    this.list.push(b);
    return b;
  }

  /** route the group (through guide lanterns, if section A's guides exist) to the current beacon */
  private sendPilgrims(): void {
    const gd = guidesOf(this.game);
    if (gd?.retarget) gd.retarget();
    else if (this.current) pilgrimsOf(this.game)?.setGoal(this.current.position.clone());
  }

  private onArrived(p: PilgrimLike): void {
    const b = this.current;
    if (!p || p.stray || !b || !this.started) return;
    const eco = this.game.economy;
    eco.add(12);
    if (roleIs(p, 'ELDER')) eco.add(15); // the elder knows the old songs
    if (b.lit) return;
    b.light();
    this.sfx('bell', -2);
    this.beaconsLit++;
    eco.add(25);
    this.sys.hush.rate += 0.012 * this.diff(0.75, 1.0, 1.25);
    const n = this.beaconsLit;
    if (n - 1 < STORY.length) {
      const line = STORY[n - 1];
      this.clock.after(4.8, () => {
        this.game.events.emit('story', { text: line }); // the UI shows it (7 s)
      });
    }
    const h = this.sys.hush;
    switch (b.kind) {
      case BeaconKind.CROWN:
        h.recede(30);
        this.sfx('bell', 2, 0.5);
        this.msg('The Crown is lit.', 5);
        this.clock.after(6, () => this.win());
        break;
      case BeaconKind.DEEP_BELL:
        h.recede(10);
        this.sfx('bell', 0, 0.6);
        this.msg('The Deep Bell sounds. The Hush falls far back.', 4.5);
        break;
      case BeaconKind.GATHERING:
        h.recede(5);
        this.gatherStrays(2);
        this.msg('The Gathering Fire calls the lost out of the dark.', 4.5);
        break;
      default:
        h.recede(5);
        this.msg(`Beacon ${n} is lit. The Hush draws back.`, 4);
    }
    this.game.events.emit('beacon:lit', { index: b.index, kind: b.kind });
    this.singT = 9;
  }

  /** after the singing: the next beacon wakes (main.gd _update_game, _sing_t) */
  private nextLeg(): void {
    const cur = this.current!;
    this.placeNextBeacon(cur.position, () => this.nextLegReady());
  }

  private nextLegReady(): void {
    this.placeStrays();
    this.sendPilgrims();
    const b = this.current!;
    if (b.kind === BeaconKind.CAIRN) this.msg('A new beacon wakes, higher up.', 3);
    else this.msg(`Far above, a ${KIND_NAMES[b.kind]} wakes.`, 3.5);
    // the checkpoint (section C saves it) on a later frame
    this.clock.queue(() => {
      if (!this.gameOver) this.game.events.emit('run:checkpoint', {});
    });
  }

  private win(): void {
    if (this.victory) return;
    this.victory = true;
    this.gameOver = true; // pauses the journey (Hush stops) until the player chooses
    this.game.economy.gameOver = true;
    this.sys.hush.rate = 0;
    if (groupOf(this.game).length) this.maxClimb = Math.max(this.maxClimb, this.centroid().y - this.baseY);
    this.game.events.emit('game:over', { victory: true });
  }

  private lose(): void {
    this.gameOver = true;
    this.game.economy.gameOver = true;
    this.sys.hush.rate = 0.4;
    void this.game.world.persistence.clear().catch(() => {});
    this.game.events.emit('game:over', { victory: false });
  }

  // ------------------------------------------------------------------------------------- regions

  private updateRegion(beaconIndex: number): void {
    const r = Math.min(Math.floor(beaconIndex / 3), REGIONS.length - 1);
    if (r === this.regionIndex) return;
    const first = this.regionIndex < 0;
    this.regionIndex = r;
    const reg = REGIONS[r];
    this.game.events.emit('region:changed', { index: r, name: reg.name, line: reg.line, card: beaconIndex > 0 });
    // the land itself changes mood: fog, sky, Hush and snow (8 s tween)
    const rend = this.game.renderer;
    const fromC = rend.fog.color.clone(), toC = lin(reg.horizon);
    const fromD = this.regionFog, toD = reg.fogDensity;
    if (first && beaconIndex === 0) {
      rend.fog.color.copy(toC);
      this.regionFog = toD;
    } else
      this.clock.tween(8, (k) => {
        rend.fog.color.copy(fromC).lerp(toC, k);
        this.regionFog = THREE.MathUtils.lerp(fromD, toD, k);
      });
    rend.mountainUniforms.hushEdge.value.copy(lin(reg.hush));
    this.sys.weather.setRegionSnow(reg.snow);
  }

  // ------------------------------------------------------------------------------------- strays

  /** one stray waits somewhere between the group and the next beacon (main.gd _place_strays) */
  private placeStrays(): void {
    const g = this.game, rng = g.rng;
    if (!this.current || rng.randf() > 0.7) return;
    const a = groupOf(g).length ? this.centroid().clone() : this.spawn.clone();
    const b = this.current.position;
    const p0 = a.lerp(b, rng.randfRange(0.35, 0.7));
    const p = g.world.findFlatSite(p0, 16, 16, g.rng, this.sys.hush.level + 12);
    p.y += 0.5;
    const ps = pilgrimsOf(g);
    if (!ps) return;
    const st = ps.spawn(p);
    st.stray = true;
  }

  /** the Gathering Fire calls two lost pilgrims (main.gd _gather_strays) */
  private gatherStrays(n: number): void {
    const g = this.game, rng = g.rng, b = this.current!;
    const ps = pilgrimsOf(g);
    for (let i = 0; i < n; i++) {
      const a = rng.randf() * Math.PI * 2;
      const r = rng.randfRange(4, 7);
      const pos = new THREE.Vector3(b.position.x + Math.cos(a) * r, b.position.y, b.position.z + Math.sin(a) * r);
      pos.y = g.world.surfaceY(pos.x, pos.z, pos.y + 20) + 0.3;
      if (!ps) continue;
      const p = ps.spawn(pos);
      p.stray = false;
      p.sing?.();
      this.sys.fx.burst('holy', pos.clone().setY(pos.y + 1), 0.2);
      emitAny(g.events, 'pilgrim:joined', { p });
    }
  }

  // ------------------------------------------------------------------------------------- shades

  private spawnShade(): void {
    const g = this.game, rng = g.rng;
    if (this.sys.shades.count() >= Math.min(2 + this.beaconsLit, 5)) return;
    const c = this.centroid();
    const nav = navOf(g);
    let best: THREE.Vector3 | null = null;
    // shades come from below: the lowest walkable ground near the group, out of sight
    for (let i = 0; i < 16; i++) {
      const a = rng.randf() * Math.PI * 2;
      const r = rng.randfRange(18, 40);
      const p = new THREE.Vector3(c.x + Math.cos(a) * r, this.sys.hush.level, c.z + Math.sin(a) * r);
      const q = nav?.closestPoint?.(p) ?? new THREE.Vector3(p.x, g.world.surfaceY(p.x, p.z), p.z);
      const d = Math.hypot(q.x - c.x, q.z - c.z);
      if (d > 12 && d < 50 && q.y < c.y - 4 && (!best || q.y < best.y)) best = q;
    }
    if (!best) return;
    this.sys.shades.spawn(best);
    this.msg('Something stirs below.', 3);
  }

  onShadeCrushed(): void {
    this.shadesCrushed++;
    this.game.economy.add(15);
    this.msg('The mountain throws off a shade.', 3);
  }

  // ------------------------------------------------------------------------------------- loop

  fixedUpdate(dt: number): void {
    this.clock.tick(dt);
    this.pollBeacon();
    for (const b of this.list) b.tick(dt);
    const g = this.game;
    const eco = g.economy;
    // Echo: the mountain slowly gathers its will. Godot: echo += delta·0.9·time_scale·diff·storm, with
    // delta already scaled, so 2x speed returns Echo 4x as fast per second (9x at 3x).
    eco.regen = this.started && !this.gameOver ? 0.9 * g.timeScale * this.diff(1.25, 1.0, 0.85) * this.sys.dangers.echoFactor() : 0;
    if (!this.started || this.gameOver) return;

    const grp = groupOf(g);
    if (this.resettle && g.world.isEditable(this.spawn.x, this.spawn.z)) {
      this.resettle = false;
      for (const p of grp)
        if (Math.hypot(p.position.x - this.spawn.x, p.position.z - this.spawn.z) < 12) p.position.y = g.world.surfaceY(p.position.x, p.position.z, p.position.y + 30) + 0.3;
    }
    // Strays: lone pilgrims waiting on the mountainside join when the group passes.
    const ps = pilgrimsOf(g);
    if (ps) {
      for (const st of ps.alive()) {
        if (!st.stray) continue;
        for (const p of grp) {
          if (p.position.distanceTo(st.position) < 7) {
            st.stray = false;
            this.sendPilgrims();
            this.msg(`${st.name} joins the climb.`, 3);
            emitAny(g.events, 'pilgrim:joined', { p: st });
            break;
          }
        }
      }
    }

    // Shades of the Hush start hunting once the first beacon is lit.
    if (this.beaconsLit > 0) {
      this.shadeT -= dt;
      if (this.shadeT <= 0) {
        // the climb gets harder: shades come sooner with every beacon lit
        this.shadeT = g.rng.randfRange(30, 40) * Math.max(0.4, 1 - 0.15 * (this.beaconsLit - 1));
        this.spawnShade();
      }
    }

    // After a beacon is lit and the singing is done, move on.
    if (this.singT >= 0) {
      this.singT -= dt;
      if (this.singT < 0) this.nextLeg();
    }

    if (grp.length) this.maxClimb = Math.max(this.maxClimb, this.centroid().y - this.baseY);
    else this.lose();

    this.tipT -= dt;
    if (this.tipT <= 0) {
      this.tipT = 0.25;
      this.checkTips(grp);
    }
  }

  update(): void {
    this.clock.runJobs();
    // fog: the region's density, thickened by a blizzard
    this.game.renderer.fog.density = this.regionFog * this.sys.dangers.fogFactor();
    for (const b of this.list) b.requestLight();
  }

  // ------------------------------------------------------------------------------------- tips

  private checkTips(grp: PilgrimLike[]): void {
    const touch = isTouchDevice();
    for (const p of grp) {
      if (!p.stuck || !p.refusing) continue;
      this.tip('refuse', touch
        ? 'Their only way leads down into the Hush, so they refuse it. Use Raise to build higher ground, or Bridge over the low part.'
        : 'Their only way leads down into the Hush, so they refuse it.  Press 2 (Raise) to build higher ground, or Bridge over the low part.');
    }
    this.wayHint(grp, touch);
    if (this.game.economy.echo < 8) this.tip('echo', 'Out of Echo.  It slowly returns on its own, and each pilgrim who reaches a beacon gives some back.');
    if (this.beaconsLit === 1) this.tip('lit', 'A beacon is lit: the Hush draws back a little.  Shades won\'t come near a lit beacon.');
    if (this.sys.shades.count() > 0)
      this.tip('shade', touch
        ? 'A shade is climbing toward the lanterns. Pick Carve and hold right under it to throw it off, or roll a boulder onto it.'
        : 'A shade is climbing toward the lanterns.  Press 1 (Carve) and click right under it to throw it off, or roll a boulder onto it.');
  }

  /** Stuck for a while: say what to build, where, and how (every leg, again if it lasts). The PC game's
   *  one-time "stuck" tip named Tunnel and Bridge only, while most later beacons stand on a step above the
   *  group, which only Stairs climbs; on a phone the player also needs the taps spelled out. */
  private wayHint(grp: PilgrimLike[], touch: boolean): void {
    const b = this.current;
    if (!b || b.lit || this.halted || this.singT >= 0) { this.stuckT = 0; return; }
    if (this.wayLeg !== b.index) { this.wayLeg = b.index; this.wayHints = 0; this.stuckT = 0; }
    const stuck = grp.filter((p) => p.stuck && !p.refusing && !p.stray);
    if (!stuck.length) { this.stuckT = Math.max(0, this.stuckT - 0.5); return; }
    this.stuckT += 0.25;
    if (this.stuckT < 9 + this.wayHints * 45 || this.wayHints >= 3) return;
    this.wayHints++;
    // part of the group walks on: the stuck ones are cut off, and the way to build leads back to the others
    const free = grp.filter((p) => !p.stuck && !p.stray);
    let lead = stuck[0], best = Infinity, goal = b.position;
    for (const p of stuck) {
      const d = Math.hypot(p.position.x - b.position.x, p.position.z - b.position.z);
      if (d < best) { best = d; lead = p; }
    }
    if (free.length) {
      let bf = Infinity;
      for (const q of free) {
        const d = q.position.distanceTo(lead.position);
        if (d < bf) { bf = d; goal = q.position; }
      }
    }
    const w = this.game.world, at = lead.position;
    const dist = Math.hypot(goal.x - at.x, goal.z - at.z) || 1;
    const fx = (goal.x - at.x) / dist, fz = (goal.z - at.z) / dist;
    const rise = goal.y - at.y;
    // the ground between them and where they should go: a ridge above both ends wants a tunnel (if it can
    // climb that much: 28°), a dip below both ends a bridge, else a climb wants stairs
    let peak = -Infinity, dip = Infinity;
    for (let d = 1.5; d < dist - 1; d += 1) {
      const x = at.x + fx * d, z = at.z + fz * d;
      const line = at.y + rise * (d / dist);
      const gy = w.surfaceY(x, z, Math.max(at.y, goal.y) + 40) - line;
      if (gy > peak) peak = gy;
      if (gy < dip) dip = gy;
    }
    const ridge = peak > 5, gap = dip < -3;
    const tool = ridge && Math.abs(rise) <= dist * 0.5 ? 'Tunnel' : rise > 1.5 ? 'Stairs' : gap ? 'Bridge' : ridge ? 'Tunnel' : 'Bridge';
    const names = stuck.length === 1 ? lead.name : stuck.length === 2 ? `${stuck[0].name} and ${stuck[1].name}` : `${stuck.length} pilgrims`;
    const find = touch ? ' (tap a ? marker to find them)' : '';
    const who = free.length ? `${names} ${stuck.length === 1 ? 'is' : 'are'} cut off from the others${find}.` : stuck.length === 1 ? `${lead.name} can't find a way.` : 'The pilgrims can\'t find a way.';
    const there = free.length ? 'the others' : 'the beacon';
    const how = tool === 'Stairs'
      ? (touch
        ? `${free.length ? 'The others are' : 'The beacon is'} ${Math.max(1, Math.round(rise))} m above. Pick Stairs, tap the ground at their feet, then ${free.length ? 'the ground where the others are' : 'the beacon (tap its marker to look)'}, and ✓.${rise > 30 ? ' Too steep for one flight? Build a second from where it ends.' : ''}`
        : `${free.length ? 'The others are' : 'The beacon is'} ${Math.max(1, Math.round(rise))} m above. Press 7 (Stairs) and drag from their feet up to ${there}.${rise > 30 ? ' Too steep for one flight? Build a second from where it ends.' : ''}`)
      : tool === 'Bridge'
        ? (touch ? `A gap is in the way. Pick Bridge, tap the ground at their feet, then the far side toward ${there}, and ✓.` : `A gap is in the way. Press 3 (Bridge) and drag from their feet across toward ${there}.`)
        : (touch ? `A ridge is in the way. Pick Tunnel, tap the ground at their feet, then ${free.length ? 'the others' : 'the beacon'} (tap its marker to look), and ✓.` : `A ridge is in the way. Press 5 (Tunnel) and drag from their feet through the rock to ${there}.`);
    this.game.events.emit('tip', { key: `way:${b.index}:${this.wayHints}`, text: `${who} ${how}` });
  }

  /** hud.tip: each key once per run */
  tip(key: string, text: string): void {
    if (this.tipsShown.has(key)) return;
    this.tipsShown.add(key);
    this.game.events.emit('tip', { key, text });
  }

  msg(text: string, seconds: number): void {
    this.game.events.emit('hud:message', { text, seconds });
  }

  sfx(name: string, db: number, pitch = 1): void {
    this.game.events.emit('sfx', { name, db, pitch });
  }

  // ------------------------------------------------------------------------------------- helpers

  /** main.gd pilgrim_centroid() (a shared vector: copy it to keep it) */
  centroid(): THREE.Vector3 {
    return groupCentroid(this.game, this.spawn, this.centroidV);
  }

  /** main.gd lanterns_near: pilgrims (and a lit current beacon within 20 m) near pos */
  lanternsNear(pos: THREE.Vector3, r: number, except?: PilgrimLike): number {
    let n = 0;
    for (const p of groupOf(this.game)) if (p !== except && p.position.distanceTo(pos) < r) n++;
    const b = this.current;
    if (b?.lit && b.position.distanceTo(pos) < 20) n++;
    return n;
  }

  /** main.gd role_near */
  roleNear(role: 'LAMPBEARER' | 'SCOUT' | 'ELDER' | 'CHILD', pos: THREE.Vector3, r: number, except?: PilgrimLike): boolean {
    return groupOf(this.game).some((p) => p !== except && roleIs(p, role) && p.position.distanceTo(pos) < r);
  }

  /** Edits: lift buried pilgrims (main.gd unbury), shades thrown off by Carve/Raise right under them,
   *  Raise shores up cracked ledges, boulders lose their support. The first edit begins the journey.
   *  Avalanches are NOT started by edits (they are timed events in Dangers). */
  private onTerrainEdited(box: EditBox): void {
    if (this.sys.systemEdit) return; // a collapse/landslide from the systems themselves
    const c = this.tmp.set((box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2, (box.z0 + box.z1) / 2);
    const radius = Math.max(box.x1 - box.x0, box.z1 - box.z0) / 2 - 2;
    this.unbury(c, radius);
    const tools = this.game.tools;
    if (tools.tool === ToolId.CARVE || tools.tool === ToolId.RAISE) {
      const hit = tools.hit?.point ?? c;
      this.sys.shades.throwOff(hit, tools.radius + 1.5);
    }
    if (tools.tool === ToolId.RAISE) this.sys.dangers.onRaise(tools.hit?.point ?? c, tools.radius);
    else if (tools.tool === ToolId.STAIRS || tools.tool === ToolId.BRIDGE) this.sys.dangers.onBuilt(box);
    this.sys.boulders.onEdit(c, radius);
    if (this.ready && !this.started && !this.gameOver) this.begin();
  }

  /** main.gd unbury: Raise/Smooth/Bridge can grow ground around a pilgrim's feet: lift them to the surface */
  unbury(center: THREE.Vector3, radius: number): void {
    const w = this.game.world;
    for (const p of pilgrimsOf(this.game)?.alive() ?? []) {
      if (p.position.distanceTo(center) > radius + 2.5) continue;
      const bx = p.position.x, by = p.position.y + 0.35, bz = p.position.z;
      if (w.sdf(bx, by, bz) >= -0.1) continue;
      for (let y = by; y < by + radius * 2 + 4; ) {
        y += 0.25;
        if (w.sdf(bx, y, bz) > 0.2) {
          p.position.y = y + 0.1;
          p.velocity?.set(0, 0, 0);
          break;
        }
      }
    }
  }

  private onLost(p: PilgrimLike): void {
    if (!p || p.stray) return;
    this.lost++;
    this.sfx('quiet', -4);
    this.msg(`${p.name} has gone quiet.`, 4);
  }

  // ------------------------------------------------------------------------------------- save

  /** main.gd _write_checkpoint data (null until a beacon is lit, or after game over) */
  serializeRun(): RunSave | null {
    if (this.list.length < 2 || (this.gameOver && !this.victory)) return null;
    const ps = pilgrimsOf(this.game);
    const lit = this.list[this.list.length - 2];
    const ids = groupOf(this.game).map((p) => p.identity());
    return {
      v: 1, seed: this.game.seed, rngState: this.game.rng.stateValue.toString(), difficulty: this.difficulty,
      lit: this.beaconsLit, litPos: arr(lit.position), nextPos: arr(this.current!.position),
      echo: this.game.economy.echo, hushRel: this.sys.hush.level - lit.position.y, hushRate: this.sys.hush.rate,
      pilgrims: ps ? ids : [], groupPos: arr(this.centroid()), lost: this.lost, climb: this.maxClimb, baseY: this.baseY,
    };
  }

  /** Continue from a checkpoint (section C calls restoreRun(run, pilgrims) and then begin()).
   *  Before the run is set up (C's ?continue path at world:ready) it is applied in place, pilgrims
   *  included. Once a fresh run is already on the mountain (title screen Continue), the page reloads into
   *  the checkpoint with ?continue=1, like Godot's SaveGame.continue_run reloading the scene; the camera
   *  then streams the saved place in before the world is declared ready. */
  restoreRun(d: RunSave, pilgrims?: unknown[]): void {
    if (!d || d.v !== 1) return;
    if (pilgrims && pilgrims.length) d = { ...d, pilgrims };
    if (!this.ready) {
      this.loaded = d;
      this.difficulty = d.difficulty;
      if (this.game.ready) this.setup(); // world already streamed: apply now (pilgrims spawn here)
      return;
    }
    try {
      sessionStorage.setItem(CONTINUE_KEY, JSON.stringify(d));
    } catch { /* the reload still continues through ?continue */ }
    const u = new URL(location.href);
    u.searchParams.set('seed', String(d.seed));
    u.searchParams.set('continue', '1');
    u.searchParams.delete('autostart');
    location.replace(u.toString());
  }

  /** main.gd _restore_checkpoint */
  private applyRestore(d: RunSave): void {
    const g = this.game;
    const litI = d.lit - 1;
    const lb = this.makeBeacon(litI, vec(d.litPos));
    lb.light();
    this.beaconsLit = d.lit;
    this.victory = litI >= CROWN_INDEX;
    const nb = this.makeBeacon(litI + 1, vec(d.nextPos));
    this.current = nb;
    this.updateRegion(nb.index);
    this.sys.boulders.scatter(lb.position.clone(), nb.position.clone());
    this.clock.after(3, () => this.sys.dangers.scatterLedges(this.centroid().clone(), nb.position));
    const ids = d.pilgrims ?? [];
    const ps = pilgrimsOf(g);
    for (let i = 0; i < ids.length; i++) {
      const a = (Math.PI * 2 * i) / Math.max(ids.length, 1);
      const p = new THREE.Vector3(this.spawn.x + Math.cos(a) * 2.2, 0, this.spawn.z + Math.sin(a) * 2.2);
      p.y = g.world.surfaceY(p.x, p.z, this.spawn.y + 30) + 0.3;
      ps?.spawn(p, ids[i]);
    }
    g.economy.echo = d.echo;
    g.economy.add(0);
    this.sys.hush.setLevel(lb.position.y + (d.hushRel ?? -26));
    this.lost = d.lost ?? 0;
    this.maxClimb = d.climb ?? 0;
    g.rng.stateValue = BigInt(d.rngState);
    g.events.emit('beacon:next', { index: nb.index, kind: nb.kind, position: nb.position.clone() });
  }

  dispose(): void {
    for (const b of this.list) b.dispose();
    this.clock.clear();
  }
}
