// Pilgrim: port of pilgrim.gd. An autonomous lantern-bearer; the player never controls them directly.
// Pathfinding on the Detour navmesh (NavBaker), a small utility-driven state machine with fatigue, fear
// and the Hush, and a kinematic body that walks on the live voxel SDF (the CharacterBody3D of Godot:
// gravity, floor snap, step-up to agent_max_climb, failsafes against falling through fresh edits).
import * as THREE from 'three';
import type { GodotRandom } from '../core/GodotRandom';
import type { Pilgrims } from './Pilgrims';

export enum Role { WANDERER, LAMPBEARER, SCOUT, ELDER, CHILD }
export const ROLE_NAMES = ['Wanderer', 'Lampbearer', 'Scout', 'Elder', 'Child'];
export enum PState { WALK, REST, STUCK, FLEE, SING, WAIT, QUIETED }

export const GRAVITY = 18.0;
export const NAMES = ['Ilse', 'Toma', 'Varo', 'Nadi', 'Ossian', 'Mirel', 'Kesh', 'Aune', 'Brann',
  'Liv', 'Corra', 'Edda', 'Fenn', 'Hale', 'Iro', 'Jona', 'Sela', 'Ruun', 'Tavi', 'Wren'];

type RGB = [number, number, number];
/** Robe, hood, trim, height (0..1). Muted, dyed-wool colours that stay distinct by lantern light (sRGB). */
export const LOOKS: [RGB, RGB, RGB, number][] = [
  [[0.42, 0.12, 0.1], [0.3, 0.08, 0.07], [0.75, 0.6, 0.32], 0.7], // madder red
  [[0.5, 0.38, 0.14], [0.38, 0.28, 0.1], [0.3, 0.2, 0.1], 0.35], // ochre
  [[0.16, 0.26, 0.17], [0.11, 0.18, 0.12], [0.62, 0.55, 0.36], 0.9], // moss green
  [[0.16, 0.22, 0.36], [0.1, 0.14, 0.25], [0.7, 0.72, 0.75], 0.5], // slate blue
  [[0.3, 0.15, 0.3], [0.2, 0.1, 0.2], [0.8, 0.65, 0.4], 0.2], // plum
  [[0.62, 0.58, 0.5], [0.48, 0.44, 0.38], [0.32, 0.24, 0.16], 0.6], // undyed wool
  [[0.12, 0.12, 0.13], [0.07, 0.07, 0.08], [0.72, 0.18, 0.12], 1.0], // black, red trim
  [[0.35, 0.3, 0.12], [0.25, 0.22, 0.08], [0.2, 0.35, 0.3], 0.1], // olive
  [[0.18, 0.32, 0.36], [0.12, 0.22, 0.25], [0.85, 0.75, 0.5], 0.8], // teal
  [[0.45, 0.25, 0.15], [0.33, 0.17, 0.1], [0.9, 0.85, 0.7], 0.4], // rust
];

/** What it takes to bring a pilgrim back exactly as they were (rescue, save & continue). */
export interface PilgrimIdentity {
  name: string;
  role: Role;
  look: number;
  /** lantern colour, sRGB 0..1 */
  lantern: RGB;
}

/** Godot Color.from_hsv (sRGB result). */
export function hsv(h: number, s: number, v: number): RGB {
  const i = Math.floor(h * 6), f = h * 6 - i;
  const p = v * (1 - s), q = v * (1 - f * s), t = v * (1 - (1 - f) * s);
  switch (((i % 6) + 6) % 6) {
    case 0: return [v, t, p];
    case 1: return [q, v, p];
    case 2: return [p, v, t];
    case 3: return [p, q, v];
    case 4: return [t, p, v];
    default: return [v, p, q];
  }
}

const hopPath: THREE.Vector3[] = [];
const tmpA = new THREE.Vector3();
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const moveToward = (a: number, b: number, d: number): number => (Math.abs(b - a) <= d ? b : a + Math.sign(b - a) * d);
const lerpAngle = (a: number, b: number, t: number): number => {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
};

let nextId = 1;

