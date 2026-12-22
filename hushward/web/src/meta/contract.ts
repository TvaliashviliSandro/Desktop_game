// What the interface reads from the other ports (CONTRACT.md, sections A and B), typed loosely so the
// UI compiles and runs whether or not those systems exist yet. Nothing here edits core files: the
// other owners attach their objects to `game` (game.pilgrims = this, …) and we read them through ext().
import type * as THREE from 'three';
import type { Game } from '../core/Game';

export interface PilgrimLike {
  name: string;
  role?: string;
  position: THREE.Vector3;
  alive: boolean;
  stray?: boolean;
  stuck: boolean;
  /** "?" lost the way, "!" the only way leads into the Hush (pilgrim.gd marker text); optional */
  mark?: string;
  /** 0..1 how far the lantern has dimmed (pilgrim.gd quiet); optional */
  quietness?: number;
}

export interface PilgrimsLike {
  all(): PilgrimLike[];
  alive(): PilgrimLike[];
  centroid(): THREE.Vector3;
  count(): number;
  spawnGroup?(at: THREE.Vector3, n: number): void;
  spawn?(at: THREE.Vector3, identity?: unknown): PilgrimLike;
  setGoal?(pos: THREE.Vector3): void;
  halted?: boolean;
  serialize?(): unknown[];
}

export interface BeaconLike {
  index: number;
  /** 0 Cairn, 1 Deep Bell, 2 Gathering Fire, 3 The Crown (beacon.gd Kind); strings tolerated */
  kind: number | string;
  position: THREE.Vector3;
  lit: boolean;
}

export interface StateLike {
  started: boolean;
  halted: boolean;
  gameOver: boolean;
  victory: boolean;
  region: number;
  difficulty: number;
  beaconsLit: number;
  maxClimb: number;
  lost: number;
  begin(): void;
  toggleHalt(): void;
  continueEndless(): void;
  restart(): void;
  serializeRun?(): unknown;
  restoreRun?(d: unknown, pilgrims?: unknown[]): void;
}

export interface GuidesLike {
  lanterns: THREE.Vector3[];
}

export interface WalkViewLike {
  on: boolean;
  toggle?(): void;
  setOn?(on: boolean): void;
}

export interface FeaturesLike {
  enabled(id: string): boolean;
}

/** Everything the gameplay ports may hang on `game`. */
export interface GameExt {
  state?: StateLike;
  pilgrims?: PilgrimsLike;
  beacons?: { current: BeaconLike | null; list: BeaconLike[] };
  guides?: GuidesLike;
  walkView?: WalkViewLike;
  features?: FeaturesLike;
  serializeRun?(): unknown;
  restoreRun?(d: unknown, pilgrims?: unknown[]): void;
  /** set by the UI: the audio port (other systems may call game.audio.sfx) */
  audio?: unknown;
  hud?: unknown;
}

export type G = Game & GameExt;
export const ext = (game: Game): G => game as G;

export const KIND_NAMES = ['Cairn', 'Deep Bell', 'Gathering Fire', 'The Crown'];
export const KIND_COLORS = ['#ff9a4d', '#8cbfff', '#ffd159', '#fff2cc'];

export function kindIndex(k: number | string | undefined): number {
  if (typeof k === 'number') return Math.max(0, Math.min(3, k | 0));
  if (!k) return 0;
  const s = String(k).toLowerCase().replace(/[^a-z]/g, '');
  if (s.includes('bell')) return 1;
  if (s.includes('gather') || s.includes('fire')) return 2;
  if (s.includes('crown')) return 3;
  return 0;
}

/** Events from the other ports (CONTRACT.md). Typed here so we never edit EventBus.ts for them. */
export interface ExtEvents {
  'pilgrim:arrived': { p: PilgrimLike };
  'pilgrim:lost': { p: PilgrimLike; reason: string };
  'pilgrim:stuck': { p: PilgrimLike; stuck: boolean };
  'pilgrim:joined': { p: PilgrimLike };
  'beacon:lit': { index: number; kind: number | string };
  'beacon:next': { index: number; kind: number | string; position: THREE.Vector3 };
  'region:changed': { index: number; name: string; line: string };
  'game:over': { victory: boolean };
  tip: { key: string; text: string };
  story: { text: string };
  /** from the UI: the pause menu opened/closed */
  'ui:pause': { on: boolean };
  /** from the UI: a run starts from a checkpoint (the data saved by SaveGame) */
  'run:continue': { data: unknown };
}

interface LooseBus {
  on(type: string, fn: (p: any) => void): () => void;
  emit(type: string, p: unknown): void;
}

export function onExt<K extends keyof ExtEvents>(game: Game, type: K, fn: (p: ExtEvents[K]) => void): () => void {
  return (game.events as unknown as LooseBus).on(type, fn);
}

export function emitExt<K extends keyof ExtEvents>(game: Game, type: K, p: ExtEvents[K]): void {
  (game.events as unknown as LooseBus).emit(type, p);
}
