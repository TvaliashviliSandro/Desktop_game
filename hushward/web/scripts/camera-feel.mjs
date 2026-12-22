// Camera "feel" test (phone emulation, Pixel 7 landscape): long, noisy multi-touch sequences (one-finger pan
// with a fling, staggered two-finger pinch, twist, two-finger tilt, bursty event timing). Records the camera
// every frame and reports jumps: max per-frame move (m), max change of per-frame move (m, spikes), max
// per-frame turn (deg), and velocity reversals (oscillation) while the camera moves.
//   node scripts/camera-feel.mjs [port]
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let pw;
try { pw = require('playwright'); } catch { pw = require('/opt/node22/lib/node_modules/playwright'); }
const port = process.argv[2] || process.env.PORT || 4173;
const browser = await pw.chromium.launch({ args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ ...pw.devices['Pixel 7'], deviceScaleFactor: 1, viewport: { width: 915, height: 412 }, isMobile: true, hasTouch: true });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto(`http://localhost:${port}/?autostart&quality=phone&scale=0.5&save=cf${Date.now()}`);
await page.waitForFunction(() => window.hush?.ready, null, { timeout: 120000 });
await page.evaluate(() => { window.hush.tools.setMoveMode?.(true); });
await page.waitForTimeout(3000);
await page.evaluate(() => {
  const rig = window.hush.rig, cam = rig.camera;
  const f = rig.update.bind(rig);
  window.__cam = [];
  window.__ms = [];
  const inp = window.hush.input, fi = inp.update.bind(inp);
  let ti = 0;
  inp.update = () => { const a = performance.now(); fi(); ti = performance.now() - a; };
  rig.update = (dt) => {
    const a = performance.now();
    f(dt);
    window.__ms.push(performance.now() - a + ti);
    const q = cam.quaternion;
    window.__cam.push([performance.now(), dt, cam.position.x, cam.position.y, cam.position.z, q.x, q.y, q.z, q.w, window.__phase || '']);
  };
});
const cdp = await ctx.newCDPSession(page);
const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map((p) => ({ x: p[0], y: p[1], id: p[2] })) });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const phase = (n) => page.evaluate((n) => { window.__phase = n; }, n);
let seed = 7;
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
const J = 2.5; // finger jitter, px

// 1. one-finger pan, then a fling (fast last moves) and release
await phase('pan');
await touch('touchStart', [[460, 210, 0]]);
for (let i = 1; i <= 50; i++) { await touch('touchMove', [[460 - i * 4 + rnd() * J, 210 + Math.sin(i / 8) * 20 + rnd() * J, 0]]); await sleep(16); }
for (let i = 1; i <= 6; i++) { await touch('touchMove', [[260 - i * 22 + rnd() * J, 210 + rnd() * J, 0]]); await sleep(16); }
await touch('touchEnd', []);
await phase('glide'); await sleep(1500);
// 2. pinch out with staggered fingers
await phase('pinch');
await touch('touchStart', [[420, 200, 0]]); await sleep(40);
await touch('touchStart', [[420, 200, 0], [520, 210, 1]]);
for (let i = 1; i <= 40; i++) { await touch('touchMove', [[420 - i * 3 + rnd() * J, 200 - i + rnd() * J, 0], [520 + i * 3 + rnd() * J, 210 + i + rnd() * J, 1]]); await sleep(16); }
await touch('touchEnd', [[300 + rnd(), 160, 0]]); await sleep(50); // one finger lifts first
for (let i = 1; i <= 5; i++) { await touch('touchMove', [[300 + i * 6, 160, 0]]); await sleep(16); }
await touch('touchEnd', []);
await phase('settle'); await sleep(800);
// 3. twist
await phase('twist');
await touch('touchStart', [[400, 210, 0], [540, 210, 1]]);
for (let i = 1; i <= 40; i++) {
  const a = i * 0.025, cx = 470, cy = 210, r = 70;
  await touch('touchMove', [[cx - Math.cos(a) * r + rnd() * J, cy - Math.sin(a) * r + rnd() * J, 0], [cx + Math.cos(a) * r + rnd() * J, cy + Math.sin(a) * r + rnd() * J, 1]]);
  await sleep(16);
}
await touch('touchEnd', []);
await phase('settle'); await sleep(800);
// 4. two-finger vertical drag (tilt)
await phase('tilt');
await touch('touchStart', [[400, 150, 0], [520, 150, 1]]);
for (let i = 1; i <= 30; i++) { await touch('touchMove', [[400 + rnd() * J, 150 + i * 4 + rnd() * J, 0], [520 + rnd() * J, 150 + i * 4 + rnd() * J, 1]]); await sleep(16); }
await touch('touchEnd', []);
await phase('settle'); await sleep(800);
// 5. bursty one-finger pan (uneven event timing like a busy phone)
await phase('bursty');
await touch('touchStart', [[300, 250, 0]]);
for (let i = 1; i <= 40; i++) { await touch('touchMove', [[300 + i * 6 + rnd() * J, 250 - i * 2 + rnd() * J, 0]]); await sleep(i % 3 === 0 ? 45 : 2); }
await touch('touchEnd', []);
await phase('glide'); await sleep(1500);

