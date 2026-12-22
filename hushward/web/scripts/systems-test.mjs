// Section B checks (src/systems): beacons, Hush, Echo, regions, dangers, shades, boulders (Jolt), weather,
// save & continue, win / endless / lose, frame times around the heavy moments (start, beacon lit).
//
//   node scripts/systems-test.mjs [phone|desktop] [outDir] [baseUrl]
//
// Needs `npm run build` and a preview server (default http://localhost:4180/).
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
const require = createRequire(import.meta.url);
let pw;
try { pw = require('playwright'); } catch { pw = require('/opt/node22/lib/node_modules/playwright'); }

const mode = process.argv[2] ?? 'phone';
const out = process.argv[3] ?? 'shots';
const base = process.argv[4] ?? 'http://localhost:4180/';
mkdirSync(out, { recursive: true });
const browser = await pw.chromium.launch({ args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = mode === 'phone'
  ? await browser.newContext({ ...pw.devices['Pixel 7'], deviceScaleFactor: 1, viewport: { width: 915, height: 412 }, screen: { width: 915, height: 412 }, isMobile: true, hasTouch: true })
  : await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text()); });
const save = `sys${Date.now()}`;
const q = `quality=${mode === 'phone' ? 'phone' : 'high'}&save=${save}&scale=0.5`;
const results = {};
const ok = (name, cond, info) => { results[name] = { pass: !!cond, ...(info ?? {}) }; console.log(cond ? 'PASS' : 'FAIL', name, info ? JSON.stringify(info) : ''); };
const ev = (fn, arg) => page.evaluate(fn, arg);
const wait = (ms) => page.waitForTimeout(ms);
const shot = (n) => page.screenshot({ path: `${out}/sys_${mode}_${n}.png` });

await page.addInitScript(() => {
  // wait for simulated (game) seconds: headless software GL runs at a few fps and the fixed-step loop
  // caps catch-up steps, so real seconds are not game seconds here
  window.waitGame = (sec) => new Promise((res) => {
    const t0 = window.hush.time;
    const id = setInterval(() => { if (window.hush.time - t0 >= sec) { clearInterval(id); res(); } }, 50);
  });
});
await page.goto(base + '?' + q);
await page.waitForFunction(() => window.hush?.state?.ready, null, { timeout: 180000 });
// frame times from the first frames after the world is ready
await ev(() => { window.hush.profiler.start(); });
await wait(2500);
const startFrames = await ev(() => window.hush.profiler.stop());
const worst = (fr) => fr.map((f) => f.js).sort((a, b) => b - a).slice(0, 5).map((v) => +v.toFixed(1));
ok('start: no main-thread frame over 50 ms', worst(startFrames)[0] < 50, { worstJs: worst(startFrames) });

const info0 = await ev(() => {
  const g = window.hush;
  return {
    beacons: g.beacons.list.map((b) => ({ i: b.index, kind: b.kind, p: b.position.toArray().map((v) => +v.toFixed(1)) })),
    pilgrims: g.pilgrims.count(), stub: !!g.pilgrims.isStub, boulders: g.boulders.list.length, jolt: g.boulders.physicsReady,
    hush: +g.hushLevel.toFixed(2), spawn: g.spawn.toArray().map((v) => +v.toFixed(2)), region: g.state.region, fog: g.renderer.fog.density,
  };
});
console.log('initial', JSON.stringify(info0));
ok('first beacon + 6 pilgrims + boulders', info0.beacons.length === 1 && info0.pilgrims >= 6 && info0.boulders > 0, info0);
// camera on the beacon to see it
await ev(() => { const g = window.hush; const b = g.beacons.current.position; g.rig.stopFollowing(); g.rig.focus.copy(b); g.rig.distance = 22; g.rig.pitch = -0.35; });
await wait(2500);
await shot('beacon_unlit');

