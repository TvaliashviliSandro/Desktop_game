// Headless check of the pilgrims + navmesh port (src/pilgrims, src/nav) with the ?testpilgrims harness:
// the group spawns at game.spawn and walks to a goal ~60 m uphill. Records per-frame main-thread time,
// the navmesh baker's own main-thread time, when they start walking and arrive, and takes screenshots.
//
//   npm run build && npm run preview &   then   node scripts/pilgrims-test.mjs [phone|desktop] [seconds] [outDir]
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
const require = createRequire(import.meta.url);
let pw;
try { pw = require('playwright'); } catch { pw = require('/opt/node22/lib/node_modules/playwright'); }

const mode = process.argv[2] ?? 'phone';
const seconds = Number(process.argv[3] ?? 40);
const out = process.argv[4] ?? 'shots';
const base = process.argv[5] ?? 'http://localhost:4173/';
const extra = process.argv[6] ?? '';
mkdirSync(out, { recursive: true });

const browser = await pw.chromium.launch({ args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = mode === 'phone'
  ? await browser.newContext({ ...pw.devices['Pixel 7'], deviceScaleFactor: 1, viewport: { width: 915, height: 412 }, screen: { width: 915, height: 412 }, isMobile: true, hasTouch: true })
  : await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
const errors = [];
const logs = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => {
  const t = m.text();
  if (m.type() === 'error' || m.type() === 'warning') errors.push(t);
  if (/^(TEST|LOST|BARK|GHOST|RESCUED)/.test(t)) logs.push(t);
});
const url = base + (base.includes('?') ? '&' : '?') + `testpilgrims&quality=${mode === 'phone' ? 'phone' : 'high'}&save=test${Date.now()}${extra}`;
await page.goto(url);
await page.waitForFunction(() => window.hush?.ready, null, { timeout: 120000 });
await page.evaluate(() => { window.hush.profiler.start(); window.hush.pilgrims.resetPerf(); });
const samples = [];
const t0 = Date.now();
let shot = 0;
while (Date.now() - t0 < seconds * 1000) {
  await page.waitForTimeout(2000);
  const r = await page.evaluate(() => window.hush.pilgrims.harness.report());
  samples.push(r);
  if ([2, 6, 12].includes(++shot)) await page.screenshot({ path: `${out}/pilgrims_${mode}_${shot}.png` });
}
const frames = await page.evaluate(() => window.hush.profiler.stop());
const fstats = await page.evaluate(() => window.hush.pilgrims.harness.frameStats());
const bench = await page.evaluate(() => window.hush.pilgrims.harness.bench());
await page.screenshot({ path: `${out}/pilgrims_${mode}_end.png` });
const last = samples[samples.length - 1];
const js = frames.map((f) => f.js).sort((a, b) => b - a);
const avg = (a) => a.reduce((s, v) => s + v, 0) / Math.max(1, a.length);
console.log(JSON.stringify({
  mode, frames: frames.length,
  js: { avg: +avg(js).toFixed(2), worst: js.slice(0, 6).map((v) => +v.toFixed(1)), over16: js.filter((v) => v > 16.7).length, over33: js.filter((v) => v > 33).length },
  frameStats: fstats, bench,
  harness: { ...last, pilgrims: last.pilgrims.map((p) => `${p.name}:${p.state}${p.stuck ? p.marker : ''} d=${p.d} y=${p.y} path=${p.path}${p.reach ? 'R' : ''}`) },
  progress: samples.map((s) => s.pilgrims.reduce((a, p) => a + p.d, 0) / Math.max(1, s.pilgrims.length)).map((v) => +v.toFixed(1)), logs: logs.slice(0, 30), errors: errors.slice(0, 10),
}, null, 1));
await browser.close();