export class Pilgrim {
  readonly id = nextId++;
  name = '';
  role = Role.WANDERER;
  look = 0;
  /** lantern colour (sRGB) */
  lantern: RGB = [1.0, 0.68, 0.32];
  state = PState.WAIT;
  speed = 2.6;
  courage = 0.6;
  staminaMax = 100;
  stamina = 100;
  fear = 0;
  /** 0 = fine, 1 = taken by the Hush (pilgrim.gd `quiet`) */
  quietness = 0;
  readonly target = new THREE.Vector3();
  readonly targetOffset = new THREE.Vector3();
  hasTarget = false;
  /** false while walking to one of the player's guide lanterns */
  toBeacon = true;
  stuck = false;
  /** "?" can't find a way, "!" refuses a path into the Hush */
  marker: '?' | '!' = '?';
  /** contract name for the marker (UI reads it): "?" or "!" while stuck */
  get mark(): string {
    return this.marker;
  }
  /** a lone pilgrim waiting on the mountainside (not part of the group until it passes) */
  stray = false;
  /** feet position (simulation) */
  readonly position = new THREE.Vector3();
  /** position at the previous fixed step (render interpolation) */
  readonly prevPosition = new THREE.Vector3();
  /** interpolated position of the last rendered frame (camera follow: no fixed-step judder) */
  readonly renderPos = new THREE.Vector3();
  readonly velocity = new THREE.Vector3();
  /** facing (body_pivot.rotation.y): the model looks down -Z */
  yaw = 0;
  onFloor = true;
  waiting = false;
  refusing = false;
  /** seconds since quieted (fade-out animation) */
  quietT = -1;
  quietReason = '';
  walkPhase = 0;
  flickerT = 0;
  /** smoothed animation values read by the renderer */
  anim = { lean: 0, staffX: 0, nameAlpha: 0, lightEnergy: 1.6, speed: 0 };
  /** world-space lantern glass position (renderer writes it, lights + glow read it) */
  readonly lanternPos = new THREE.Vector3();

  // navigation (NavigationAgent3D)
  readonly path: THREE.Vector3[] = [];
  pathIdx = 0;
  pathReachable = false;
  readonly pathFinal = new THREE.Vector3();
  private repathT = 0;
  private navVersion = -1;
  /** path-following diagnostics (scripts/path-test.mjs): replans, failed/partial paths, seconds the body was
   *  blocked by rock while the path said go, seconds in the air, last path length vs straight distance */
  readonly dbg = { hops: 0, replans: 0, noPath: 0, partial: 0, blockedS: 0, airS: 0, pathLen: 0, straight: 0, wall: 0, head: 0, lastBlock: [0, 0, 0, 0, 0, 0] };

  private noProgressT = 0;
  /** a short scramble back up onto the group's ground (see tryScramble) */
  private hop: { a: THREE.Vector3; b: THREE.Vector3; t: number; dur: number } | null = null;
  private hopCheckT = 1.5;
  private readonly lastProgressPos = new THREE.Vector3();
  private restT = 0;
  private fallStartV = 0;
  private airT = 0;
  private readonly lastSafe = new THREE.Vector3();
  private hasSafe = false;
  private safetyT = Math.random() * 0.5;
  private prevY = 0;
  private climbV = 0;

  constructor(private mgr: Pilgrims) {}

  /** pilgrim.gd setup(): role by index, then the same rng draws as Godot (seed-compatible). */
  setup(rng: GodotRandom, index: number, restore?: PilgrimIdentity): void {
    this.look = index;
    this.role = [Role.LAMPBEARER, Role.SCOUT, Role.ELDER, Role.CHILD, Role.WANDERER, Role.WANDERER][index % 6];
    this.name = NAMES[index % NAMES.length];
    this.speed = rng.randfRange(2.2, 3.0);
    this.courage = rng.randfRange(0.3, 1.0);
    this.staminaMax = rng.randfRange(80.0, 130.0);
    const ox = rng.randfRange(-1.8, 1.8);
    const oz = rng.randfRange(-1.8, 1.8);
    this.targetOffset.set(ox, 0, oz);
    const h = rng.randfRange(0.06, 0.11);
    const s = rng.randfRange(0.55, 0.75);
    this.lantern = hsv(h, s, 1.0);
    if (restore) {
      this.name = restore.name;
      this.role = restore.role;
      this.look = restore.look;
      this.lantern = [...restore.lantern] as RGB;
    }
    // Role effects (HOW_TO_PLAY: scouts faster and braver, elders slower, children easily scared,
    // lampbearers brave). pilgrim.gd applied them before the random draws, which overwrote them; here they
    // are applied after, so they really happen. The draws themselves are unchanged (same rng sequence).
    switch (this.role) {
      case Role.SCOUT:
        this.speed *= 1.25;
        this.courage = Math.max(this.courage, 0.85);
        break;
      case Role.ELDER:
        this.speed *= 0.8;
        this.staminaMax *= 0.8;
        break;
      case Role.CHILD:
        this.courage = Math.min(this.courage, 0.35);
        break;
      case Role.LAMPBEARER:
        this.courage = Math.max(this.courage, 0.7);
        break;
    }
    this.stamina = this.staminaMax;
  }