// ---- begin: Hush starts to rise, Echo regenerates
await ev(() => { const g = window.hush; g.profiler.start(); g.state.begin(); g.economy.echo = 50; g.economy.add(0); });
const h0 = await ev(() => [window.hush.hushLevel, window.hush.economy.echo, window.hush.hush.rate]);
await ev(() => window.waitGame(3));
const h1 = await ev(() => [window.hush.hushLevel, window.hush.economy.echo]);
const beginFrames = await ev(() => window.hush.profiler.stop());
ok('journey start: no main-thread frame over 50 ms', worst(beginFrames)[0] < 50, { worstJs: worst(beginFrames) });
ok('hush rises after begin', h1[0] > h0[0] && Math.abs(h0[2] - 0.045) < 1e-6, { from: h0[0], to: h1[0], rate: h0[2] });
ok('echo regenerates (~0.9/s)', h1[1] > h0[1] + 1.5, { from: h0[1], to: h1[1] });
// game-speed rule: regen × timeScale per simulated second (so 4x per real second at 2x)
const e2 = await ev(async () => {
  const g = window.hush;
  const sp = window.hushUI?.speed; // section C owns game.timeScale (1x/2x/3x)
  if (sp) sp.set(1); else g.timeScale = 2;
  await new Promise((r) => setTimeout(r, 300));
  g.economy.echo = 50; const t0 = g.time;
  await new Promise((r) => setTimeout(r, 2000));
  const r = (g.economy.echo - 50) / (g.time - t0);
  if (sp) sp.set(0); else g.timeScale = 1;
  return r;
});
ok('2x speed: echo 0.9×2 per simulated second (4x per real second)', Math.abs(e2 - 1.8) < 0.05, { perSimSecond: +e2.toFixed(3) });

// ---- light the beacon: move the (stub) pilgrims next to it; measure frames around the moment
await ev(() => {
  const g = window.hush, b = g.beacons.current.position;
  g.profiler.start();
  for (const p of g.pilgrims.alive()) if (!p.stray) { p.position.set(b.x + (Math.random() - 0.5) * 2, b.y + 1, b.z + 1.5); }
});
await page.waitForFunction(() => window.hush.state.beaconsLit >= 1, null, { timeout: 20000 });
await wait(1500);
await shot('beacon_lit');
await ev(() => window.waitGame(9.5)); // the singing, then the next beacon wakes
const litFrames = await ev(() => window.hush.profiler.stop());
const lit = await ev(() => {
  const g = window.hush;
  return { lit: g.state.beaconsLit, beacons: g.beacons.list.length, current: g.beacons.current.index, rate: g.hush.rate, hush: g.hushLevel, ckpt: !!g.serializeRun(), echo: g.economy.echo, ledges: g.dangers.ledges.length };
});
ok('beacon lit -> next beacon placed, rate +0.012', lit.lit === 1 && lit.beacons === 2 && Math.abs(lit.rate - 0.057) < 1e-6, lit);
ok('beacon moment: no main-thread frame over 50 ms', worst(litFrames)[0] < 50, { worstJs: worst(litFrames), frames: litFrames.length });

// ---- shade: spawn next to a pilgrim, then carve right under it
const shade = await ev(async () => {
  const g = window.hush;
  // far from the lit beacon (its light drives shades back), next to a pilgrim
  const p = g.pilgrims.alive()[0].position;
  p.set(g.spawn.x, g.world.surfaceY(g.spawn.x, g.spawn.z), g.spawn.z);
  const s = g.shades.spawn(p.clone().add({ x: 5, y: 0, z: 0 }));
  g.rig.focus.copy(s.position); g.rig.distance = 14;
  await window.waitGame(1.5);
  const moved = s.position.distanceTo(p);
  const crushedBefore = g.state.shadesCrushed;
  g.tools.tool = 0; // CARVE
  g.tools.hit = { point: s.position.clone(), normal: { x: 0, y: 1, z: 0 } };
  g.world.editor.sphere({ x: s.position.x, y: s.position.y + 0.5, z: s.position.z }, 2.5, 'remove', 0.5);
  return { distToPilgrim: +moved.toFixed(2), crushed: g.state.shadesCrushed - crushedBefore, dying: s.dying };
});
ok('shade hunts and Carve under it throws it off', shade.crushed === 1 && shade.dying, shade);

