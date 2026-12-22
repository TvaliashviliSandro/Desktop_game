// Screenshots of section B's visuals: lit beacon (+ Deep Bell beam), shade, cracked ledge, shrine,
// rolling boulders, lightning. node scripts/systems-gallery.mjs [phone|desktop] [outDir] [baseUrl]
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
const require = createRequire(import.meta.url);
let pw;
try { pw = require('playwright'); } catch { pw = require('/opt/node22/lib/node_modules/playwright'); }
const mode = process.argv[2] ?? 'desktop';
const out = process.argv[3] ?? 'shots';
const base = process.argv[4] ?? 'http://localhost:4180/';
mkdirSync(out, { recursive: true });
const browser = await pw.chromium.launch({ args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = mode === 'phone'
  ? await browser.newContext({ ...pw.devices['Pixel 7'], deviceScaleFactor: 1, viewport: { width: 915, height: 412 }, isMobile: true, hasTouch: true })
  : await browser.newContext({ viewport: { width: 1280, height: 720 } });
const page = await ctx.newPage();
page.on('pageerror', (e) => console.log('pageerror', String(e)));
await page.addInitScript(() => {
  window.waitGame = (sec) => new Promise((res) => { const t0 = window.hush.time; const id = setInterval(() => { if (window.hush.time - t0 >= sec) { clearInterval(id); res(); } }, 50); });
});
await page.goto(`${base}?quality=${mode === 'phone' ? 'phone' : 'high'}&save=gal${Date.now()}`);
await page.waitForFunction(() => window.hush?.state?.ready, null, { timeout: 180000 });
const shot = async (n, js, settle = 2500) => {
  await page.evaluate(js);
  await page.waitForTimeout(settle);
  await page.screenshot({ path: `${out}/sys_${mode}_gal_${n}.png` });
  console.log('shot', n);
};
const look = (x, y, z, dist, pitch, yaw) => `(() => { const g = window.hush; g.rig.stopFollowing(); g.rig.focus.set(${x}, ${y}, ${z}); g.rig.distance = ${dist}; g.rig.pitch = ${pitch}; ${yaw !== undefined ? `g.rig.yaw = ${yaw};` : ''} })()`;
await page.evaluate(() => { document.querySelector('.debug')?.remove(); window.hush.state.begin(); window.hush.pilgrims.halted = true; });
// lit beacon at night
await shot('beacon', `(async () => { const g = window.hush; const b = g.beacons.current; b.light(); await window.waitGame(2.5);
  ${look('b.position.x', 'b.position.y + 2', 'b.position.z', 16, -0.45)} })()`, 3500);
// deep bell (unlit beam) and a gathering fire next to the camp
await shot('kinds', `(() => { const g = window.hush; const B = g.beacons.list[0].constructor; const s = g.spawn;
  for (const [i, k, dx] of [[2, 1, -6], [5, 2, 6]]) { const p = s.clone().add({ x: dx, y: 0, z: -10 }); p.y = g.world.surfaceY(p.x, p.z); const b = new B(i, k, p, g.fx, g.quality.level === 'phone'); b.build(); g.renderer.scene.add(b.object); if (k === 2) { b.light(); g.state.list.push(b); } }
  ${look('s.x', 's.y + 3', 's.z - 10', 26, -0.25)} })()`, 4000);
// a shade next to the pilgrims
await shot('shade', `(() => { const g = window.hush; const p = g.spawn.clone().add({ x: 4, y: 0, z: 3 }); p.y = g.world.surfaceY(p.x, p.z); g.shades.spawn(p);
  ${look('p.x', 'p.y + 1', 'p.z', 7, -0.2)} })()`, 3000);
// a cracked ledge
await shot('ledge', `(() => { const g = window.hush; const p = g.spawn.clone().add({ x: -8, y: 0, z: 2 }); g.dangers.makeLedge(p);
  ${look('p.x', 'p.y', 'p.z', 10, -0.7)} })()`, 3000);
// an Echo shrine
await shot('shrine', `(() => { const g = window.hush; g.shrines.forceNear = true; g.shrines['placeFor'](g.beacons.current.position); const s = g.shrines.list[g.shrines.list.length - 1].obj.position;
  ${look('s.x', 's.y + 1', 's.z', 8, -0.25)} })()`, 3500);
// boulders: an avalanche above the camp
await shot('boulders', `(async () => { const g = window.hush; const c = g.spawn; g.boulders.avalanche(c.clone().add({ x: 0, y: 0, z: -18 }), 5); await window.waitGame(2);
  ${look('c.x', 'c.y + 2', 'c.z - 10', 22, -0.35)} })()`, 2000);
// lightning in a blizzard
await shot('lightning', `(async () => { const g = window.hush; const d = g.dangers; d.storm = d.stormTarget = 0.9; const c = g.spawn.clone().add({ x: 6, y: 0, z: -6 }); c.y = g.world.surfaceY(c.x, c.z);
  ${look('c.x', 'c.y + 4', 'c.z', 30, -0.2)}; await new Promise((r) => setTimeout(r, 1500)); d.strike(c); })()`, 120);
await browser.close();
