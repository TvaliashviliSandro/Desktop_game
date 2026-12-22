// Close-ups of the pilgrim wizards in a normal run + the main-thread cost of posing/animating them.
//   node scripts/wizard-shots.mjs [outDir] [phone|desktop] [baseUrl]
// Shots: roles side by side at the camp (close), the group walking (close + normal zoom), singing.
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
const require = createRequire(import.meta.url);
let pw;
try { pw = require('playwright'); } catch { pw = require('/opt/node22/lib/node_modules/playwright'); }
const out = process.argv[2] ?? 'shots';
const mode = process.argv[3] ?? 'phone';
const base = process.argv[4] ?? 'http://localhost:4173/';
mkdirSync(out, { recursive: true });
const browser = await pw.chromium.launch({ args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = mode === 'phone'
  ? await browser.newContext({ ...pw.devices['Pixel 7'], deviceScaleFactor: 1, viewport: { width: 915, height: 412 }, isMobile: true, hasTouch: true })
  : await browser.newContext({ viewport: { width: 1280, height: 720 } });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(`${base}?quality=${mode === 'phone' ? 'phone' : 'high'}&adaptive=0&save=w${Date.now()}`);
await page.waitForFunction(() => window.hush?.ready && window.hush.pilgrims.count() > 0, null, { timeout: 180000 });
const shotRaw = (name) => page.screenshot({ path: `${out}/wiz_${mode}_${name}.jpg`, quality: 88, type: 'jpeg' });
// hide the HUD for the close-ups (the labels stay: they are part of the look)
const hud = (on) => page.evaluate((on) => { for (const el of document.querySelectorAll('#ui > *')) if (!el.classList.contains('pl-labels')) el.style.visibility = on ? '' : 'hidden'; }, on);
const shot = async (name) => { if (name !== 'walk_close' && !name.startsWith('walk')) await hud(false); await shotRaw(name); };
// timing: wrap the renderer's update (pose + mixers + pendulums + glows)
await page.evaluate(() => {
  const r = window.hush.pilgrims.renderer;
  const u = r.update.bind(r);
  window.wizPerf = { tot: 0, n: 0, worst: 0, list: [] };
  r.update = (...a) => { const t = performance.now(); u(...a); const d = performance.now() - t; const w = window.wizPerf; w.tot += d; w.n++; w.worst = Math.max(w.worst, d); w.list.push(d); };
});
const perf = async (label) => {
  const r = await page.evaluate(() => { const w = window.wizPerf; const s = [...w.list].sort((a, b) => a - b); const o = { avg: w.tot / Math.max(1, w.n), p95: s[Math.floor(s.length * 0.95)] ?? 0, worst: w.worst, frames: w.n, pilgrims: window.hush.pilgrims.all().length, drawCalls: window.hush.renderer.renderer.info.render.calls }; w.tot = 0; w.n = 0; w.worst = 0; w.list = []; return o; });
  console.log(label, JSON.stringify(Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === 'number' ? +v.toFixed(3) : v]))));
};
await page.waitForTimeout(3000);
await perf('camp (idle)');

// 1. each role side by side, facing the camera (the group told to wait)
await page.evaluate(() => { const h = window.hush; h.state?.begin?.(); h.pilgrims.halted = true; if (h.state) h.state.halted = true; });
await page.waitForTimeout(1500);
const lineup = () => page.evaluate(() => {
  const h = window.hush, P = h.pilgrims, cam = h.renderer.camera;
  const all = P.all();
  const byRole = [0, 1, 2, 3, 4].map((r) => all.find((p) => p.role === r)).filter(Boolean);
  const c = P.centroid();
  const right = { x: Math.cos(h.rig.yaw), z: -Math.sin(h.rig.yaw) };
  byRole.forEach((p, i) => {
    const o = (i - (byRole.length - 1) / 2) * 1.45;
    const x = c.x + right.x * o, z = c.z + right.z * o;
    const y = h.world.surfaceY(x, z, c.y + 6);
    p.position.set(x, y, z); p.prevPosition.copy(p.position); p.velocity.set(0, 0, 0);
    p.yaw = Math.atan2(-(cam.position.x - x), -(cam.position.z - z));
  });
  // others step aside (behind the line)
  for (const p of all) if (!byRole.includes(p)) { p.position.x -= right.z * 4; p.position.z += right.x * 4; p.prevPosition.copy(p.position); }
});
await page.evaluate(() => { const r = window.hush.rig; r.following = true; r.followTarget = null; r.distance = 7; r.pitch = -0.1; });
await page.waitForTimeout(1500);
await lineup();
await page.waitForTimeout(600);
await lineup();
await page.waitForTimeout(1500);
await hud(false);
await shot('roles');
await page.evaluate(() => { const r = window.hush.rig; r.distance = 5.4; r.pitch = -0.2; });
await page.waitForTimeout(1500);
await shot('roles_close');
// 2. singing (as at a cairn / beacon): the group gathered at the camp, arms raised
await page.evaluate(() => { const r = window.hush.rig; r.distance = 8; r.pitch = -0.22; r.yaw += 0.5; });
await page.waitForTimeout(1500);
await lineup();
await page.evaluate(() => { for (const p of window.hush.pilgrims.all()) p.sing(); });
await page.waitForTimeout(1200);
await lineup();
await page.waitForTimeout(800);
await hud(false);
await shot('sing');
await perf('singing');
await page.evaluate(() => { for (const p of window.hush.pilgrims.all()) p.state = 5; }); // back to waiting
await hud(true);

await page.evaluate(() => { const h = window.hush; h.pilgrims.halted = false; if (h.state) h.state.halted = false; });

// 3. the journey: walk
await page.waitForTimeout(15000);
await perf('walking');
for (const [name, d, pitch, yaw] of [['walk_close', 7, -0.2, 2.6], ['walk_normal', 18, -0.45, 2.2], ['walk_far', 34, -0.55, 2.4]]) {
  await page.evaluate(([d, pitch, yaw]) => { const r = window.hush.rig; r.following = true; r.followTarget = null; r.distance = d; r.pitch = pitch; r.yaw = yaw; }, [d, pitch, yaw]);
  await page.waitForTimeout(3000);
  await shot(name);
}
await perf('walking (shots)');

console.log(JSON.stringify({ errors: errors.slice(0, 8) }));
await browser.close();