// ---- ledges: make one, Raise on it shores it up
const ledge = await ev(async () => {
  const g = window.hush;
  const c = g.state.centroid().clone().add({ x: 6, y: 0, z: -4 });
  g.dangers.makeLedge(c);
  const n0 = g.dangers.ledges.length;
  g.tools.tool = 1; // RAISE
  g.tools.hit = { point: c.clone(), normal: { x: 0, y: 1, z: 0 } };
  g.world.editor.sphere({ x: c.x, y: c.y - 1, z: c.z }, 2, 'add', 0.3);
  await window.waitGame(0.8);
  return { before: n0, after: g.dangers.ledges.length };
});
ok('Raise shores up a cracked ledge', ledge.after === ledge.before - 1, ledge);
const ledge2 = await ev(async () => {
  const g = window.hush;
  const p = g.pilgrims.alive()[0];
  g.pilgrims.halted = true;
  const c = p.position.clone();
  g.dangers.makeLedge(c.clone());
  const sdf0 = g.world.sdf(c.x, c.y - 1.2, c.z);
  await window.waitGame(6);
  g.pilgrims.halted = false;
  return { sdfBefore: +sdf0.toFixed(2), sdfAfter: +g.world.sdf(c.x, c.y - 1.2, c.z).toFixed(2), left: g.dangers.ledges.length };
});
ok('a ledge under the group collapses', ledge2.sdfAfter > 0 && ledge2.sdfBefore < 0, ledge2);

// ---- boulders (Jolt): carve under the nearest boulder, it rolls
const boulder = await ev(async () => {
  const g = window.hush;
  const bs = g.boulders;
  const c = g.state.centroid();
  let best = null, bd = 1e9;
  for (const b of bs.list) { const d = b.obj.position.distanceTo(c); if (b.state === 'frozen' && d < bd) { bd = d; best = b; } }
  if (!best) return { none: true };
  g.rig.focus.copy(best.obj.position); g.rig.distance = 25;
  await new Promise((r) => setTimeout(r, 3500)); // let level 0 stream in there
  while (!g.world.isEditable(best.obj.position.x, best.obj.position.z)) await new Promise((r) => setTimeout(r, 200));
  const p0 = best.obj.position.clone();
  g.tools.tool = 0;
  for (let i = 0; i < 3; i++) g.world.editor.sphere({ x: p0.x, y: p0.y - best.r - 0.5 - i, z: p0.z }, 2.5, 'remove');
  const state1 = best.state;
  await window.waitGame(4);
  return { r: best.r, editable: g.world.isEditable(p0.x, p0.z), state1, state2: best.state, moved: +best.obj.position.distanceTo(p0).toFixed(2), tiles: bs.stats.tilesBuilt, tileMaxMs: +bs.stats.tileMaxMs.toFixed(2), stepMaxMs: +bs.stats.stepMaxMs.toFixed(2) };
});
await shot('boulder');
ok('carving under a boulder makes it roll (Jolt)', boulder.moved > 1, boulder);

// ---- avalanche: edits never start one; the timed event does
const aval = await ev(async () => {
  const g = window.hush, d = g.dangers;
  g.state.regionIndex = 1;
  d.nextAvalanche = 1000;
  const n0 = g.boulders.list.length;
  const c = g.state.centroid();
  for (let i = 0; i < 10; i++) g.world.editor.sphere({ x: c.x + 5, y: c.y - 1, z: c.z - 8 }, 2, 'remove', 0.3);
  await window.waitGame(0.5);
  const afterEdits = g.boulders.list.length;
  d.nextAvalanche = 0.1;
  g.rig.focus.copy(c); g.rig.distance = 40;
  await window.waitGame(5);
  return { before: n0, afterEdits, afterTimed: g.boulders.list.length, rolling: g.boulders.list.filter((b) => b.state !== 'frozen').length };
});
ok('edits never start an avalanche; the timed one does', aval.afterEdits === aval.before && aval.afterTimed > aval.before, aval);
await shot('avalanche');

