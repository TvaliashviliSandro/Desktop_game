// hush.gd: the rising silence. Drives game.hushLevel (the renderer's HushSurface and the mountain
// material read it). Runs on game time, so 2x/3x speed raises it faster and pausing stops it.
import type { Game, System } from '../core/Game';

export class Hush implements System {
  level = -30;
  /** metres per second; grows with every beacon (main.gd), 0 until the journey begins */
  rate = 0;
  recedeTo = -Infinity;
  private surgeT = 0;
  private surgeRate = 0;
  private surgeBack = 0;

  private init = false;

  constructor(private game: Game) {}

  fixedUpdate(dt: number): void {
    if (!this.init) {
      this.init = true;
      this.level = this.game.hushLevel;
    }
    if (this.recedeTo > -Infinity && this.level > this.recedeTo) {
      this.level = Math.max(this.recedeTo, this.level - dt * 1.5);
      if (this.level <= this.recedeTo) this.recedeTo = -Infinity;
    } else this.level += this.rate * dt;
    // a surge: the Hush swells fast for a while, then sinks back partway
    if (this.surgeT > 0) {
      this.surgeT -= dt;
      this.level += this.surgeRate * dt;
      if (this.surgeT <= 0) this.recede(this.surgeBack);
    }
    this.game.hushLevel = this.level;
  }

  /** set the level directly (start of a run, Continue) */
  setLevel(y: number): void {
    this.init = true;
    this.level = y;
    this.recedeTo = -Infinity;
    this.game.hushLevel = y;
  }

  surge(height: number, duration: number): void {
    this.surgeT = duration;
    this.surgeRate = height / duration;
    this.surgeBack = height * 0.6;
  }

  isSurging(): boolean {
    return this.surgeT > 0;
  }

  recede(amount: number): void {
    this.recedeTo = this.level - amount;
  }
}
