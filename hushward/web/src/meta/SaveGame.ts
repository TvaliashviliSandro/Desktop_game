// Save & continue (save_game.gd, T1-05). A checkpoint is written each time a beacon is lit (when the
// next one wakes): seed, difficulty, B's serializeRun(), A's pilgrims.serialize() and a summary for
// the title screen. Terrain edits persist on their own (world.persistence, IndexedDB, same save id).
// The save is erased when every lantern goes quiet.
import type { Game } from '../core/Game';
import { ext, emitExt, onExt } from './contract';

const KEY = 'hushward_save';

export interface SaveData {
  v: 1;
  seed: number;
  difficulty: number;
  lit: number;
  climb: number;
  lanterns: number;
  echo: number;
  run: unknown;
  pilgrims: unknown[];
  time: number;
}

export class SaveGame {
  private pendingT = 0;
  private lastLit = -1;

  constructor(private game: Game) {
    // A run that is not a continuation must not show the edits of a dead run: with no checkpoint on
    // disk, clear this save's terrain edits before Game.init loads them (IndexedDB runs requests in
    // order, so this clear lands before the load).
    if (!SaveGame.read() || new URLSearchParams(location.search).has('fresh')) void game.world.persistence.clear();
    onExt(game, 'beacon:next', () => this.checkpointSoon(0.3));
    onExt(game, 'beacon:lit', () => this.checkpointSoon(2.5)); // in case no beacon:next follows
    onExt(game, 'game:over', ({ victory }) => {
      if (!victory) SaveGame.erase(game);
    });
  }

  static read(): SaveData | null {
    try {
      const d = JSON.parse(localStorage.getItem(KEY) || 'null');
      return d && typeof d.seed === 'number' && d.lit > 0 ? (d as SaveData) : null;
    } catch {
      return null;
    }
  }

  static exists(): boolean {
    return SaveGame.read() !== null;
  }

  static summary(d: SaveData): string {
    const n = d.lanterns;
    return `beacon ${d.lit}  ·  ${n} lantern${n === 1 ? '' : 's'}  ·  ${Math.floor(d.climb)} m climbed`;
  }

  static erase(game?: Game): void {
    try {
      localStorage.removeItem(KEY);
    } catch {
      /* ignore */
    }
    if (game) void game.world.persistence.clear();
  }

  private checkpointSoon(sec: number): void {
    this.pendingT = Math.max(this.pendingT, sec);
  }

  /** per frame (real seconds) */
  update(dt: number): void {
    if (this.pendingT <= 0) return;
    this.pendingT -= dt;
    if (this.pendingT <= 0) this.write();
  }

  write(): boolean {
    const g = ext(this.game);
    const st = g.state;
    if (!st || st.gameOver || st.beaconsLit < 1) return false;
    if (st.beaconsLit === this.lastLit) return false;
    const serializeRun = st.serializeRun?.bind(st) ?? g.serializeRun?.bind(g);
    const run = serializeRun ? serializeRun() : null;
    // the rules port can't describe the run yet (the next beacon is still being chosen while they sing):
    // wait for beacon:next; a checkpoint without the run would Continue into a fresh mountain
    if (serializeRun && !run) return false;
    const d: SaveData = {
      v: 1,
      seed: this.game.seed,
      difficulty: st.difficulty,
      lit: st.beaconsLit,
      climb: st.maxClimb,
      lanterns: g.pilgrims?.alive().filter((p) => !p.stray).length ?? 0,
      echo: this.game.economy.echo,
      run,
      pilgrims: g.pilgrims?.serialize?.() ?? [],
      time: Date.now(),
    };
    try {
      localStorage.setItem(KEY, JSON.stringify(d));
    } catch (e) {
      console.warn('checkpoint not saved', e);
      return false;
    }
    this.lastLit = st.beaconsLit;
    void this.game.world.persistence.flush();
    return true;
  }

  /**
   * Continue from the checkpoint. The mountain must be the same seed: if it isn't, reload with it.
   * Returns false when there is nothing to continue.
   */
  continueRun(): boolean {
    const d = SaveGame.read();
    if (!d) return false;
    if (d.seed !== this.game.seed) {
      const u = new URL(location.href);
      u.searchParams.set('seed', String(d.seed));
      u.searchParams.set('continue', '1');
      location.replace(u.toString());
      return true;
    }
    const g = ext(this.game);
    const st = g.state!;
    st.difficulty = d.difficulty;
    const restore = st.restoreRun?.bind(st) ?? g.restoreRun?.bind(g);
    if (restore && d.run) restore(d.run, d.pilgrims);
    // B's restoreRun may spawn the pilgrims itself; if it didn't, bring the saved group back here.
    const pl = g.pilgrims;
    if (pl && pl.count() === 0 && pl.spawn && d.pilgrims.length) {
      const c = this.game.spawn;
      d.pilgrims.forEach((id, i) => {
        const a = (Math.PI * 2 * i) / d.pilgrims.length;
        const p = c.clone().set(c.x + Math.cos(a) * 2.2, c.y, c.z + Math.sin(a) * 2.2);
        p.y = this.game.world.surfaceY(p.x, p.z, p.y + 30) + 0.3;
        pl.spawn!(p, id);
      });
    }
    if (typeof (d as { echo?: number }).echo === 'number') {
      this.game.economy.echo = Math.min(this.game.economy.echoMax, d.echo);
      this.game.economy.add(0);
    }
    this.lastLit = d.lit;
    emitExt(this.game, 'run:continue', { data: d });
    st.begin();
    this.game.events.emit('hud:message', { text: `The pilgrimage goes on from beacon ${d.lit}.`, seconds: 5 });
    return true;
  }
}

// ---------------------------------------------------------------- best run (main.gd _save_best)
const BEST = 'hushward_best';
export interface Best { beacons: number; climb: number; isNew: boolean }

export function saveBest(beacons: number, climb: number): Best {
  let prev = { beacons: 0, climb: 0 };
  try {
    prev = { ...prev, ...JSON.parse(localStorage.getItem(BEST) || '{}') };
  } catch {
    /* ignore */
  }
  const isNew = beacons > prev.beacons || (beacons === prev.beacons && climb > prev.climb);
  if (isNew) {
    try {
      localStorage.setItem(BEST, JSON.stringify({ beacons, climb }));
    } catch {
      /* ignore */
    }
  }
  return { beacons: prev.beacons, climb: prev.climb, isNew };
}
