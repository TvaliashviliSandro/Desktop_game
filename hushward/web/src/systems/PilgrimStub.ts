// STUB (section A owns the real pilgrims: src/pilgrims/). Installed only `if (!game.pilgrims)` so the
// rules in this folder can run and be tested before A lands. Deliberately tiny: walks straight at the
// goal on the live ground, makes the same 7 rng calls as pilgrim.gd setup() (seed order), emits
// pilgrim:arrived / pilgrim:lost, goes quiet under the Hush. No navmesh, no animation, no roles logic.
import * as THREE from 'three';
import type { Game, System } from '../core/Game';
import { emitAny, type PilgrimLike, type PilgrimsLike } from './adapters';

const NAMES = ['Aster', 'Brannoc', 'Ciel', 'Dunya', 'Eben', 'Faye', 'Gorm', 'Hale', 'Isolde', 'Jory'];
const ROLES = [1, 2, 3, 4, 0, 0]; // LAMPBEARER, SCOUT, ELDER, CHILD, WANDERER, WANDERER

class StubPilgrim implements PilgrimLike {
  name: string;
  role: number;
  position = new THREE.Vector3();
  velocity = new THREE.Vector3();
  alive = true;
  stray = false;
  stuck = false;
  speed: number;
  offset: THREE.Vector3;
  arrivedAt: THREE.Vector3 | null = null;
  mesh: THREE.Mesh;
  constructor(private owner: StubPilgrims, index: number, at: THREE.Vector3, id?: { name?: string; role?: number }) {
    const rng = owner.game.rng;
    this.role = ROLES[index % 6];
    this.name = NAMES[index % NAMES.length];
    this.speed = rng.randfRange(2.2, 3.0);
    rng.randfRange(0.3, 1.0); // courage
    rng.randfRange(80, 130); // stamina
    this.offset = new THREE.Vector3(rng.randfRange(-1.8, 1.8), 0, rng.randfRange(-1.8, 1.8));
    rng.randfRange(0.06, 0.11); // lantern hue
    rng.randfRange(0.55, 0.75); // lantern saturation
    if (id?.name) this.name = id.name;
    if (id?.role !== undefined) this.role = id.role;
    this.position.copy(at);
    this.mesh = new THREE.Mesh(owner.geo, owner.mat);
    owner.game.renderer.scene.add(this.mesh);
  }
  identity(): unknown {
    return { name: this.name, role: this.role };
  }
  quiet(reason: string): void {
    if (!this.alive) return;
    this.alive = false;
    this.mesh.visible = false;
    emitAny(this.owner.game.events, 'pilgrim:lost', { p: this, reason });
  }
  struck(v: THREE.Vector3): void {
    if (v.length() > 7.5) this.quiet('boulder');
    else this.velocity.copy(v).multiplyScalar(0.8);
  }
}

export class StubPilgrims implements PilgrimsLike, System {
  readonly isStub = true;
  readonly list: StubPilgrim[] = [];
  halted = false;
  goal: THREE.Vector3 | null = null;
  readonly geo = new THREE.ConeGeometry(0.35, 1.6, 8).translate(0, 0.8, 0);
  readonly mat = new THREE.MeshStandardMaterial({ color: 0xd9b37a, emissive: 0x553311, emissiveIntensity: 0.6 });
  private next = 0;
  constructor(readonly game: Game) {}
  all(): PilgrimLike[] { return this.list; }
  alive(): PilgrimLike[] { return this.list.filter((p) => p.alive); }
  count(): number { return this.alive().length; }
  centroid(): THREE.Vector3 {
    const a = this.alive();
    const c = new THREE.Vector3();
    for (const p of a) c.add(p.position);
    return a.length ? c.divideScalar(a.length) : c;
  }
  spawnGroup(at: THREE.Vector3, n: number): void {
    for (let i = 0; i < n; i++) {
      const a = (Math.PI * 2 * i) / n;
      const p = new THREE.Vector3(at.x + Math.cos(a) * 2.2, 0, at.z + Math.sin(a) * 2.2);
      p.y = this.game.world.surfaceY(p.x, p.z) + 0.3;
      this.spawn(p);
    }
  }
  spawn(at: THREE.Vector3, identity?: unknown): PilgrimLike {
    const p = new StubPilgrim(this, this.next++, at, identity as { name?: string; role?: number });
    this.list.push(p);
    return p;
  }
  setGoal(pos: THREE.Vector3): void {
    this.goal = pos.clone();
  }
  serialize(): unknown[] {
    return this.alive().filter((p) => !p.stray).map((p) => p.identity());
  }
  fixedUpdate(dt: number): void {
    const w = this.game.world;
    const started = (this.game as unknown as { state?: { started: boolean } }).state?.started;
    for (const p of this.list) {
      if (!p.alive) continue;
      if (started && !p.stray && !this.halted && this.goal) {
        const tx = this.goal.x + p.offset.x - p.position.x, tz = this.goal.z + p.offset.z - p.position.z;
        const d = Math.hypot(tx, tz);
        if (d > 2.5) {
          p.position.x += (tx / d) * p.speed * dt;
          p.position.z += (tz / d) * p.speed * dt;
        } else if (!p.arrivedAt || !p.arrivedAt.equals(this.goal)) {
          p.arrivedAt = this.goal.clone();
          emitAny(this.game.events, 'pilgrim:arrived', { p });
        }
      }
      p.position.addScaledVector(p.velocity, dt);
      p.velocity.multiplyScalar(Math.max(0, 1 - dt * 4));
      p.position.y = w.surfaceY(p.position.x, p.position.z, p.position.y + 3);
      if (p.position.y + 1 < this.game.hushLevel) p.quiet('hush');
    }
  }
  update(): void {
    for (const p of this.list) p.mesh.position.copy(p.position);
  }
}