  identity(): PilgrimIdentity {
    return { name: this.name, role: this.role, look: this.look, lantern: [...this.lantern] as RGB };
  }

  get alive(): boolean {
    return this.state !== PState.QUIETED;
  }

  /** pilgrim.gd is_alive() */
  isAlive(): boolean {
    return this.state !== PState.QUIETED;
  }

  get label(): string {
    return this.name + (this.role === Role.WANDERER ? '' : '  ·  ' + ROLE_NAMES[this.role]);
  }

  place(p: THREE.Vector3): void {
    this.position.copy(p);
    this.prevPosition.copy(p);
    this.renderPos.copy(p);
    this.lastProgressPos.copy(p);
    this.prevY = p.y;
  }

  setTarget(pos: THREE.Vector3, beacon = true): void {
    this.toBeacon = beacon;
    this.target.copy(pos).addScaledVector(this.targetOffset, beacon ? 1 : 0.6);
    this.hasTarget = true;
    if (this.state === PState.WAIT || this.state === PState.SING || this.state === PState.STUCK) this.state = PState.WALK;
    // staggered (≤ 0.3 s of game time): a new beacon retargets the whole group at once, and six path
    // searches in one step were a third of the frame it was placed in
    this.repathT = Math.min(this.repathT, (this.id % 6) * 0.06);
  }

  flatDistanceToTarget(): number {
    return Math.hypot(this.position.x - this.target.x, this.position.z - this.target.z);
  }

  /** lost to the Hush, a shade, a fall or a boulder */
  quiet(reason: string): void {
    if (this.state === PState.QUIETED) return;
    this.state = PState.QUIETED;
    this.quietReason = reason;
    this.quietT = 0;
    this.setStuck(false);
    console.info(`LOST ${this.name} (${reason}) at ${this.position.x.toFixed(1)},${this.position.y.toFixed(1)},${this.position.z.toFixed(1)}`);
    this.mgr.onLost(this, reason);
  }

  /** Gathering Fire newcomers (section B): sing at the beacon */
  sing(): void {
    if (this.state !== PState.QUIETED) this.state = PState.SING;
  }

  /** A shade of the Hush is touching us: our light drains and we panic. */
  drain(dt: number): void {
    if (this.state === PState.QUIETED) return;
    this.quietness += dt / 3.2;
    this.fear = 1.0;
    if (this.quietness >= 1.0) this.quiet('shade');
  }

  /** Hit by a rolling boulder (velocity of the boulder). */
  struck(v: THREE.Vector3): void {
    if (this.state === PState.QUIETED) return;
    if (v.length() > 7.5) {
      this.quiet('boulder');
      return;
    }
    this.velocity.copy(v).multiplyScalar(0.8);
    this.velocity.y += 3.0;
    this.onFloor = false;
    this.stamina = Math.max(0, this.stamina - 40);
    this.fear = 1.0;
  }

  // ------------------------------------------------------------------ simulation

  fixedUpdate(dt: number): void {
    this.prevPosition.copy(this.position);
    if (this.state === PState.QUIETED) {
      this.quietT += dt;
      return;
    }
    const mgr = this.mgr;
    this.safetyCheck(dt);
    this.updateNeeds(dt);
    if (mgr.halted && this.state !== PState.SING) {
      // the player told them to wait: stand still, no stuck timers, but gravity still applies
      this.noProgressT = 0;
      this.setStuck(false);
      this.velocity.x = 0;
      this.velocity.z = 0;
      this.moveBody(dt, 0, 0);
      return;
    }
    if (this.updateHop(dt)) return;
    this.think(dt);
    let dx = 0, dz = 0;
    const hasNav = this.path.length > 0;
    if ((this.state === PState.WALK || this.state === PState.FLEE) && hasNav && !this.refusing && !this.waiting) {
      if (!this.navigationFinished()) {
        const next = this.nextPathPosition();
        let tx = next.x - this.position.x, tz = next.z - this.position.z;
        const l = Math.hypot(tx, tz);
        if (l > 0.05) {
          let mul = 1.0;
          if (this.state === PState.FLEE) mul = 1.35;
          else if (this.stamina < this.staminaMax * 0.25) mul = 0.65;
          mul *= 1.0 + mgr.trails.worn(this.position) * 0.35; // worn paths are easier
          mul *= mgr.dangerSpeedFactor(); // blizzards slow everyone down
          tx /= l;
          tz /= l;
          dx = tx * this.speed * mul;
          dz = tz * this.speed * mul;
        }
      }
      const sep = mgr.separation(this, tmpA);
      dx += sep.x * this.speed;
      dz += sep.z * this.speed;
    } else if (this.state === PState.WALK || this.state === PState.FLEE || this.state === PState.REST || this.state === PState.SING || this.state === PState.WAIT) {
      // waiting, refusing, singing: keep only the gentle crowd push (Godot added it while walking only)
    }
    if (this.waiting || this.refusing) dx = dz = 0;
    this.moveBody(dt, dx, dz);
  }