const rec = await page.evaluate(() => window.__cam);
const ms = (await page.evaluate(() => window.__ms)).sort((a, b) => a - b);
const camMs = { avg: +(ms.reduce((a, b) => a + b, 0) / ms.length).toFixed(3), p95: +ms[Math.floor(ms.length * 0.95)].toFixed(2), max: +ms[ms.length - 1].toFixed(2) };
if (process.env.DUMP) { for (let i = 1; i < rec.length; i++) { const d = Math.hypot(rec[i][2] - rec[i-1][2], rec[i][3] - rec[i-1][3], rec[i][4] - rec[i-1][4]); if (d > +process.env.DUMP) console.log(i, rec[i][9], rec.slice(Math.max(0,i-3), i+2).map((r) => r.slice(1,5).map((x) => +x.toFixed(2)).join(","))); } }
// metrics
let maxMove = 0, maxSpike = 0, maxTurn = 0, reversals = 0, frames = 0;
const per = {};
for (let i = 2; i < rec.length; i++) {
  const [, , x0, y0, z0] = rec[i - 2], [, , x1, y1, z1, qx1, qy1, qz1, qw1] = rec[i - 1], [, , x2, y2, z2, qx2, qy2, qz2, qw2, ph] = rec[i];
  const v1 = [x1 - x0, y1 - y0, z1 - z0], v2 = [x2 - x1, y2 - y1, z2 - z1];
  const m2 = Math.hypot(...v2), m1 = Math.hypot(...v1);
  const spike = Math.hypot(v2[0] - v1[0], v2[1] - v1[1], v2[2] - v1[2]);
  const dot = Math.abs(qx1 * qx2 + qy1 * qy2 + qz1 * qz2 + qw1 * qw2);
  const turn = (2 * Math.acos(Math.min(1, dot)) * 180) / Math.PI;
  const rev = m1 > 0.02 && m2 > 0.02 && (v1[0] * v2[0] + v1[1] * v2[1] + v1[2] * v2[2]) / (m1 * m2) < -0.3;
  maxMove = Math.max(maxMove, m2); maxSpike = Math.max(maxSpike, spike); maxTurn = Math.max(maxTurn, turn);
  if (rev) reversals++;
  frames++;
  const p = (per[ph] ??= { frames: 0, maxMove: 0, maxSpike: 0, maxTurn: 0, reversals: 0 });
  p.frames++; p.maxMove = Math.max(p.maxMove, m2); p.maxSpike = Math.max(p.maxSpike, spike); p.maxTurn = Math.max(p.maxTurn, turn); if (rev) p.reversals++;
}
const r3 = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'number' ? +v.toFixed(3) : v]));
console.log(JSON.stringify({ frames, maxMove_m: +maxMove.toFixed(3), maxSpike_m: +maxSpike.toFixed(3), maxTurn_deg: +maxTurn.toFixed(2), reversals, cameraInputMs: camMs, perPhase: Object.fromEntries(Object.entries(per).map(([k, v]) => [k, r3(v)])), errors }, null, 1));
await browser.close();
