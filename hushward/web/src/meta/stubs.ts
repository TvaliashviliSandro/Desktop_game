// Guarded stand-ins for what the other ports provide (CONTRACT.md A/B), so the interface works on its
// own: `game.state` is stubbed only when no rules system attached one. With ?uidemo a small mock run
// (pilgrims, a beacon, guide lanterns, events) drives every HUD element for screenshots.
import * as THREE from 'three';
import type { Game } from '../core/Game';
import { emitExt, ext, type BeaconLike, type PilgrimLike, type PilgrimsLike, type StateLike } from './contract';

class StubState implements StateLike {
  readonly isStub = true;
  started = false;
  halted = false;
  gameOver = false;
  victory = false;
  region = 0;
  difficulty = 1;
  beaconsLit = 0;
  maxClimb = 0;
  lost = 0;

  constructor(private game: Game) {}

  begin(): void {
    if (this.started) return;
    this.started = true;
    this.game.events.emit('hud:message', { text: 'They climb. You are the mountain: shape a way for them.', seconds: 5 });
  }

  toggleHalt(): void {
    if (!this.started || this.gameOver) return;
    this.halted = !this.halted;
    const pl = ext(this.game).pilgrims;
    if (pl) pl.halted = this.halted;
    this.game.events.emit('hud:message', this.halted
      ? { text: 'The pilgrims wait. Shape their road, then press Space to send them.', seconds: 4 }
      : { text: 'They walk on.', seconds: 2 });
    if (this.halted)
      emitExt(this.game, 'tip', { key: 'halt', text: 'While they wait you can Carve, Raise, Bridge, Tunnel and place guide lanterns. The glowing dots show the route they’ll take. The Hush keeps rising, so don’t wait too long.' });
  }

  continueEndless(): void {
    if (!this.victory || !this.gameOver) return;
    this.gameOver = false;
    this.game.economy.gameOver = false;
    this.game.events.emit('hud:message', { text: 'The pilgrimage goes on, into the unmapped peaks.', seconds: 5 });
  }

  restart(): void {
    location.reload();
  }

  serializeRun(): unknown {
    return { beaconsLit: this.beaconsLit, maxClimb: this.maxClimb, lost: this.lost };
  }

  restoreRun(d: unknown): void {
    const r = d as { beaconsLit?: number; maxClimb?: number; lost?: number };
    this.beaconsLit = r.beaconsLit ?? 0;
    this.maxClimb = r.maxClimb ?? 0;
    this.lost = r.lost ?? 0;
  }
}

/** Install stand-ins for anything missing. Returns the names stubbed (for the console / report). */
export function ensureStubs(game: Game): string[] {
  const g = ext(game);
  const out: string[] = [];
  if (!g.state) {
    g.state = new StubState(game);
    out.push('state');
  }
  if (new URLSearchParams(location.search).has('uidemo')) out.push(...installDemo(game));
  if (out.length) console.info('[ui] stubs:', out.join(', '));
  return out;
}

// ------------------------------------------------------------------ ?uidemo mock run

class MockPilgrim implements PilgrimLike {
  alive = true;
  stray = false;
  stuck = false;
  mark = '?';
  constructor(public name: string, public role: string, public position: THREE.Vector3) {}
}

function installDemo(game: Game): string[] {
  const g = ext(game);
  const out: string[] = [];
  const w = game.world;
  const sp = game.spawn;
  const ground = (x: number, z: number): THREE.Vector3 => new THREE.Vector3(x, w.surfaceY(x, z, sp.y + 60), z);
  if (!g.pilgrims) {
    const names: [string, string][] = [['Nadi', 'Child'], ['Ilse', 'Lampbearer'], ['Oren', 'Scout'], ['Varo', 'Elder'], ['Tamsin', 'Lampbearer'], ['Lio', 'Scout']];
    const list = names.map(([n, r], i) => {
      const a = (Math.PI * 2 * i) / names.length;
      return new MockPilgrim(n, r, ground(sp.x + Math.cos(a) * 2.2, sp.z + Math.sin(a) * 2.2));
    });
    list[0].stuck = true;
    list[2].stuck = true;
    list[2].mark = '!';
    // one far off to the east: an edge marker
    list[5].position.copy(ground(sp.x + 70, sp.z + 10));
    list[5].stuck = true;
    const c = new THREE.Vector3();
    const pl: PilgrimsLike = {
      all: () => list,
      alive: () => list.filter((p) => p.alive),
      count: () => list.filter((p) => p.alive).length,
      centroid: () => {
        c.set(0, 0, 0);
        const a = list.slice(0, 5);
        for (const p of a) c.add(p.position);
        return c.multiplyScalar(1 / a.length);
      },
      serialize: () => list.map((p) => ({ name: p.name, role: p.role })),
      halted: false,
    };
    g.pilgrims = pl;
    if (!game.rig.groupCentroid) game.rig.groupCentroid = () => pl.centroid();
    // little lantern-bearers so the screenshots show where they are
    const mat = new THREE.MeshBasicMaterial({ color: 0xffc070 });
    const geo = new THREE.ConeGeometry(0.35, 1.4, 6);
    for (const p of list) {
      const m = new THREE.Mesh(geo, mat);
      m.position.copy(p.position).setY(p.position.y + 0.7);
      game.renderer.scene.add(m);
    }
    const light = new THREE.PointLight(0xffb060, 30, 18, 1.5);
    light.position.copy(sp).setY(sp.y + 3);
    game.renderer.scene.add(light);
    out.push('pilgrims(demo)');
  }
  if (!g.beacons) {
    const b: BeaconLike = { index: 1, kind: 0, position: ground(sp.x + 10, sp.z - 58), lit: false };
    g.beacons = { current: b, list: [b] };
    const cairn = new THREE.Mesh(new THREE.ConeGeometry(1.4, 3.2, 7), new THREE.MeshBasicMaterial({ color: 0x9aa4bf }));
    cairn.position.copy(b.position).setY(b.position.y + 1.6);
    game.renderer.scene.add(cairn);
    out.push('beacons(demo)');
  }
  if (!g.guides) {
    g.guides = { lanterns: [ground(sp.x + 4, sp.z - 18), ground(sp.x + 7, sp.z - 36)] };
    out.push('guides(demo)');
  }
  game.hushLevel = sp.y - 11;
  const st = g.state!;
  const begin = st.begin.bind(st);
  st.begin = () => {
    begin();
    if (st instanceof StubState) {
      if (!new URLSearchParams(location.search).has('tutorial')) st.beaconsLit = Math.max(st.beaconsLit, 1);
      st.lost = Math.max(st.lost, 2);
      st.maxClimb = Math.max(st.maxClimb, 19);
    }
    setTimeout(() => emitExt(game, 'tip', { key: 'stuck', text: 'A pilgrim can’t find a way.  Press 5 (Tunnel) and drag through the rock toward the beacon, or 3 (Bridge) and drag across a gap.' }), 1500);
    setTimeout(() => game.events.emit('hud:message', { text: 'Nadi can’t find a way.', seconds: 3 }), 6000);
  };
  return out;
}