  /** CharacterBody3D.move_and_slide on the voxel SDF: horizontal move with step-up/slide, gravity, floor snap. */
  private moveBody(dt: number, dx: number, dz: number): void {
    const k = clamp01(dt * 8);
    const v = this.velocity;
    v.x = lerp(v.x, dx, k);
    v.z = lerp(v.z, dz, k);
    const w = this.mgr.world;
    const p = this.position;
    const editable = w.isEditable(p.x, p.z);
    if (!editable) {
      // No voxel data here (the camera is far): ride the navmesh/generated ground, no falls.
      p.x += v.x * dt;
      p.z += v.z * dt;
      let gy = NaN;
      if (this.path.length) {
        const a = this.path[Math.max(0, this.pathIdx - 1)], b = this.path[Math.min(this.path.length - 1, this.pathIdx)];
        const seg = Math.hypot(b.x - a.x, b.z - a.z);
        const t = seg > 0.01 ? clamp01(Math.hypot(p.x - a.x, p.z - a.z) / seg) : 1;
        gy = lerp(a.y, b.y, t) - 0.2;
      }
      if (gy !== gy) gy = w.groundHeight(p.x, p.z);
      p.y = lerp(p.y, gy, clamp01(dt * 6));
      v.y = 0;
      this.onFloor = true;
      this.airT = 0;
      this.fallStartV = 0;
      this.finishMove(dt, dx, dz);
      return;
    }
    if (this.onFloor) {
      this.keepOffWalls();
      const nx = p.x + v.x * dt, nz = p.z + v.z * dt;
      if (v.x * v.x + v.z * v.z > 1e-6) {
        if (!this.tryStep(nx, nz) && !this.tryStep(nx, p.z) && !this.tryStep(p.x, nz)) {
          if (dx * dx + dz * dz > 0.25) {
            this.dbg.blockedS += dt;
            const n = this.path[Math.min(this.pathIdx, this.path.length - 1)];
            if (n) this.dbg.lastBlock = [p.x, p.y, p.z, n.x, n.y, n.z];
          }
          v.x *= 0.2;
          v.z *= 0.2;
        }
      }
      // floor snap (floor_snap_length 0.4)
      const g = this.groundBelow(p.x, p.z, p.y + 0.3, p.y - 0.45);
      if (g === g) {
        p.y = g;
        v.y = -0.5;
        this.airT = 0;
        this.fallStartV = 0;
      } else {
        this.onFloor = false;
        v.y = 0;
      }
    } else {
      // falling
      this.dbg.airS += dt;
      const y0 = p.y;
      v.y -= GRAVITY * dt;
      this.fallStartV = Math.max(this.fallStartV, -v.y);
      this.airT += dt;
      const nx = p.x + v.x * dt, nz = p.z + v.z * dt;
      if (w.sdf(nx, y0 + 0.9, nz) > 0.15) {
        p.x = nx;
        p.z = nz;
      } else {
        v.x = 0;
        v.z = 0;
      }
      const ny = y0 + v.y * dt;
      const g = this.groundBelow(p.x, p.z, Math.max(y0, ny) + 0.3, Math.min(y0, ny) - 0.05);
      if (g === g && v.y <= 0) {
        p.y = g;
        this.onFloor = true;
        // impact speed tells a stumble from a real fall (v^2 = 2gh: 13 m/s ~ 4.7 m drop)
        if (this.fallStartV > 13.0) this.onHardLanding((this.fallStartV * this.fallStartV) / (2 * GRAVITY));
        this.fallStartV = 0;
        this.airT = 0;
        v.y = -0.5;
      } else {
        p.y = ny;
        if (v.y > 0 && w.sdf(p.x, p.y + 1.5, p.z) < 0) v.y = 0; // head against a ceiling
      }
      // Failsafe: nobody falls freely for 2.5 s on this mountain: put them back.
      if (this.airT > 2.5 && this.hasSafe) {
        p.copy(this.lastSafe).y += 0.4;
        v.set(0, 0, 0);
        this.fallStartV = 0;
        this.airT = 0;
      }
    }
    this.finishMove(dt, dx, dz);
  }

