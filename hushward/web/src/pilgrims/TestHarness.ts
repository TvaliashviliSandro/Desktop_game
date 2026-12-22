// ?testpilgrims: a tiny stand-in for the rules port (B) so the pilgrims can be checked on their own.
// Spawns the group at game.spawn and sends it to a goal ~60 m uphill (toward -Z, the highest of a fan of
// candidates). Exposes counters for the Playwright tests (window.hush.pilgrims.harness).
import * as THREE from 'three';
import type { Game } from '../core/Game';
import type { Label } from './Labels';
import { PState } from './Pilgrim';
import type { Pilgrims } from './Pilgrims';

export class TestHarness {
  goal = new THREE.Vector3();
  arrived = new Set<string>();
  lost: string[] = [];
  stuckEvents = 0;
  t = 0;
  firstMoveT = -1;
  firstMoveBakes = 0;
  /** sim time the goal was set (the fan of candidate goals is baked first) */
  goalT = -1;
  allArrivedT = -1;
  private label: Label | null = null;
  private start0 = new THREE.Vector3();

  /** auto = stand-in for the missing rules port in a normal run: wait for the title screen's Begin */
  constructor(private game: Game, private mgr: Pilgrims, readonly auto = false) {
    game.events.on('pilgrim:arrived', ({ p }) => this.arrived.add(p.name));
    game.events.on('pilgrim:lost', ({ p }) => this.lost.push(p.name));
    game.events.on('pilgrim:stuck', ({ stuck }) => stuck && this.stuckEvents++);
  }

  private cands: THREE.Vector3[] = [];
  private choosing = false;
  private waitT = 0;

  /** with the rules port installed the harness only watches: Run spawns the group and sets the beacons */
  private passive = false;

  start(): void {
    const g = this.game, w = g.world;
    if (this.mgr.rulesPort) {
      this.passive = true;
      (g as unknown as { state?: { begin(): void } }).state?.begin();
      return;
    }
    const s = g.spawn;
    // candidate goals on a fan 45-65 m uphill (toward -Z), higher than the camp
    for (let a = -0.8; a <= 0.8; a += 0.1)
      for (let d = 45; d <= 65; d += 5) {
        const x = s.x + Math.sin(a) * d, z = s.z - Math.cos(a) * d;
        const y = w.groundHeight(x, z);
        if (y > s.y + 3) this.cands.push(new THREE.Vector3(x, y, z));
      }
    this.mgr.spawnGroup(s, 6);
    this.start0.copy(this.mgr.centroid());
    // bake the whole fan first, then send them to the highest goal they can actually reach
    this.mgr.extraCover.push(...this.cands);
    this.choosing = true;
  }

