// Scenario checks for the pilgrims port (?testpilgrims): stuck detection, an edit opening the way (navmesh
// re-bake), the walkability view, guide lanterns + route dots, tap-to-follow, Stop/Go, rescue of a quieted
// pilgrim. Prints PASS/FAIL lines and writes screenshots.
//
//   npm run build && npm run preview &   then   node scripts/pilgrims-scenario.mjs [outDir] [phone|desktop]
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
  ? await browser.newContext({ ...pw.devices['Pixel 7'], deviceScaleFactor: 1, viewport: { width: 915, height: 412 }, screen: { width: 915, height: 412 }, isMobile: true, hasTouch: true })
  : await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
const errors = [];
const logs = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => {
  const t = m.text();
  if (m.type() === 'error') errors.push(t);
  if (/^(TEST|LOST|BARK|GHOST|RESCUED)/.test(t)) logs.push(t);
});
await page.goto(base + `?testpilgrims&quality=${mode === 'phone' ? 'phone' : 'high'}&scale=0.35&save=sc${Date.now()}`);
await page.waitForFunction(() => window.hush?.ready && window.hush.pilgrims.count() > 0, null, { timeout: 120000 });
const results = [];
const check = (name, ok, info = '') => {
  results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${info ? ' — ' + info : ''}`);
  console.log(results[results.length - 1]);
};
const H = (fn, arg) => page.evaluate(fn, arg);
const waitFor = async (fn, timeoutS, arg) => {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutS * 1000) {
    if (await H(fn, arg)) return true;
    await page.waitForTimeout(500);
  }
  return false;
};
const closeUp = (d = 14, pitch = -0.5) => H(([d, pitch]) => {
  const g = window.hush;
  g.rig.following = true;
  g.rig.followTarget = null;
  g.rig.distance = d;
  g.rig.pitch = pitch;
}, [d, pitch]);

// 1. they set off as soon as the first tiles are baked
const walked = await waitFor(() => window.hush.pilgrims.harness.firstMoveT >= 0, 20);
const r0 = await H(() => window.hush.pilgrims.harness.report());
check('walk starts', walked, `goal set at ${r0.goalT}s, first move at ${r0.firstMoveT}s sim (${r0.firstMoveBakes} tiles baked by then)`);
await closeUp(12);
await page.waitForTimeout(2500);
await page.screenshot({ path: `${out}/scenario_${mode}_closeup.png` });

// 2. tap a pilgrim → the camera follows them
let tapPos, followed = null;
for (let attempt = 0; attempt < 3 && followed !== tapPos?.name; attempt++) {
  tapPos = await H(() => {
    const g = window.hush, p = g.pilgrims.alive()[2];
    const v = p.renderPos.clone();
    v.y += 0.9;
    v.project(g.renderer.camera);
    return { x: (v.x * 0.5 + 0.5) * innerWidth, y: (-v.y * 0.5 + 0.5) * innerHeight, name: p.name };
  });
  if (mode === 'phone') await page.touchscreen.tap(tapPos.x, tapPos.y);
  else await page.mouse.click(tapPos.x, tapPos.y);
  await page.waitForTimeout(400);
  followed = await H(() => window.hush.pilgrims.followed?.name ?? null);
}
check('tap a pilgrim to follow', followed === tapPos.name, `tapped ${tapPos.name} at ${tapPos.x | 0},${tapPos.y | 0}, following ${followed}`);
await page.waitForTimeout(1200);
await page.screenshot({ path: `${out}/scenario_${mode}_follow.png` });

// 3. Stop / Go
await H(() => { window.hush.pilgrims.halted = true; window.__c = window.hush.pilgrims.centroid().clone(); });
await page.waitForTimeout(2500);
const haltMoved = await H(() => window.hush.pilgrims.centroid().distanceTo(window.__c));
await H(() => { window.hush.pilgrims.halted = false; window.__c = window.hush.pilgrims.centroid().clone(); });
await page.waitForTimeout(2500);
const goMoved = await H(() => window.hush.pilgrims.centroid().distanceTo(window.__c));
check('stop / go', haltMoved < 0.3 && goMoved > 0.3, `moved ${haltMoved.toFixed(2)} m halted, ${goMoved.toFixed(2)} m after go`);

// 4. guide lantern: place one beside the route, the group walks through it, then on
const placed = await H(() => {
  const g = window.hush, pm = g.pilgrims, c = pm.centroid();
  const goal = pm.goal;
  const dx = goal.x - c.x, dz = goal.z - c.z, l = Math.hypot(dx, dz);
  const x = c.x + (dx / l) * 9 + (-dz / l) * 4, z = c.z + (dz / l) * 9 + (dx / l) * 4;
  const y = g.world.surfaceY(x, z);
  g.events.emit('lantern:place', { x, y, z });
  return { n: g.guides.lanterns.length, targets: pm.alive().filter((p) => !p.toBeacon).length };
});
await page.waitForTimeout(1500);
await closeUp(26);
await page.waitForTimeout(1500);
await page.screenshot({ path: `${out}/scenario_${mode}_guide.png` });
const guideReached = await waitFor(() => window.hush.guides.lanterns.length === 0, 40);
check('guide lantern placed + reached', placed.n === 1 && placed.targets > 0 && guideReached, `placed=${placed.n}, retargeted=${placed.targets}, reached=${guideReached}`);

// 5. dig a moat around the goal: after the re-bake the beacon is out of reach → stuck "?"
const moat = await H(() => {
  const g = window.hush, goal = g.pilgrims.goal, ed = g.world.editor;
  let n = 0;
  const t0 = performance.now();
  for (let a = 0; a < Math.PI * 2; a += 0.22) {
    const x = goal.x + Math.cos(a) * 7, z = goal.z + Math.sin(a) * 7;
    const y = g.world.surfaceY(x, z);
    if (ed.sphere({ x, y: y - 0.5, z }, 2.4, 'remove')) n++;
    ed.sphere({ x, y: y - 3.5, z }, 2.4, 'remove');
    ed.sphere({ x, y: y - 6.5, z }, 2.4, 'remove');
  }
  return { n, ms: performance.now() - t0 };
});
const stuck = await waitFor(() => window.hush.pilgrims.alive().filter((p) => p.stuck).length >= 3, 90);
const rs = await H(() => window.hush.pilgrims.harness.report());
check('stuck detection (moat around the goal)', moat.n > 20 && stuck, `${moat.n} cuts in ${moat.ms.toFixed(0)} ms; ` + rs.pilgrims.map((p) => `${p.name}:${p.state}${p.stuck ? p.marker : ''} d=${p.d}`).join(' '));
await closeUp(30, -1.0);
await H(() => window.hush.pilgrims.walkView.setOn(true));
await page.waitForTimeout(3000);
await page.screenshot({ path: `${out}/scenario_${mode}_walkview_moat.png` });

// 6. bridge the moat → re-bake → freed ("There! A way opens.") → they reach the goal and sing
const edit = await H(() => {
  const g = window.hush, pm = g.pilgrims, goal = pm.goal, c = pm.centroid();
  const dx = c.x - goal.x, dz = c.z - goal.z, l = Math.hypot(dx, dz);
  const a = { x: goal.x + (dx / l) * 11.5, z: goal.z + (dz / l) * 11.5, y: 0 };
  const b = { x: goal.x + (dx / l) * 2.5, z: goal.z + (dz / l) * 2.5, y: 0 };
  a.y = g.world.surfaceY(a.x, a.z);
  b.y = g.world.surfaceY(b.x, b.z);
  window.__bakes = g.nav.bakeCount;
  const t0 = performance.now();
  const ok = g.world.editor.bridge(a, b);
  return { ok, ms: performance.now() - t0 };
});
const rebaked = await waitFor(() => window.hush.nav.bakeCount > window.__bakes, 15);
await page.waitForTimeout(3000);
await page.screenshot({ path: `${out}/scenario_${mode}_walkview_bridge.png` });
check('edit re-bakes the navmesh', edit.ok && rebaked, `bridge ok=${edit.ok} (${edit.ms.toFixed(1)} ms main thread for the voxel edit)`);
const freed = await waitFor(() => window.hush.pilgrims.alive().filter((p) => p.stuck).length <= 1, 30); // one may have tumbled into the moat
const arrived = await waitFor(() => window.hush.pilgrims.harness.arrived.size >= 3, 120);
const ra = await H(() => window.hush.pilgrims.harness.report());
check('the way opens: freed and arriving', freed && arrived, `arrived: ${ra.arrived.join(', ')}; ` + ra.pilgrims.map((p) => `${p.name}:${p.state}${p.stuck ? p.marker : ''} d=${p.d}`).join(' '));
await H(() => window.hush.pilgrims.walkView.setOn(false));
await closeUp(9, -0.35);
await page.waitForTimeout(3000);
await page.screenshot({ path: `${out}/scenario_${mode}_singing.png` });

// 7. rescue: quiet a pilgrim, raise the ground under the ghost light → they come back as themselves
const q = await H(() => {
  const g = window.hush, p = g.pilgrims.alive()[1];
  const id = p.identity();
  p.quiet('test');
  return id;
});
await page.waitForTimeout(1500);
const ghost = await H(() => window.hush.pilgrims.rescue.ghosts.length);
await page.screenshot({ path: `${out}/scenario_${mode}_ghost.png` });
await H(() => {
  const g = window.hush, gh = g.pilgrims.rescue.ghosts[0];
  const c = gh.pos.clone();
  c.y -= 0.5;
  for (let i = 0; i < 3; i++) g.world.editor.sphere(c, 2.2, 'add');
});
const back = await waitFor((n) => window.hush.pilgrims.alive().some((p) => p.name === n), 10, q.name);
const backId = await H((n) => window.hush.pilgrims.alive().find((p) => p.name === n)?.identity() ?? null, q.name);
check('rescue', ghost === 1 && back && backId && backId.role === q.role && backId.look === q.look, `ghost=${ghost}, back=${back}, ${JSON.stringify(backId)}`);

// perf over the whole scenario
const fs = await H(() => window.hush.pilgrims.harness.frameStats());
const nav = await H(() => ({ bakes: window.hush.nav.bakeCount, tiles: window.hush.nav.tiles.size, phases: window.hush.nav.phases, stats: window.hush.nav.stats }));
console.log(JSON.stringify({ frameStats: fs, nav, logs: logs.slice(0, 40), errors: errors.slice(0, 10) }, null, 1));
await browser.close();
