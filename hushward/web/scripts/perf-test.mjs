// Headless check: loads the built game (served by `npm run preview`) in Chromium via Playwright,
// emulating a phone (Pixel 7, touch) or desktop, waits for the first load, then flies the camera forward
// for N seconds while recording per-frame main-thread time. Writes screenshots and prints a summary.
//
//   node scripts/perf-test.mjs [phone|desktop] [seconds] [outDir] [url]
//
// Uses the globally installed playwright (require('playwright')) and its pre-installed Chromium.
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
const require = createRequire(import.meta.url);
let pw;
try { pw = require('playwright'); } catch { pw = require('/opt/node22/lib/node_modules/playwright'); }

const mode = process.argv[2] ?? 'phone';
const seconds = Number(process.argv[3] ?? 20);
const out = process.argv[4] ?? 'shots';
const base = process.argv[5] ?? 'http://localhost:4173/';
const extra = process.argv[6] ?? ''; // e.g. '&scale=0.3'
mkdirSync(out, { recursive: true });

const browser = await pw.chromium.launch({ args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = mode === 'phone'
  ? await browser.newContext({ ...pw.devices['Pixel 7'], deviceScaleFactor: 1, viewport: { width: 915, height: 412 }, screen: { width: 915, height: 412 }, isMobile: true, hasTouch: true })
  : await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text()); });
const url = base + (base.includes('?') ? '&' : '?') + `quality=${mode === 'phone' ? 'phone' : 'high'}&save=test${Date.now()}${extra}`;
const t0 = Date.now();
await page.goto(url);
await page.waitForFunction(() => window.hush?.ready, null, { timeout: 120000 });
const loadS = (Date.now() - t0) / 1000;
await page.waitForTimeout(1500);
await page.screenshot({ path: `${out}/${mode}_start.png` });

// fly forward while recording
await page.evaluate((FLY) => { window.hush.profiler.start(); window.hush.autopilot = FLY; }, Number(process.env.FLY ?? 8));
await page.waitForTimeout(seconds * 1000);
const frames = await page.evaluate(() => { window.hush.autopilot = 0; return window.hush.profiler.stop(); });
await page.screenshot({ path: `${out}/${mode}_flown.png` });
const stats = await page.evaluate(() => {
  const g = window.hush, st = g.world.streamer, i = g.renderer.renderer.info;
  return { cols: st.nodes.size, meshes: st.visibleMeshes(), draws: i.render.calls, tris: i.render.triangles, jobs: st.pool.jobsDone, workerAvgMs: st.pool.workerMs / Math.max(1, st.pool.jobsDone), queue: st.queueLength, geoCreated: st.geoms.created, geoReused: st.geoms.reused, phaseMax: st.stats.phaseMax };
});

const js = frames.map((f) => f.js).sort((a, b) => b - a);
const dt = frames.map((f) => f.dt).sort((a, b) => b - a);
const stream = frames.map((f) => f.stream).sort((a, b) => b - a);
const avg = (a) => a.reduce((s, v) => s + v, 0) / Math.max(1, a.length);
const pct = (a, p) => a[Math.floor(a.length * (1 - p))] ?? 0;
console.log(JSON.stringify({
  mode, loadS, frames: frames.length,
  js: { avg: +avg(js).toFixed(2), p95: +pct(js, 0.95).toFixed(2), worst: js.slice(0, 5).map((v) => +v.toFixed(1)), over50: js.filter((v) => v > 50).length, over16: js.filter((v) => v > 16.7).length },
  stream: { avg: +avg(stream).toFixed(2), worst: stream.slice(0, 5).map((v) => +v.toFixed(1)) },
  frameInterval: { avg: +avg(dt).toFixed(1), worst: dt.slice(0, 5).map((v) => +v.toFixed(1)) },
  stats, errors: errors.slice(0, 10),
}, null, 1));
await browser.close();
