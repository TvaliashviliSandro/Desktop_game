// A small pool of terrain workers with a priority queue (lowest priority value runs first).
import type { Job, JobResult } from './protocol';

interface Pending {
  job: Job;
  priority: () => number;
  transfer: Transferable[];
  cancelled: () => boolean;
}

export class WorkerPool {
  private workers: Worker[] = [];
  private busy: boolean[] = [];
  private queue: Pending[] = [];
  /** results waiting for the main thread to pick them up (within its frame budget) */
  readonly results: JobResult[] = [];
  inFlight = 0;
  jobsDone = 0;
  workerMs = 0;

  constructor(count: number) {
    for (let i = 0; i < count; i++) {
      const w = new Worker(new URL('./terrain.worker.ts', import.meta.url), { type: 'module' });
      w.onmessage = (e: MessageEvent<JobResult>) => {
        this.busy[i] = false;
        this.inFlight--;
        this.jobsDone++;
        this.workerMs += e.data.ms;
        this.results.push(e.data);
        this.pump();
      };
      w.onerror = (e) => console.error('terrain worker error', e.message);
      this.workers.push(w);
      this.busy.push(false);
    }
  }

  get size(): number {
    return this.workers.length;
  }

  get queued(): number {
    return this.queue.length;
  }

  submit(job: Job, priority: () => number, cancelled: () => boolean = () => false, transfer: Transferable[] = []): void {
    this.queue.push({ job, priority, transfer, cancelled });
    this.pump();
  }

  /** Drop queued jobs that are no longer wanted. */
  prune(): void {
    this.queue = this.queue.filter((p) => !p.cancelled());
  }

  pump(): void {
    for (let i = 0; i < this.workers.length; i++) {
      if (this.busy[i]) continue;
      let best = -1, bestP = Infinity;
      for (let q = 0; q < this.queue.length; q++) {
        const p = this.queue[q];
        if (p.cancelled()) {
          this.queue.splice(q--, 1);
          continue;
        }
        const pr = p.priority();
        if (pr < bestP) { bestP = pr; best = q; }
      }
      if (best < 0) return;
      const p = this.queue.splice(best, 1)[0];
      this.busy[i] = true;
      this.inFlight++;
      this.workers[i].postMessage(p.job, p.transfer);
    }
  }

  dispose(): void {
    for (const w of this.workers) w.terminate();
    this.workers = [];
  }
}
