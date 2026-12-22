// Navmesh vs ground check around the group (seed 20261220 default): a top-down map (green = navmesh,
// red = gentle ground (< 35°) with no navmesh, dark = steep, blue = Hush) and a screenshot with the walkable view on.
//   node scripts/navmap.mjs [tag] [seed]      (PORT = preview port) → shots/navmap_<tag>_map.png, _view.jpg
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let pw;
try { pw = require('playwright'); } catch { pw = require('/opt/node22/lib/node_modules/playwright'); }
const tag = process.argv[2] ?? 'now';
const seed = process.argv[3] ?? '20261220';
const port = process.env.PORT || 4173;
const browser = await pw.chromium.launch({ args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ ...pw.devices['Pixel 7'], viewport: { width: 915, height: 412 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
const page = await ctx.newPage();
page.on('pageerror', (e) => console.log('pageerror', String(e)));
await page.goto(`http://localhost:${port}/?autostart&quality=phone&scale=0.6&seed=${seed}&save=nm${Date.now()}`);
await page.waitForFunction(() => window.hush?.state?.ready && window.hush.nav?.ready, null, { timeout: 240000 });
await page.evaluate(() => { window.hush.state.toggleHalt(); });
await page.waitForTimeout(6000);
const stats = await page.evaluate(() => {
  const g = window.hush, q = g.nav.query, c = g.pilgrims.centroid().clone(), b = g.beacons.current.position;
  const mid = { x: (c.x + b.x) / 2, z: (c.z + b.z) / 2 };
  const N = 160, S = 0.5;
  const cv = document.createElement('canvas'); cv.width = cv.height = N;
  const cx = cv.getContext('2d'); const img = cx.createImageData(N, N);
  let gentle = 0, gentleMiss = 0, nav = 0, floating = 0;
  const V = c.constructor;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = mid.x + (i - N / 2) * S, z = mid.z + (j - N / 2) * S;
    const y = g.world.surfaceY(x, z, Math.max(c.y, b.y) + 40);
    const n = g.world.normalAt(new V(x, y, z));
    const slope = Math.acos(Math.min(1, Math.abs(n.y))) * 57.3;
    const r = q.findNearestPoly(new V(x, y, z), { halfExtents: { x: 0.26, y: 1.2, z: 0.26 } });
    const on = r.success && r.nearestRef && Math.hypot(r.nearestPoint.x - x, r.nearestPoint.z - z) < 0.3;
    const o = (i + j * N) * 4;
    let col;
    if (y < g.hushLevel) col = [30, 40, 90];
    else if (on) { nav++; col = [60, 200, 90]; const dy = r.nearestPoint.y - y; if (Math.abs(dy) > 0.6) { floating++; col = [230, 230, 60]; } }
    else if (slope < 35) { col = [220, 50, 40]; }
    else col = [40, 40, 40];
    if (slope < 35 && y >= g.hushLevel) { gentle++; if (!on) gentleMiss++; }
    img.data.set([...col, 255], o);
  }
  for (const p of g.pilgrims.alive()) { const i = Math.round((p.position.x - mid.x) / S + N / 2), j = Math.round((p.position.z - mid.z) / S + N / 2); for (let a = -1; a <= 1; a++) for (let d = -1; d <= 1; d++) if (i + a >= 0 && i + a < N && j + d >= 0 && j + d < N) img.data.set([255, 255, 255, 255], ((i + a) + (j + d) * N) * 4); }
  { const i = Math.round((b.x - mid.x) / S + N / 2), j = Math.round((b.z - mid.z) / S + N / 2); for (let a = -2; a <= 2; a++) for (let d = -2; d <= 2; d++) if (i + a >= 0 && i + a < N && j + d >= 0 && j + d < N) img.data.set([255, 150, 40, 255], ((i + a) + (j + d) * N) * 4); }
  cx.putImageData(img, 0, 0);
  const big = document.createElement('canvas'); big.width = big.height = N * 4; const bx = big.getContext('2d'); bx.imageSmoothingEnabled = false; bx.drawImage(cv, 0, 0, N * 4, N * 4);
  return { url: big.toDataURL('image/png'), gentle, gentleMiss, holePct: +(100 * gentleMiss / gentle).toFixed(1), nav, floatingPct: +(100 * floating / Math.max(1, nav)).toFixed(1), tiles: g.nav.tiles.size };
});
const fs = await import('node:fs');
fs.writeFileSync(`shots/navmap_${tag}_map.png`, Buffer.from(stats.url.split(',')[1], 'base64'));
delete stats.url;
console.log(JSON.stringify(stats));
await page.evaluate(() => { const g = window.hush; g.walkView.setOn(true); const c = g.pilgrims.centroid(), b = g.beacons.current.position; g.rig.stopFollowing(); g.rig.focus.set((c.x + b.x) / 2, c.y, (c.z + b.z) / 2); g.rig.distance = 45; g.rig.pitch = -0.6; g.rig.yaw = Math.atan2(c.x - b.x, c.z - b.z); });
await page.waitForTimeout(6000);
await page.screenshot({ path: `shots/navmap_${tag}_view.jpg`, quality: 75, type: 'jpeg' });
await page.evaluate(() => { const g = window.hush; g.rig.following = true; g.rig.distance = 20; g.rig.pitch = -0.45; });
await page.waitForTimeout(4000);
await page.screenshot({ path: `shots/navmap_${tag}_close.jpg`, quality: 75, type: 'jpeg' });
await browser.close();