  private finishMove(dt: number, dx: number, dz: number): void {
    this.climbV = Math.max(0, (this.position.y - this.prevY) / dt);
    this.prevY = this.position.y;
    const spd = Math.hypot(this.velocity.x, this.velocity.z);
    this.animate(dt, spd, Math.hypot(dx, dz));
  }

  /** Move to (nx, nz) if there is ground within the climb height (agent_max_climb 0.85) and room to stand. */
  private tryStep(nx: number, nz: number): boolean {
    const w = this.mgr.world;
    const p = this.position;
    const top = p.y + 0.9;
    // Solid rock at knee-to-chest height ahead: a wall, or a step higher than agent_max_climb. (Only rock
    // itself: the SDF is the distance to *any* surface, so a margin here stopped pilgrims walking along a
    // cliff face the navmesh hugs.)
    if (w.sdf(nx, top, nz) < 0) {
      this.dbg.wall++;
      return false;
    }
    const g = this.groundBelow(nx, nz, top, p.y - 0.45);
    if (g === g) {
      // headroom: rock in the column above the new footing (a ceiling, an overhang); a wall beside is no ceiling
      if (w.sdf(nx, g + 1.25, nz) < 0 || w.sdf(nx, g + 0.7, nz) < 0) {
        this.dbg.head++;
        return false;
      }
      p.x = nx;
      p.z = nz;
      p.y = g;
      return true;
    }
    // no ground within snap range: walk off the edge and fall
    p.x = nx;
    p.z = nz;
    this.onFloor = false;
    this.velocity.y = 0;
    return true;
  }

  /** The capsule of Godot's CharacterBody3D (radius 0.28) kept pilgrims a hand's width off rock faces: here a
   *  point body would scrape along them (and clip into the rock on screen). Push out along the SDF gradient at
   *  chest height (above any step they can climb, so steps never push back), gently (slower than walking: it
   *  never stops one going where the path leads), and only where there is ground to stand on. */
  private keepOffWalls(): void {
    const w = this.mgr.world;
    const p = this.position;
    const y = p.y + 1.2;
    const s = w.sdf(p.x, y, p.z);
    const R = 0.25;
    if (s >= R || s < -0.3) return;
    const e = 0.12;
    const gx = w.sdf(p.x + e, y, p.z) - w.sdf(p.x - e, y, p.z);
    const gz = w.sdf(p.x, y, p.z + e) - w.sdf(p.x, y, p.z - e);
    const gl = Math.hypot(gx, gz);
    if (gl < 1e-4) return;
    const push = Math.min(0.015, R - s); // ≤ 0.9 m/s
    const nx = p.x + (gx / gl) * push, nz = p.z + (gz / gl) * push;
    if (w.sdf(nx, p.y + 0.9, nz) < 0) return;
    const g = this.groundBelow(nx, nz, p.y + 0.9, p.y - 0.45);
    if (g !== g) return; // never pushed off a ledge
    p.x = nx;
    p.z = nz;
    p.y = g;
  }

  /** Highest rock surface between top and bottom at (x, z) (SDF march + bisection), NaN if none. */
  groundBelow(x: number, z: number, top: number, bottom: number): number {
    const w = this.mgr.world;
    let y = top;
    let v = w.sdf(x, y, z);
    if (v < 0) return NaN;
    for (let i = 0; i < 40 && y > bottom; i++) {
      const ny = Math.max(bottom - 0.01, y - Math.max(0.12, v * 0.9));
      const nv = w.sdf(x, ny, z);
      if (nv < 0) {
        let lo = ny, hi = y;
        for (let k = 0; k < 6; k++) {
          const m = (lo + hi) * 0.5;
          if (w.sdf(x, m, z) < 0) lo = m;
          else hi = m;
        }
        return hi;
      }
      y = ny;
      v = nv;
    }
    return NaN;
  }

  /** Failsafe: if streaming or an edit ever drops a pilgrim inside the mountain, put them back. */
  private safetyCheck(dt: number): void {
    this.safetyT -= dt;
    if (this.safetyT > 0) return;
    this.safetyT = 0.5;
    const w = this.mgr.world;
    const p = this.position;
    if (!w.isEditable(p.x, p.z)) return;
    if (w.sdf(p.x, p.y + 1.0, p.z) < -0.4) {
      // inside rock: back to the last safe spot if it is still open, else up to the open air above
      if (this.hasSafe && w.sdf(this.lastSafe.x, this.lastSafe.y + 1.0, this.lastSafe.z) > 0.1) p.copy(this.lastSafe);
      else if (!this.unbury()) p.y = w.surfaceY(p.x, p.z, p.y + 60) + 0.1;
      this.velocity.set(0, 0, 0);
      this.fallStartV = 0;
      this.onFloor = true;
    } else if (this.onFloor) {
      this.lastSafe.copy(p);
      this.hasSafe = true;
    }
  }

