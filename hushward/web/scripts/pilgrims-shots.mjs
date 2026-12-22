// A normal run (no test flags) with the pilgrims: title screen, Begin, then close-ups at full resolution.
//   node scripts/pilgrims-shots.mjs [outDir] [phone|desktop]
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
const require = createRequire(import.meta.url);
let pw;
try { pw = require('playwright'); } catch { pw = require('/opt/node22/lib/node_modules/playwright'); }
const out = process.argv[2] ?? 'shots';
const mode = process.argv[3] ?? 'phone';
mkdirSync(out, { recursive: true });
const browser = await pw.chromium.launch({ args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = mode === 'phone'
  ? await browser.newContext({ ...pw.devices['Pixel 7'], deviceScaleFactor: 1, viewport: { width: 915, height: 412 }, isMobile: true, hasTouch: true })
  : await browser.newContext({ viewport: { width: 1280, height: 720 } });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(`http://localhost:4173/?quality=${mode === 'phone' ? 'phone' : 'high'}&adaptive=0&save=s${Date.now()}`);
await page.waitForFunction(() => window.hush?.ready && window.hush.pilgrims.count() > 0, null, { timeout: 120000 });
await page.waitForTimeout(2000);
await page.screenshot({ path: `${out}/pilgrims_${mode}_title.png` });
await page.evaluate(() => window.hush.state.begin());
const c0 = await page.evaluate(() => window.hush.pilgrims.centroid().toArray());
await page.waitForTimeout(20000);
const c1 = await page.evaluate(() => window.hush.pilgrims.centroid().toArray());
console.log('moved after Begin:', Math.hypot(c1[0] - c0[0], c1[2] - c0[2]).toFixed(1), 'm');
for (const [name, d, pitch, yaw] of [['near', 6, -0.25, 2.6], ['mid', 16, -0.45, 2.2], ['far', 40, -0.6, 2.2]]) {
  await page.evaluate(([d, pitch, yaw]) => { const r = window.hush.rig; r.following = true; r.followTarget = null; r.distance = d; r.pitch = pitch; r.yaw = yaw; }, [d, pitch, yaw]);
  await page.waitForTimeout(3500);
  await page.screenshot({ path: `${out}/pilgrims_${mode}_${name}.png` });
}
console.log(JSON.stringify({ errors: errors.slice(0, 8) }));
await browser.close();
