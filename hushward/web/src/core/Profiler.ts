// Frame profiler: main-thread JS time per frame (update + render submission) and frame intervals.
// The debug overlay reads `summary()`; tests read `window.__hushPerf` (see main.ts).
export interface FrameSample {
  t: number; // performance.now() at frame start
  dt: number; // ms since previous frame start
  js: number; // ms of main-thread work in our frame callback
  stream: number; // ms of terrain streaming work in that frame
}

export class Profiler {
  private ring: FrameSample[] = [];
  recording: FrameSample[] | null = null;
  readonly cap = 240;

  push(s: FrameSample): void {
    this.ring.push(s);
    if (this.ring.length > this.cap) this.ring.shift();
    this.recording?.push(s);
  }

  start(): void {
    this.recording = [];
  }

  stop(): FrameSample[] {
    const r = this.recording ?? [];
    this.recording = null;
    return r;
  }

  /** fps and ms over the last second */
  summary(): { fps: number; jsAvg: number; jsMax: number; dtMax: number; streamMax: number } {
    const now = performance.now();
    const last = this.ring.filter((s) => now - s.t < 1000);
    if (!last.length) return { fps: 0, jsAvg: 0, jsMax: 0, dtMax: 0, streamMax: 0 };
    let js = 0, jsMax = 0, dtMax = 0, streamMax = 0;
    for (const s of last) {
      js += s.js;
      jsMax = Math.max(jsMax, s.js);
      dtMax = Math.max(dtMax, s.dt);
      streamMax = Math.max(streamMax, s.stream);
    }
    return { fps: last.length, jsAvg: js / last.length, jsMax, dtMax, streamMax };
  }
}
