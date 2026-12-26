// How the game LOOKS on a phone: a fixed set of views per seed (Pixel 7 landscape, 915 × 412, full render
// scale), for comparing before / after visual changes.
//   PORT=4176 node scripts/look-shots.mjs [outDir=shots/look] [seeds=20261220,42]
// Views: play (default follow), close (wizards up close), far (overview), horizon (low tilt: sky + fog),
// beacon (the next beacon lit, up close), walk (walk view on). Prints the frame time of each view.
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
const require = createRequire(import.meta.url);
let pw;
try { pw = require('playwright'); } catch { pw = require('/opt/node22/lib/node_modules/playwright'); }
const out = process.argv[2] ?? 'shots/look';
const seeds = (process.argv[3] ?? '20261220,42').split(',');
const scale = process.env.SCALE ?? '1';
mkdirSync(out, { recursive: true });
const port = process.env.PORT || 4173;
const browser = await pw.chromium.launch({ args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

for (const seed of seeds) {
  const ctx = await browser.newContext({ ...pw.devices['Pixel 7'], deviceScaleFactor: 1, viewport: { width: 915, height: 412 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.addInitScript(() => localStorage.clear());
  await page.goto(`http://localhost:${port}/?quality=phone&scale=${scale}&autostart&seed=${seed}&save=look${Date.now()}`);
  await page.waitForFunction(() => window.hush && window.hush.state && window.hush.state.started, null, { timeout: 120000 });
  await sleep(6000);
  const view = async (name, setup, wait = 2500) => {
    if (setup) await page.evaluate(setup);
    await sleep(wait);
    const ft = await page.evaluate(() => new Promise((res) => { const t = []; let last = performance.now(); const f = (now) => { t.push(now - last); last = now; if (t.length < 20) requestAnimationFrame(f); else res(t.slice(2).reduce((a, b) => a + b, 0) / 18); }; requestAnimationFrame(f); }));
    await page.screenshot({ path: `${out}/${seed}_${name}.jpg`, quality: 85 });
    console.log(`${seed} ${name}: ${ft.toFixed(0)} ms/frame (SwiftShader)`);
  };
  await view('play');
  await view('close', () => { const r = window.hush.rig; r.distance = 11; r.pitch = -0.45; });
  await view('far', () => { const r = window.hush.rig; r.distance = 95; r.pitch = -0.7; });
  await view('horizon', () => { const r = window.hush.rig; r.distance = 30; r.pitch = -0.12; r.yaw = 0; });
  await view('beacon', () => {
    const g = window.hush, b = g.beacons?.current;
    if (!b) return;
    b.light();
    const r = g.rig; r.stopFollowing(); r.focus.copy(b.position); r.distance = 16; r.pitch = -0.4;
  }, 4000);
  await view('walk', () => {
    const g = window.hush, r = g.rig;
    r.following = true; r.distance = 30; r.pitch = -0.75;
    if (g.walkView && !g.walkView.on) (g.walkView.toggle ? g.walkView.toggle() : (g.walkView.on = true));
  }, 4000);
  if (errors.length) console.log('errors:', errors.slice(0, 3));
  await ctx.close();
}
await browser.close();