  /** main.gd unbury: ground grew around us (Raise, Bridge, a tunnel's spoil): lift to the first spot above
   *  where both the feet and the chest are in the open. Reads the voxels directly. */
  unbury(): boolean {
    const w = this.mgr.world;
    const p = this.position;
    if (w.sdf(p.x, p.y + 0.35, p.z) >= -0.1 && w.sdf(p.x, p.y + 1.1, p.z) >= -0.1) return false;
    for (let y = p.y + 0.25; y < p.y + 24; y += 0.25) {
      if (w.sdf(p.x, y + 0.35, p.z) > 0.15 && w.sdf(p.x, y + 1.2, p.z) > 0.15) {
        const g = this.groundBelow(p.x, p.z, y + 0.35, y - 1);
        p.y = g === g ? g : y;
        this.velocity.set(0, 0, 0);
        this.fallStartV = 0;
        this.onFloor = g === g;
        return true;
      }
    }
    return false;
  }

  private onHardLanding(h: number): void {
    // A rough fall tires a pilgrim badly; a very long one takes the lantern-light out of them.
    this.stamina = Math.max(0, this.stamina - h * 6.0);
    this.fear = Math.min(1.0, this.fear + 0.3);
    if (h > 16.0) this.quiet('fall');
  }

  private updateNeeds(dt: number): void {
    const mgr = this.mgr;
    // Fatigue: climbing costs more than walking flat.
    const horiz = Math.hypot(this.velocity.x, this.velocity.z);
    if (this.state === PState.WALK || this.state === PState.FLEE) this.stamina -= (horiz * 0.35 + this.climbV * 4.0) * dt;
    else this.stamina = Math.min(this.staminaMax, this.stamina + 9.0 * dt);
    this.stamina = Math.max(0, Math.min(this.staminaMax, this.stamina));

    // Fear: the Hush below, and darkness (no other lantern close by).
    const hushGap = this.position.y - mgr.hushLevel;
    let tf = 0;
    if (hushGap < 8.0) tf += (8.0 - hushGap) / 8.0;
    if (mgr.lanternsNear(this.position, 9.0, this) === 0) tf += 0.35;
    tf *= 1.3 - this.courage;
    // Singing together gives courage.
    tf *= 1.0 - Math.min(0.5, 0.12 * mgr.lanternsNear(this.position, 8.0, this));
    if (this.role === Role.CHILD) tf *= 1.4;
    else if (mgr.roleNear(Role.CHILD, this.position, 8.0, this)) tf *= 0.75; // the child's song calms the others
    this.fear = lerp(this.fear, clamp01(tf), clamp01(dt * 1.5));

    // The Hush quiets those it touches.
    if (hushGap < 0.2) this.quietness += dt / 2.8;
    else this.quietness = Math.max(0, this.quietness - dt / 4.0);
    if (this.quietness >= 1.0) this.quiet('hush');
  }

  // ------------------------------------------------------------------ NavigationAgent3D

  private repath(): void {
    const nav = this.mgr.nav;
    this.navVersion = nav.version;
    const r = nav.path(this.position, this.target, this.path, 1.2);
    this.pathIdx = 0;
    this.pathReachable = r.reachable;
    this.pathFinal.copy(r.final);
    // skip the start point
    if (this.path.length > 1) this.pathIdx = 1;
    const d = this.dbg;
    d.replans++;
    if (!r.ok) d.noPath++;
    else if (!r.reachable) d.partial++;
    let len = 0;
    for (let i = 1; i < this.path.length; i++) len += this.path[i].distanceTo(this.path[i - 1]);
    d.pathLen = len;
    d.straight = this.position.distanceTo(this.target);
  }

  /** path_desired_distance 0.9: the next corner not yet reached. */
  private nextPathPosition(): THREE.Vector3 {
    const p = this.position;
    while (this.pathIdx < this.path.length - 1) {
      const c = this.path[this.pathIdx];
      if (Math.hypot(c.x - p.x, c.z - p.z) < 0.9) this.pathIdx++;
      else break;
    }
    return this.path[Math.min(this.pathIdx, this.path.length - 1)];
  }

  /** target_desired_distance 1.2 to the end of the path */
  navigationFinished(): boolean {
    if (!this.path.length) return true;
    const e = this.path[this.path.length - 1];
    return this.pathIdx >= this.path.length - 1 && Math.hypot(e.x - this.position.x, e.z - this.position.z) < 1.2;
  }

