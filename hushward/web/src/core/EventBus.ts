// Typed event bus. Gameplay modules talk through it instead of holding references to each other.
// Add new events to GameEvents (the payload type is checked at every emit/on).
import type { EditBox } from '../world/TerrainEditor';
import type { ToolId } from '../game/Tools';
import type { Pilgrim } from '../pilgrims/Pilgrim';

export interface GameEvents {
  /** voxels changed (navmesh rebake, boulders, dangers… subscribe here) */
  'terrain:edited': { box: EditBox };
  /** a brush stroke / drag tool finished (undo stack grew) */
  'terrain:stroke': { tool: ToolId; cost: number };
  'tool:changed': { tool: ToolId; radius: number };
  'mode:move': { on: boolean };
  'echo:changed': { echo: number; max: number };
  /** short message for the HUD */
  'hud:message': { text: string; seconds: number };
  /** a sound effect request (audio module) */
  'sfx': { name: string; db: number; pitch: number };
  /** the Lantern tool was used at a point (guides.gd will handle it) */
  'lantern:place': { x: number; y: number; z: number };
  /** a tap that didn't edit (pick a pilgrim, etc.); screen coordinates in CSS px */
  'input:tap': { x: number; y: number };
  'camera:follow': { on: boolean };
  'world:ready': Record<string, never>;
  // ---- section B (src/systems): world & rules
  /** a beacon was lit (kind: 0 cairn, 1 deep bell, 2 gathering fire, 3 crown) */
  'beacon:lit': { index: number; kind: number };
  /** the next beacon woke (also the first one, and after Continue) */
  'beacon:next': { index: number; kind: number; position: { x: number; y: number; z: number } };
  /** region changed; card = show the region card (not for the very first region) */
  'region:changed': { index: number; name: string; line: string; card: boolean };
  'game:over': { victory: boolean };
  /** a one-time tip (each key once per run) */
  'tip': { key: string; text: string };
  /** a STORY line (also sent as hud:message) */
  'story': { text: string };
  /** the run is set up (beacon + pilgrims placed): show the title / Continue */
  'run:ready': { continued: boolean };
  'run:begin': Record<string, never>;
  'run:halt': { halted: boolean };
  'run:endless': Record<string, never>;
  /** a good moment to save (main.gd _write_checkpoint): call game.serializeRun() */
  'run:checkpoint': Record<string, never>;
  'hush:surge': { height: number };
  'lightning': { x: number; y: number; z: number; hit: number };
  /** a boulder came to rest (navmesh obstacle) */
  'boulder:settled': { x: number; y: number; z: number; r: number };
  'shade:spawned': { x: number; y: number; z: number };
  'shrine:woken': { reward: number };
  // A: pilgrims & navigation (src/pilgrims, src/nav)
  'pilgrim:arrived': { p: Pilgrim };
  'pilgrim:lost': { p: Pilgrim; reason: string };
  'pilgrim:stuck': { p: Pilgrim; stuck: boolean };
  'pilgrim:joined': { p: Pilgrim };
  /** a quieted pilgrim came back (extras/rescue.gd); state.lost was already decremented */
  'pilgrim:rescued': { p: Pilgrim };
  'walkview:changed': { on: boolean };
}

type Handler<T> = (payload: T) => void;

export class EventBus {
  private handlers = new Map<keyof GameEvents, Set<Handler<any>>>();

  on<K extends keyof GameEvents>(type: K, fn: Handler<GameEvents[K]>): () => void {
    let s = this.handlers.get(type);
    if (!s) this.handlers.set(type, (s = new Set()));
    s.add(fn);
    return () => s!.delete(fn);
  }

  once<K extends keyof GameEvents>(type: K, fn: Handler<GameEvents[K]>): () => void {
    const off = this.on(type, (p) => {
      off();
      fn(p);
    });
    return off;
  }

  emit<K extends keyof GameEvents>(type: K, payload: GameEvents[K]): void {
    const s = this.handlers.get(type);
    if (s) for (const fn of [...s]) fn(payload);
  }
}