// ---- blizzard + lightning (region 2)
const storm = await ev(async () => {
  const g = window.hush, d = g.dangers;
  g.state.regionIndex = 2;
  const fog0 = g.renderer.fog.density;
  d.stormTarget = 1; d.storm = 1; d.stormT = 9999; d.nextGust = 0.5; d.nextBolt = 1;
  await window.waitGame(2.5);
  return { fog0, fog1: g.renderer.fog.density, strikes: d.strikes, gusts: d.gusts, speed: d.speedFactor(), echoF: d.echoFactor() };
});
ok('blizzard thickens fog, gusts, lightning', storm.fog1 > storm.fog0 * 3 && storm.strikes >= 1 && storm.gusts >= 1, storm);
await shot('storm');
await ev(() => { const d = window.hush.dangers; d.stormTarget = 0; d.storm = 0; d.stormT = 0; window.hush.state.regionIndex = 0; });

// ---- region change tween (beacon 3 -> Pale Steps)
const reg = await ev(async () => {
  const g = window.hush;
  const got = [];
  const off = g.events.on('region:changed', (e) => got.push(e));
  g.pilgrims.halted = true; // no new beacon in the meantime
  g.state['updateRegion'](3);
  await window.waitGame(8.5);
  g.pilgrims.halted = false;
  off();
  return { events: got, fogColor: g.renderer.fog.color.getHexString(), snowCount: g.weather.snow.geometry.drawRange.count };
});
ok('region change: card event + fog/sky tween + snow', reg.events.length >= 1 && reg.events[0].card && reg.events[0].name === 'The Pale Steps', { first: reg.events[0], fogColor: reg.fogColor, snowCount: reg.snowCount });

// ---- save & continue
const saved = await ev(() => window.hush.serializeRun());
ok('serializeRun after a lit beacon', !!saved && saved.lit >= 1 && saved.pilgrims.length > 0, { lit: saved?.lit, n: saved?.pilgrims?.length });
await ev((d) => window.hush.restoreRun(d), saved);
await page.waitForFunction(() => window.hush?.state?.ready, null, { timeout: 180000 });
const cont = await ev(() => {
  const g = window.hush;
  return { lit: g.state.beaconsLit, beacons: g.beacons.list.map((b) => [b.index, b.lit]), pilgrims: g.pilgrims.alive().filter((p) => !p.stray).length, echo: +g.economy.echo.toFixed(1), hush: +g.hushLevel.toFixed(1), rng: g.rng.stateValue.toString() };
});
ok('restoreRun continues from the checkpoint', cont.lit === saved.lit && cont.beacons.length === 2 && cont.beacons[0][1] && cont.pilgrims === saved.pilgrims.length && cont.echo === +saved.echo.toFixed(1), { cont, saved: { lit: saved.lit, echo: saved.echo, rng: saved.rngState } });
await ev(() => window.hush.state.begin());

// ---- the Crown: victory, then endless
const win = await ev(async () => {
  const g = window.hush;
  const got = [];
  g.events.on('game:over', (e) => got.push(e));
  g.beacons.current.kind = 3;
  const b = g.beacons.current.position;
  for (const p of g.pilgrims.alive()) if (!p.stray) p.position.set(b.x, b.y + 1, b.z + 1.5);
  await window.waitGame(8);
  const v = { victory: g.state.victory, over: g.state.gameOver, rate: g.hush.rate, events: got };
  g.state.continueEndless();
  return { ...v, afterEndless: { over: g.state.gameOver, rate: +g.hush.rate.toFixed(3) } };
});
ok('Crown lit -> victory; continueEndless resumes', win.victory && win.over && win.rate === 0 && !win.afterEndless.over && win.afterEndless.rate > 0.045, win);
await shot('crown');

// ---- lose: all lanterns quiet
const lose = await ev(async () => {
  const g = window.hush;
  const got = [];
  g.events.on('game:over', (e) => got.push(e));
  for (const p of g.pilgrims.alive()) p.quiet('test');
  await window.waitGame(0.2);
  return { over: g.state.gameOver, victory: got[0]?.victory, rate: g.hush.rate };
});
ok('all lanterns quiet -> game over', lose.over && lose.victory === false && Math.abs(lose.rate - 0.4) < 1e-6, lose);

console.log(JSON.stringify({ mode, errors: errors.slice(0, 10) }));
const failed = Object.entries(results).filter(([, r]) => !r.pass).map(([k]) => k);
console.log(failed.length ? `FAILED: ${failed.join(', ')}` : 'ALL PASSED');
await browser.close();
process.exit(failed.length ? 1 : 0);
