// Loose adapters to the other phase-2 owners (pilgrims, nav, guides: section A of CONTRACT.md).
// They are read through these helpers (not typed imports), so section B builds and runs before A lands
// and keeps compiling after it does. Optional methods (drain, struck, velocity, refusing...) are used
// when present: they are the pilgrim.gd calls the rules make (shade drain, boulder hits, gusts).
import * as THREE from 'three';
import type { Game } from '../core/Game';
import type { EventBus } from '../core/EventBus';

export interface PilgrimLike {
  name: string;
  role: unknown;
  position: THREE.Vector3;
  alive: boolean;
  stray: boolean;
  stuck: boolean;
  identity(): unknown;
  quiet(reason: string): void;
  /** pilgrim.gd marker "!" (their only way leads into the Hush) */
  refusing?: boolean;
  /** CharacterBody velocity (gusts push it) */
  velocity?: THREE.Vector3;
  /** pilgrim.gd drain(delta): a shade touches them */
  drain?(dt: number): void;
  /** pilgrim.gd struck(v): rolling boulder / lightning */
  struck?(v: THREE.Vector3): void;
  /** gathering fire: the newcomer sings at the beacon */
  sing?(): void;
}

export interface PilgrimsLike {
  all(): PilgrimLike[];
  alive(): PilgrimLike[];
  centroid(): THREE.Vector3;
  count(): number;
  spawnGroup(at: THREE.Vector3, n: number): void;
  spawn(at: THREE.Vector3, identity?: unknown): PilgrimLike;
  setGoal(pos: THREE.Vector3): void;
  halted: boolean;
  serialize(): unknown[];
}

/** what the rules would like from the navmesh owner (all optional; fallbacks use the SDF/ground) */
export interface NavLike {
  findPath?(from: THREE.Vector3, to: THREE.Vector3): THREE.Vector3[] | null;
  closestPoint?(p: THREE.Vector3): THREE.Vector3 | null;
  notifyEdit?(center: THREE.Vector3, radius: number): void;
}

export interface GuidesLike {
  retarget?(): void;
  lanterns?: THREE.Vector3[];
}

type Any = Record<string, unknown>;
export const pilgrimsOf = (g: Game): PilgrimsLike | undefined => (g as unknown as Any).pilgrims as PilgrimsLike | undefined;
export const navOf = (g: Game): NavLike | undefined => (g as unknown as Any).nav as NavLike | undefined;
export const guidesOf = (g: Game): GuidesLike | undefined => (g as unknown as Any).guides as GuidesLike | undefined;

/** pilgrim.gd Role { WANDERER, LAMPBEARER, SCOUT, ELDER, CHILD } (number or name) */
export const ROLE = { WANDERER: 0, LAMPBEARER: 1, SCOUT: 2, ELDER: 3, CHILD: 4 } as const;
export function roleIs(p: PilgrimLike, role: keyof typeof ROLE): boolean {
  const r = p.role;
  return r === ROLE[role] || (typeof r === 'string' && r.toUpperCase() === role);
}

/** the walking group: alive pilgrims that are not strays (main.gd `pilgrims` array) */
export function groupOf(g: Game): PilgrimLike[] {
  const ps = pilgrimsOf(g);
  if (!ps) return [];
  return ps.alive().filter((p) => !p.stray);
}

/** main.gd pilgrim_centroid(): the group's centroid, or `fallback` when nobody walks */
export function groupCentroid(g: Game, fallback: THREE.Vector3, out = new THREE.Vector3()): THREE.Vector3 {
  const grp = groupOf(g);
  if (!grp.length) return out.copy(fallback);
  out.set(0, 0, 0);
  for (const p of grp) out.add(p.position);
  return out.divideScalar(grp.length);
}

// Events owned by section A (pilgrim:*) are typed in A's GameEvents lines; listening through these
// untyped helpers keeps this folder compiling whether or not those lines exist yet.
export function onAny(ev: EventBus, type: string, fn: (p: any) => void): () => void {
  return (ev as unknown as { on(t: string, f: (p: any) => void): () => void }).on(type, fn);
}
export function emitAny(ev: EventBus, type: string, payload: unknown): void {
  (ev as unknown as { emit(t: string, p: unknown): void }).emit(type, payload);
}