  /**
   * A pilgrim pushed off a small ledge by the crowd (or a gust) lands on ground the navmesh can't climb back
   * from, or the group's route leaves a shelf by a drop the navmesh won't step down, and they stood there with
   * '?' for the rest of the run while one runner lit the beacon. If ground that a pilgrim on their way can walk
   * to is within a scramble (≤ 3.5 m across, ≤ 4 m up or 4.5 m down), they climb or drop
   * onto it. A whole group under a step still needs the player.
   */
  private tryScramble(dt: number): void {
    if (!this.stuck || this.refusing || this.pathReachable || this.state !== PState.WALK) { this.hopCheckT = 1.5; return; }
    this.hopCheckT -= dt;
    if (this.hopCheckT > 0) return;
    this.hopCheckT = 1.5;
    const mgr = this.mgr, nav = mgr.nav, p = this.position;
    // only toward others who are on their way (or there): never a shortcut to a goal nobody can reach, and a
    // group stuck together under a step stays together for the player's stairs
    const others = mgr.alive().filter((q) => q !== this && !q.stray && (q.pathReachable || q.state === PState.SING))
      .sort((a, b) => a.position.distanceToSquared(p) - b.position.distanceToSquared(p)).slice(0, 3);
    for (const q of others) {
      const r = nav.path(q.position, p, hopPath, 1.0);
      if (!r.ok || r.reachable) continue; // same ground: the normal repath will find it
      const f = r.final, up = f.y - p.y;
      if (Math.hypot(f.x - p.x, f.z - p.z) > 3.5 || up > 4.0 || up < -4.5 || f.distanceTo(p) < 0.6) continue;
      if (mgr.world.sdf(f.x, f.y + 1.0, f.z) < 0.3 || f.y < mgr.hushLevel + 2.5) continue;
      this.hop = { a: p.clone(), b: f.clone(), t: 0, dur: 0.8 + Math.abs(up) * 0.12 };
      this.dbg.hops++;
      return;
    }
  }

  /** the scramble itself: 0.8 s up and over, then back on the route */
  private updateHop(dt: number): boolean {
    this.tryScramble(dt);
    const h = this.hop;
    if (!h) return false;
    h.t = Math.min(1, h.t + dt / h.dur);
    // climbing: up the face first, then over the lip; dropping: over the edge first, then down (a straight
    // line would cut through the ledge's corner)
    let sx: number, sy: number;
    if (h.b.y >= h.a.y) {
      const ky = Math.min(1, h.t * 1.5), kx = Math.max(0, (h.t - 0.35) / 0.65);
      sx = kx * kx * (3 - 2 * kx);
      sy = ky * (2 - ky);
    } else {
      const kx = Math.min(1, h.t * 1.6), ky = Math.max(0, (h.t - 0.3) / 0.7);
      sx = kx * (2 - kx);
      sy = ky * ky;
    }
    this.position.set(h.a.x + (h.b.x - h.a.x) * sx, h.a.y + (h.b.y - h.a.y) * sy + Math.sin(h.t * Math.PI) * 0.4, h.a.z + (h.b.z - h.a.z) * sx);
    this.velocity.set(0, 0, 0);
    this.onFloor = true;
    this.animate(dt, 3.0, 3.0);
    if (h.t >= 1) {
      this.hop = null;
      this.position.y += 0.05;
      this.lastProgressPos.copy(this.position);
      this.noProgressT = 0;
      this.repathT = 0;
      this.setStuck(false);
    }
    return true;
  }

  /** Refuse routes that dip into (or just above) the Hush. */
  private pathUnsafe(): boolean {
    const floorY = this.mgr.hushLevel + 2.5;
    if (this.position.y < floorY + 0.5) return false; // already low: keep moving, it is the only way out
    const limit = Math.min(floorY, this.position.y - 2.5); // only a real descent toward the Hush counts
    for (let i = this.pathIdx; i < Math.min(this.path.length, this.pathIdx + 40); i++) {
      if (this.path[i].y - 0.6 < limit) return true;
    }
    return false;
  }

