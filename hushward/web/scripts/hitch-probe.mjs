// Hitch probe: plays the build on an emulated phone with the CPU throttled (CDP), records every frame's
// main-thread time, long tasks, heap and game events, plus a sampling CPU profile, then prints the worst
// frames with the events around them and the functions that ran during them (self time).
//
//   node scripts/hitch-probe.mjs [seconds=90] [throttle=4] [url=http://localhost:4174/] [outDir=shots]
//   env: SEED, SPEED (game speed, default 3), BOT=0 (no journey bot), WALK=1 (walk view on), EXTRA (url params)
// Build unminified for readable names: npx vite build --minify false --outDir /tmp/distprof
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { BOT } from './bot.mjs';
const require = createRequire(import.meta.url);
let pw;
try { pw = require('playwright'); } catch { pw = require('/opt/node22/lib/node_modules/playwright'); }

const seconds = Number(process.argv[2] ?? 90);
const throttle = Number(process.argv[3] ?? 4);
const base = process.argv[4] ?? 'http://localhost:4174/';
const out = process.argv[5] ?? 'shots';
const seed = Number(process.env.SEED ?? 20261220);
const speed = Number(process.env.SPEED ?? 3);
mkdirSync(out, { recursive: true });

const browser = await pw.chromium.launch({ args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-precise-memory-info'] });
const ctx = await browser.newContext({ ...pw.devices['Pixel 7'], deviceScaleFactor: 1, viewport: { width: 915, height: 412 }, screen: { width: 915, height: 412 }, isMobile: true, hasTouch: true });
const page = await ctx.newPage();
await page.addInitScript(() => {
  window.__lt = [];
  window.__ev = [];
  try {
    new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lt.push({ t: e.startTime, d: e.duration }); })
      .observe({ type: 'longtask', buffered: true });
  } catch { /* no longtask */ }
  const iv = setInterval(() => {
    const g = window.hush;
    if (!g?.events) return;
    clearInterval(iv);
    const emit = g.events.emit.bind(g.events);
    g.events.emit = (type, p) => {
      if (!/^(sfx|echo:changed|hud:message|input:tap|terrain:edited|terrain:stroke)$/.test(type)) window.__ev.push({ t: performance.now(), type, i: p?.index });
      return emit(type, p);
    };
  }, 1);
});
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
const infos = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); else if (/BEACON|hitch/i.test(m.text())) infos.push(m.text()); });
const cdp = await ctx.newCDPSession(page);
await cdp.send('Profiler.enable');
await cdp.send('Profiler.setSamplingInterval', { interval: 500 });
const url = `${base}?seed=${seed}&quality=phone&adaptive=0&save=probe${Date.now()}${process.env.EXTRA ?? ''}&fresh`;
await page.goto(url);
await cdp.send('Emulation.setCPUThrottlingRate', { rate: throttle });
await cdp.send('Profiler.start');
// alignment mark: a named busy loop at a known page time, found again in the CPU profile
const tStart = await page.evaluate(() => { const t = performance.now(); window.__probeMark = function __probeMark() { const e = performance.now() + 30; while (performance.now() < e); }; window.__probeMark(); return t; });
await page.waitForFunction(() => window.hush?.ready && window.hush.state?.ready, null, { timeout: 300000 });
await page.evaluate(() => window.hush.profiler.start());
if (process.env.BOT !== '0') await page.evaluate(BOT);
await page.waitForTimeout(1500);
await page.touchscreen.tap(457, 200);
await page.waitForTimeout(400);
await page.evaluate(({ speed, walk }) => {
  const g = window.hush;
  if (!g.state.started) g.state.begin();
  g.timeScale = speed;
  if (walk) { const w = g.walkView ?? g.pilgrims?.walkView; if (w && 'enabled' in w) w.enabled = true; else if (w?.toggle) w.toggle(); }
}, { speed, walk: process.env.WALK === '1' });
const heap = [];
const tEnd = Date.now() + seconds * 1000;
while (Date.now() < tEnd) {
  await page.waitForTimeout(5000);
  heap.push(await page.evaluate(() => ({ t: performance.now(), mb: +(performance.memory?.usedJSHeapSize / 1e6).toFixed(1), lit: window.hush.state.beaconsLit })));
}
const { profile } = await cdp.send('Profiler.stop');
const data = await page.evaluate(() => ({ frames: window.hush.profiler.stop(), lt: window.__lt, ev: window.__ev, lit: window.hush.state.beaconsLit, alive: window.hush.pilgrims.count() }));
await page.screenshot({ path: `${out}/probe_end.jpg`, quality: 60 });
await browser.close();