  private choose(): void {
    const s = this.game.spawn;
    const out: THREE.Vector3[] = [];
    let best: THREE.Vector3 | null = null, fallback: THREE.Vector3 | null = null;
    for (const c of this.cands) {
      const r = this.mgr.nav.path(s, c, out);
      if (r.reachable && (!best || c.y > best.y)) best = c;
      if (!fallback || c.y > fallback.y) fallback = c;
    }
    this.goal.copy(best ?? fallback!);
    this.mgr.extraCover.length = 0;
    this.choosing = false;
    this.mgr.setGoal(this.goal);
    this.start0.copy(this.mgr.centroid());
    this.goalT = this.t;
    const g = this.game;
    if (!this.auto) (g as unknown as { state?: { started: boolean; begin(): void } }).state?.begin(); // skip the title screen
    if (this.auto) return;
    const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.3, 6, 8).translate(0, 3, 0), new THREE.MeshBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0.6 }));
    pillar.position.copy(this.goal);
    g.renderer.scene.add(pillar);
    this.label = this.mgr.labels.add('pl-goal');
    this.label.text = 'goal';
    this.label.visible = true;
    this.label.pos.copy(this.goal).y += 6.5;
    console.info(`TEST pilgrims: spawn ${s.x.toFixed(1)},${s.y.toFixed(1)},${s.z.toFixed(1)} goal ${this.goal.x.toFixed(1)},${this.goal.y.toFixed(1)},${this.goal.z.toFixed(1)} reachable=${!!best} after ${this.t.toFixed(1)} s (${this.mgr.nav.bakeCount} tiles)`);
  }

  fixedUpdate(dt: number): void {
    this.t += dt;
    const st = (this.game as unknown as { state?: { started: boolean; begin(): void } }).state;
    if (this.passive && st && !st.started) st.begin(); // (Run may not have been ready at start())
    if (this.passive && this.goalT < 0) {
      if (st && !st.started) return;
      if (!this.mgr.goal || !this.mgr.count()) return;
      this.goal.copy(this.mgr.goal);
      this.start0.copy(this.mgr.centroid());
      this.goalT = this.t;
    }
    if (this.passive) this.goal.copy(this.mgr.goal ?? this.goal);
    if (this.choosing) {
      // bake the fan right away (even behind the title screen); send them once the journey begins
      this.waitT += dt;
      if ((this.mgr.nav.coverComplete() || this.waitT > 6) && (!this.auto || this.mgr.started)) this.choose();
      return;
    }
    if (!this.mgr.goal) return; // (fixed steps can run before start())
    const c = this.mgr.centroid();
    if (this.firstMoveT < 0 && Math.hypot(c.x - this.start0.x, c.z - this.start0.z) > 1.0) {
      this.firstMoveT = this.t;
      this.firstMoveBakes = this.mgr.nav.bakeCount;
    }
    const al = this.mgr.alive();
    if (this.allArrivedT < 0 && al.length && al.every((p) => p.state === PState.SING)) this.allArrivedT = this.t;
  }

  /** per-frame main-thread ms of the navmesh baker and of the whole pilgrims system */
  readonly navMs: number[] = [];
  readonly sysMs: number[] = [];
  update(_dt: number): void {
    this.navMs.push(this.mgr.nav.lastMainMs);
    this.sysMs.push(this.mgr.perf.update + this.mgr.perf.fixed);
  }

  /** percentiles of the recorded frames, then clear */
  frameStats(): object {
    const q = (a: number[]) => {
      const s = [...a].sort((x, y) => x - y);
      const at = (f: number) => +(s[Math.min(s.length - 1, Math.floor(s.length * f))] ?? 0).toFixed(2);
      return { n: s.length, p50: at(0.5), p95: at(0.95), p99: at(0.99), max: at(1) };
    };
    const r = { nav: q(this.navMs), system: q(this.sysMs) };
    this.navMs.length = this.sysMs.length = 0;
    return r;
  }

  /** micro-benchmarks of the main-thread pieces (median of n runs, ms) */
  bench(n = 40): object {
    const st = this.game.world.store;
    const c = this.mgr.centroid();
    const cx = Math.floor(c.x / 32), cz = Math.floor(c.z / 32), cy = Math.floor(c.y / 32);
    const buf = new Int16Array(37 * 37 * 37);
    const med = (f: () => void) => {
      const t: number[] = [];
      for (let i = 0; i < n; i++) {
        const t0 = performance.now();
        f();
        t.push(performance.now() - t0);
      }
      t.sort((a, b) => a - b);
      return +t[t.length >> 1].toFixed(3);
    };
    const p = this.mgr.alive()[0];
    const out: THREE.Vector3[] = [];
    return {
      assembleChunk: med(() => st.assemble(cx, cy, cz, buf)),
      findPath60m: p ? med(() => this.mgr.nav.path(p.position, this.goal, out)) : -1,
      pilgrimStep: p ? med(() => p.fixedUpdate(1 / 60)) : -1,
      surfaceY: med(() => this.game.world.surfaceY(c.x, c.z, c.y + 0.8)),
    };
  }

  report(): object {
    const al = this.mgr.all();
    return {
      t: +this.t.toFixed(1), goalT: +this.goalT.toFixed(2), firstMoveT: +this.firstMoveT.toFixed(2), firstMoveBakes: this.firstMoveBakes, allArrivedT: +this.allArrivedT.toFixed(1),
      arrived: [...this.arrived], lost: this.lost, stuckEvents: this.stuckEvents,
      pilgrims: al.map((p) => ({ name: p.name, role: p.role, state: PState[p.state], stuck: p.stuck, marker: p.marker, d: +p.flatDistanceToTarget().toFixed(1), y: +p.position.y.toFixed(1), path: p.path.length, reach: p.pathReachable })),
      perf: this.mgr.perf, parts: this.mgr.parts, nav: { bakes: this.mgr.nav.bakeCount, tiles: this.mgr.nav.tiles.size, lastBakeMs: Math.round(this.mgr.nav.lastBakeMs), worstMainMs: +this.mgr.nav.worstMainMs.toFixed(2), phases: this.mgr.nav.phases, stats: this.mgr.nav.stats },
    };
  }
}
