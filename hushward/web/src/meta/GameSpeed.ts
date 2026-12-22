// Game speed 1× / 2× / 3× (extras/game_speed.gd, T1-03): game.timeScale scales the fixed-step
// simulation only; the camera, the UI and the music run on real time. Forced back to 1× before the
// journey starts, while the pause menu is open and on game over. Tab cycles, "-" / "=" step.
import type { Game } from '../core/Game';
import { ext } from './contract';

export const SPEEDS = [1, 2, 3];

export class GameSpeed {
  index = 0;
  /** set by the UI while the pause menu is open */
  menuOpen = false;
  /** 1 right after a change, fades out (the pill flashes) */
  flash = 0;

  constructor(private game: Game, private enabled: boolean) {
    const t = Number(new URLSearchParams(location.search).get('speed'));
    if (t > 1) this.index = Math.min(2, Math.round(t) - 1);
    if (enabled) window.addEventListener('keydown', (e) => this.key(e));
  }

  get available(): boolean {
    return this.enabled;
  }

  active(): boolean {
    const st = ext(this.game).state;
    return !!st && st.started && !st.gameOver && !this.menuOpen;
  }

  set(i: number): void {
    this.index = Math.max(0, Math.min(SPEEDS.length - 1, i));
    this.flash = 1;
  }

  private key(e: KeyboardEvent): void {
    if (e.repeat || !this.active() || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code === 'Tab') this.set((this.index + 1) % SPEEDS.length);
    else if (e.code === 'Minus' || e.code === 'NumpadSubtract') this.set(this.index - 1);
    else if (e.code === 'Equal' || e.code === 'NumpadAdd') this.set(this.index + 1);
    else return;
    e.preventDefault();
  }

  /** per frame, real seconds */
  update(dt: number): void {
    this.flash = Math.max(0, this.flash - dt * 1.5);
    const want = this.enabled && this.active() ? SPEEDS[this.index] : 1;
    if (this.game.timeScale !== want) this.game.timeScale = want;
  }

  get speed(): number {
    return SPEEDS[this.index];
  }
}