  private think(dt: number): void {
    const mgr = this.mgr;
    this.repathT -= dt;
    switch (this.state) {
      case PState.WALK:
      case PState.FLEE: {
        if (!this.hasTarget) return;
        if (this.state === PState.WALK && this.fear > 0.55) this.state = PState.FLEE;
        else if (this.state === PState.FLEE && this.fear < 0.3) this.state = PState.WALK;
        // Nobody is left behind: the ones far ahead stop and wait (and look back).
        const fd = this.flatDistanceToTarget();
        if (this.state === PState.WALK && !this.waiting && this.fear < 0.5 && mgr.groupBack - fd > 24.0) this.waiting = true;
        else if (this.waiting && (mgr.groupBack - fd < 12.0 || this.fear > 0.5)) this.waiting = false;
        if (this.waiting) {
          this.velocity.x = 0;
          this.velocity.z = 0;
          return;
        }
        if (this.state === PState.WALK && this.stamina < 8.0 && this.fear < 0.3) {
          this.state = PState.REST;
          this.restT = 0;
          return;
        }
        // repath every 1.2 s, and soon after the navmesh changed (staggered per pilgrim)
        if (this.navVersion !== mgr.nav.version && this.repathT > 0.15 + (this.id % 6) * 0.05) this.repathT = 0.15 + (this.id % 6) * 0.05;
        if (this.repathT <= 0) {
          this.repathT = 1.2;
          this.repath();
        }
        // Refuse routes that dip into the Hush: wait on high ground instead.
        const unsafe = this.path.length > 0 && this.pathUnsafe();
        if (unsafe !== this.refusing) {
          this.refusing = unsafe;
          this.marker = unsafe ? '!' : '?';
          this.setStuck(unsafe);
        }
        if (this.refusing) {
          this.velocity.x = 0;
          this.velocity.z = 0;
          return;
        }
        // Arrival
        const fx = this.position.x - this.target.x, fz = this.position.z - this.target.z;
        const flat = Math.hypot(fx, fz);
        if (!this.toBeacon && flat < 2.0) {
          this.velocity.x = 0; // at a guide lantern: wait for the group to move on (Guides retargets)
          this.velocity.z = 0;
          return;
        }
        if (this.toBeacon && flat < 3.2 && Math.abs(this.position.y - this.target.y) < 3.0) {
          this.state = PState.SING;
          this.setStuck(false);
          mgr.onArrived(this);
          return;
        }
        // Progress watchdog: if no real progress for a while, we're stuck.
        if (this.position.distanceTo(this.lastProgressPos) > 1.5) {
          this.lastProgressPos.copy(this.position);
          this.noProgressT = 0;
          this.setStuck(false);
        } else this.noProgressT += dt;
        if (this.navigationFinished() && flat > 4.0) this.noProgressT += dt * 2.0;
        if (this.noProgressT > 7.0) this.setStuck(true);
        // At the end of the best route and the beacon is still out of reach: that's stuck.
        // (Only once every tile of the nav box is baked: a half-baked area is not a dead end.)
        else if (this.path.length && !this.pathReachable && mgr.nav.coverComplete()
          && Math.hypot(this.position.x - this.pathFinal.x, this.position.z - this.pathFinal.z) < 2.5) this.setStuck(true);
        break;
      }
      case PState.REST:
        this.restT += dt;
        if (this.fear > 0.45 || (this.stamina > this.staminaMax * 0.8 && this.restT > 2.0)) this.state = PState.WALK;
        break;
      default:
        break;
    }
  }

  setStuck(v: boolean): void {
    if (v === this.stuck) return;
    this.stuck = v;
    if (v) this.noProgressT = 0; // keep trying, slowly: the player may open a way at any moment
    this.mgr.onStuck(this, v);
  }

  /** procedural animation state (the renderer poses the body from these) */
  private animate(dt: number, spd: number, _desired: number): void {
    const moving = spd > 0.2;
    const a = this.anim;
    a.speed = moving ? spd : 0;
    if (moving) {
      this.walkPhase += dt * spd * 3.2;
      if (this.onFloor) this.mgr.trails.wear(this.position, 0.25 * dt * spd);
      if (spd > 0.1) {
        const yaw = Math.atan2(-this.velocity.x, -this.velocity.z);
        this.yaw = lerpAngle(this.yaw, yaw, clamp01(dt * 8));
      }
    }
    let lean = moving ? -0.12 : 0;
    if (this.state === PState.FLEE) lean = -0.25;
    if (this.state === PState.REST) lean = 0.25; // hunched
    a.lean = lerp(a.lean, lean, clamp01(dt * 5));
    a.staffX = lerp(a.staffX, this.state === PState.SING ? -0.5 : 0, clamp01(dt * 3));
    // Lantern flicker, dimmed by fear and by the Hush
    this.flickerT += dt;
    const flick = 0.9 + 0.1 * Math.sin(this.flickerT * 13.0) * Math.sin(this.flickerT * 7.3 + 1.0);
    a.lightEnergy = (this.role !== Role.LAMPBEARER ? 1.6 : 2.4) * flick * (1 - this.quietness) * (1 - this.fear * 0.3);
    const want = this.mgr.showName(this) ? 0.9 : 0;
    a.nameAlpha = moveToward(a.nameAlpha, want, dt * 4);
  }
}
