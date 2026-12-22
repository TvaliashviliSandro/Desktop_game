// Typed event bus. Gameplay modules talk through it instead of holding references to each other.
// Add new events to GameEvents (the payload type is checked at every emit/on).
import type { EditBox } from '../world/TerrainEditor';
import type { ToolId } from '../game/Tools';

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