// --- analysis
const { frames, lt, ev } = data;
// profile timestamps are µs on the same clock origin as performance.now()? No: map by aligning to tStart.
// Profiler timeDeltas are relative to profile.startTime (µs, monotonic). Align with the first sample ≈ tStart.
const nodes = new Map(profile.nodes.map((n) => [n.id, n]));
const parent = new Map();
for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
const sampleT = [];
let acc = 0;
for (const d of profile.timeDeltas) { acc += d; sampleT.push(acc / 1000); }
let off = tStart;
{
  const markIdx = profile.samples.findIndex((id) => nodes.get(id).callFrame.functionName === '__probeMark');
  if (markIdx >= 0) off = tStart - sampleT[markIdx]; else console.warn('probe mark not found: profile times approximate');
}
const label = (n) => `${n.callFrame.functionName || '(anon)'} ${n.callFrame.url.split('/').pop()}:${n.callFrame.lineNumber + 1}`;
function topIn(t0, t1, k = 8) {
  const self = new Map(), incl = new Map();
  let total = 0;
  for (let i = 0; i < profile.samples.length; i++) {
    const t = sampleT[i] + off;
    if (t < t0 || t > t1) continue;
    total++;
    let id = profile.samples[i];
    const n = nodes.get(id);
    if (n.callFrame.functionName === '(idle)' || n.callFrame.functionName === '(program)') continue;
    self.set(label(n), (self.get(label(n)) ?? 0) + 1);
    const seen = new Set();
    while (id !== undefined) {
      const l = label(nodes.get(id));
      if (!seen.has(l)) { incl.set(l, (incl.get(l) ?? 0) + 1); seen.add(l); }
      id = parent.get(id);
    }
  }
  const ms = 0.5 * throttle; // not exact: samples every 0.5 ms wall
  const s = [...self].sort((a, b) => b[1] - a[1]).slice(0, k).map(([l, c]) => `${(c * 0.5).toFixed(1)}ms ${l}`);
  const inc = [...incl].sort((a, b) => b[1] - a[1]).filter(([l]) => !/^\(root\)|frame |^\(anon\) $/.test(l)).slice(0, k + 6).map(([l, c]) => `${(c * 0.5).toFixed(1)}ms ${l}`);
  return { samples: total, self: s, incl: inc, _ms: ms };
}
// on-CPU time per frame from the samples (a frame's wall time also counts the main thread being descheduled:
// in a shared 4-core container most 40-90 ms frames hold only a few ms of samples)
const sampT = sampleT.map((t) => t + off);
const isIdle = profile.samples.map((id) => /^\((idle|program)\)$/.test(nodes.get(id).callFrame.functionName));
for (const f of frames) {
  let lo = 0, hi = sampT.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (sampT[m] < f.t) lo = m + 1; else hi = m; }
  let n = 0;
  for (let i = lo; i < sampT.length && sampT[i] <= f.t + f.js; i++) if (!isIdle[i]) n++;
  f.cpu = n * 0.5;
}
const cpuSorted = [...frames].sort((a, b) => b.cpu - a.cpu);
const js = frames.map((f) => f.js);
const sorted = [...frames].sort((a, b) => b.js - a.js);
const avg = js.reduce((a, b) => a + b, 0) / Math.max(1, js.length);
const near = (t) => ev.filter((e) => Math.abs(e.t - t) < 1500).map((e) => `${e.type}${e.i !== undefined ? ' ' + e.i : ''}@${((e.t - t) / 1000).toFixed(2)}s`);
const worst = sorted.slice(0, 8).map((f) => ({ t: +((f.t - tStart) / 1000).toFixed(2), js: +f.js.toFixed(1), dt: +f.dt.toFixed(1), stream: +f.stream.toFixed(1), events: near(f.t), prof: topIn(f.t - 2, f.t + f.js + 2) }));
const worstCpu = cpuSorted.slice(0, 8).map((f) => ({ t: +((f.t - tStart) / 1000).toFixed(2), cpu: f.cpu, js: +f.js.toFixed(1), events: near(f.t), prof: topIn(f.t - 2, f.t + f.js + 2) }));
const cpu = frames.map((f) => f.cpu);
const bigLt = [...lt].sort((a, b) => b.d - a.d).slice(0, 8).map((l) => ({ t: +((l.t - tStart) / 1000).toFixed(2), d: Math.round(l.d), events: near(l.t), prof: topIn(l.t, l.t + l.d, 6) }));
const overall = topIn(-Infinity, Infinity, 25);
const res = {
  seed, throttle, speed, lit: data.lit, alive: data.alive, frames: frames.length,
  js: { avg: +avg.toFixed(2), over16: js.filter((v) => v > 16.7).length, over33: js.filter((v) => v > 33).length, over50: js.filter((v) => v > 50).length },
  cpu: { avg: +(cpu.reduce((a, b) => a + b, 0) / Math.max(1, cpu.length)).toFixed(2), over8: cpu.filter((v) => v > 8).length, over16: cpu.filter((v) => v > 16).length, over33: cpu.filter((v) => v > 33).length, max: Math.max(0, ...cpu) },
  longTasks: { n: lt.length, over50: lt.filter((l) => l.d > 50).length, over100: lt.filter((l) => l.d > 100).length },
  heap, events: ev.map((e) => `${((e.t - tStart) / 1000).toFixed(1)} ${e.type}${e.i !== undefined ? ' ' + e.i : ''}`),
  overall: { samples: overall.samples, self: overall.self, incl: overall.incl }, worst, worstCpu, bigLt, errors: errors.slice(0, 8), infos,
};
writeFileSync(`${out}/probe_${seed}.json`, JSON.stringify(res, null, 1));
console.log(JSON.stringify({ ...res, worst: res.worst.map((w) => ({ ...w, prof: { self: w.prof.self.slice(0, 6), incl: w.prof.incl.slice(0, 10) } })) }, null, 1));
