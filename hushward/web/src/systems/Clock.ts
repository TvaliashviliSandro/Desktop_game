// Scaled-time timers and tweens (Godot create_timer / create_tween: they follow the game speed and stop
// while paused) plus a frame-spread job queue: heavy one-off work (placing the next beacon, scattering
// boulders, strays, the checkpoint) runs one job per rendered frame, so no single frame hitches.

interface Timer { t: number; fn: () => void }
interface Tween { t: number; dur: number; fn: (k: number) => void; ease: (x: number) => number; done?: () => void }

export const easeLinear = (x: number): number => x;
export const easeOutExpo = (x: number): number => (x >= 1 ? 1 : 1 - Math.pow(2, -10 * x));
export const easeInOut = (x: number): number => x * x * (3 - 2 * x);

export class Clock {
  private timers: Timer[] = [];
  private tweens: Tween[] = [];
  private jobs: (() => void)[] = [];
  /** wall-clock budget for jobs in one frame (ms); at least one job always runs */
  jobBudgetMs = 2;

  /** call `fn` after `seconds` of game time */
  after(seconds: number, fn: () => void): void {
    this.timers.push({ t: seconds, fn });
  }

  /** animate k from 0 to 1 over `seconds` of game time */
  tween(seconds: number, fn: (k: number) => void, ease = easeLinear, done?: () => void): void {
    this.tweens.push({ t: 0, dur: Math.max(1e-4, seconds), fn, ease, done });
  }

  /** run `fn` on a later frame (one or a few per frame, within jobBudgetMs) */
  queue(fn: () => void): void {
    this.jobs.push(fn);
  }

  get pendingJobs(): number {
    return this.jobs.length;
  }

  /** game-time step (fixedUpdate) */
  tick(dt: number): void {
    if (this.timers.length) {
      const due: Timer[] = [];
      this.timers = this.timers.filter((t) => ((t.t -= dt) <= 0 ? (due.push(t), false) : true));
      for (const t of due) t.fn();
    }
    if (this.tweens.length) {
      const fin: Tween[] = [];
      for (const tw of this.tweens) {
        tw.t += dt;
        const k = Math.min(1, tw.t / tw.dur);
        tw.fn(tw.ease(k));
        if (k >= 1) fin.push(tw);
      }
      if (fin.length) {
        this.tweens = this.tweens.filter((t) => !fin.includes(t));
        for (const t of fin) t.done?.();
      }
    }
  }

  /** per rendered frame: drain queued jobs within the budget */
  runJobs(): void {
    const t0 = performance.now();
    while (this.jobs.length) {
      this.jobs.shift()!();
      if (performance.now() - t0 > this.jobBudgetMs) break;
    }
  }

  clear(): void {
    this.timers = [];
    this.tweens = [];
    this.jobs = [];
  }
}
