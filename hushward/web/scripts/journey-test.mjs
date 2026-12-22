// Full-journey test: every system live (A pilgrims/nav, B rules, C interface), phone emulation, a simple bot
// that plays like main.gd `_bot` (when most pilgrims are stuck it Bridges or Tunnels from where the lead's
// path ends toward the beacon, swinging the direction when the last try didn't help; it throws shades
// off). Reports beacons lit, pilgrims alive, stuck time, errors, the worst main-thread frames overall and
// around run start / each beacon, then checks checkpoint + Continue by reloading mid-run.
//
//   npm run build && npm run preview &
//   node scripts/journey-test.mjs [minutesPerSeed=6] [seeds=20261220,7,1234] [outDir=shots]
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
const require = createRequire(import.meta.url);
let pw;
try { pw = require('playwright'); } catch { pw = require('/opt/node22/lib/node_modules/playwright'); }

const minutes = Number(process.argv[2] ?? 6);
const seeds = (process.argv[3] ?? '20261220,7,1234').split(',').map(Number);
const out = process.argv[4] ?? 'shots';
const base = process.env.BASE ?? 'http://localhost:4173/';
const extra = process.env.EXTRA ?? '&scale=0.35';
mkdirSync(out, { recursive: true });

const BOT = () => {
  const g = window.hush;
  const V = g.renderer.camera.position.constructor;
  const bot = (window.__bot = { actions: 0, kinds: {}, lastD: -1, swing: 0, t: 0, log: [] });
  const swings = [0, 0.5, -0.5, 1.0, -1.0, 1.5, -1.5];
  g.addSystem({
    fixedUpdate(dt) {
      bot.t -= dt;
      const st = g.state, b = g.beacons.current;
      if (bot.t > 0 || !st.started || st.gameOver || !b || b.lit) return;
      bot.t = 3.0;
      const alive = g.pilgrims.alive();
      // shades near the lanterns: carve right under them
      for (const sh of g.shades?.list ?? []) {
        if (sh.dying || !alive.some((p) => p.position.distanceTo(sh.position) < 8)) continue;
        if (g.economy.spend(3)) {
          const at = sh.position.clone();
          at.y -= 1;
          g.world.editor.sphere(at, 2.5, 'remove');
          g.shades.throwOff(sh.position, 4);
          bot.kinds.shade = (bot.kinds.shade ?? 0) + 1;
          return;
        }
      }
      const stuck = alive.filter((p) => p.stuck);
      if (!alive.length || stuck.length * 2 < alive.length) return; // act when most are stuck
      const lead = stuck[0];
      const a = (lead.path.length ? lead.pathFinal : lead.position).clone();
      a.y -= 0.6;
      const goal = b.position;
      const dNow = Math.hypot(a.x - goal.x, a.z - goal.z);
      if (bot.lastD >= 0 && dNow > bot.lastD - 1.5) bot.swing++;
      else bot.swing = 0;
      bot.lastD = dNow;
      // the beacon stands on a step above the end of their path: stairs from far enough back (≤ ~42°)
      const rise = goal.y - a.y;
      if (rise > 2.5 && dNow < 14 && bot.swing < 3) {
        const bx = a.x - goal.x, bz = a.z - goal.z, bl = Math.hypot(bx, bz) || 1;
        const run = Math.max(dNow, rise / 0.9 + 1);
        const s0 = new V(goal.x + (bx / bl) * run, 0, goal.z + (bz / bl) * run);
        s0.y = g.world.surfaceY(s0.x, s0.z, a.y + 3);
        const ok = g.tools.doStairs(s0, goal.clone());
        bot.actions++;
        bot.kinds.stairs = (bot.kinds.stairs ?? 0) + 1;
        bot.log.push(`stairs ok=${ok} rise=${rise.toFixed(1)} d=${dNow.toFixed(1)} echo=${g.economy.echo.toFixed(0)}`);
        return;
      }
      const ang = swings[bot.swing % swings.length];
      const fx = goal.x - a.x, fz = goal.z - a.z, fl = Math.hypot(fx, fz) || 1;
      const c = Math.cos(ang), s = Math.sin(ang);
      const dx = (fx / fl) * c + (fz / fl) * s, dz = -(fx / fl) * s + (fz / fl) * c; // rotated about Y
      const dist = Math.min(dNow, 18);
      const end = new V(a.x + dx * dist, 0, a.z + dz * dist);
      end.y = Math.max(a.y - dist * 0.5, Math.min(a.y + dist * 0.5, goal.y));
      let solid = 0;
      for (let i = 0; i < 9; i++) {
        const p = a.clone().lerp(end, (i + 1) / 10);
        if (g.world.sdf(p.x, p.y + 1.2, p.z) < 0) solid++;
      }
      const kind = solid >= 3 ? 'tunnel' : 'bridge';
      const ok = kind === 'tunnel' ? g.tools.doTunnel(a, end) : g.tools.doBridge(a, end);
      bot.actions++;
      bot.kinds[kind] = (bot.kinds[kind] ?? 0) + 1;
      bot.log.push(`${kind} ok=${ok} swing=${ang} d=${dNow.toFixed(1)} echo=${g.economy.echo.toFixed(0)}`);
    },
  });
  // event timeline (performance.now) for the frame windows
  const ev = (window.__ev = []);
  for (const type of ['run:begin', 'beacon:lit', 'beacon:next', 'game:over', 'pilgrim:lost', 'run:checkpoint', 'pilgrim:rescued', 'shade:spawned', 'hush:surge']) {
    g.events.on(type, (p) => ev.push({ t: performance.now(), type, info: p?.index ?? p?.reason ?? p?.victory ?? '' }));
  }
  // stuck time + NaN / fall-through watch, sampled every 0.5 s of game time
  const watch = (window.__watch = { stuckS: 0, nan: 0, below: 0, samples: 0 });
  g.addSystem({
    fixedUpdate(dt) {
      watch.acc = (watch.acc ?? 0) + dt;
      if (watch.acc < 0.5) return;
      watch.acc = 0;
      watch.samples++;
      const al = g.pilgrims.alive();
      if (al.length && al.filter((p) => p.stuck).length * 2 >= al.length) watch.stuckS += 0.5;
      for (const p of al) {
        const q = p.position;
        if (!(Number.isFinite(q.x) && Number.isFinite(q.y) && Number.isFinite(q.z))) watch.nan++;
        else if (g.world.isEditable(q.x, q.z) && g.world.sdf(q.x, q.y + 1.0, q.z) < -0.5) watch.below++;
      }
    },
  });
};

const STATE = () => {
  const g = window.hush, st = g.state, pm = g.pilgrims;
  const ui = document.querySelector('#ui');
  return {
    time: +g.time.toFixed(1), lit: st.beaconsLit, alive: pm.count(), lost: st.lost, gameOver: st.gameOver, victory: st.victory,
    hush: +g.hushLevel.toFixed(1), echo: Math.round(g.economy.echo), region: st.region,
    beacon: g.beacons.current ? { i: g.beacons.current.index, lit: g.beacons.current.lit } : null,
    stuck: pm.alive().filter((p) => p.stuck).map((p) => p.name + p.mark),
    bot: { actions: window.__bot?.actions, kinds: window.__bot?.kinds },
    watch: window.__watch,
    hud: ui ? ui.innerText.replace(/\s+/g, ' ').slice(0, 160) : '',
  };
};

const browser = await pw.chromium.launch({ args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const results = [];
for (const seed of seeds) {
  const ctx = await browser.newContext({ ...pw.devices['Pixel 7'], deviceScaleFactor: 1, viewport: { width: 915, height: 412 }, screen: { width: 915, height: 412 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  await page.addInitScript(() => {
    const iv = setInterval(() => {
      if (!window.hush?.events) return;
      clearInterval(iv);
      window.hush.events.once('world:ready', () => (window.__wr = performance.now()));
    }, 5);
  });
  const errors = [], warnings = [], logs = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => {
    const t = m.text();
    if (/GL Driver Message|AudioContext was not allowed|KHR_parallel_shader_compile/.test(t)) return;
    if (m.type() === 'error') errors.push(t);
    else if (m.type() === 'warning') warnings.push(t);
    if (/^(BEACON|LOST|RESCUED|CONTINUE)/.test(t)) logs.push(t);
  });
  const saveId = `j${seed}_${Date.now()}`;
  const url = `${base}?seed=${seed}&quality=phone&adaptive=0&save=${saveId}${extra}`;
  await page.goto(url + '&fresh');
  await page.waitForFunction(() => window.hush?.ready && window.hush.state?.ready, null, { timeout: 180000 });
  await page.evaluate(BOT);
  await page.evaluate(() => { window.hush.profiler.start(); window.__t0 = performance.now(); });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${out}/journey_${seed}_title.jpg`, quality: 70 });
  // tap the title to begin, like a player
  await page.touchscreen.tap(457, 200);
  await page.waitForTimeout(500);
  const began = await page.evaluate(() => window.hush.state.started);
  if (!began) await page.evaluate(() => window.hush.state.begin());
  await page.evaluate(() => { window.hush.timeScale = 3; });
  const timeline = [];
  const tEnd = Date.now() + minutes * 60000;
  let shot = 0, checkpointSeen = false;
  while (Date.now() < tEnd) {
    await page.waitForTimeout(10000);
    const s = await page.evaluate(STATE);
    timeline.push(s);
    if (s.lit > shot && shot < 3) {
      shot = s.lit;
      await page.screenshot({ path: `${out}/journey_${seed}_beacon${s.lit}.jpg`, quality: 70 });
    }
    if (!checkpointSeen) checkpointSeen = await page.evaluate(() => !!localStorage.getItem('hushward_save'));
    if (s.gameOver) break;
  }
  const allFrames = await page.evaluate(() => window.hush.profiler.stop());
  const wr = await page.evaluate(() => window.__wr ?? 0);
  // frames before world:ready are the loading screen (shader precompile): reported apart
  const loadingFrames = allFrames.filter((f) => f.t < wr);
  const frames = allFrames.filter((f) => f.t >= wr);
  const evs = await page.evaluate(() => window.__ev);
  const botLog = await page.evaluate(() => window.__bot.log.slice(-8));
  const final = await page.evaluate(STATE);
  await page.screenshot({ path: `${out}/journey_${seed}_end.jpg`, quality: 70 });
  // worst frames overall and in windows around events
  const worst = (fs) => fs.map((f) => f.js).sort((a, b) => b - a).slice(0, 5).map((v) => +v.toFixed(1));
  const win = (t, a = 1000, b = 4000) => frames.filter((f) => f.t >= t - a && f.t <= t + b);
  const windows = evs.filter((e) => ['run:begin', 'beacon:lit', 'beacon:next'].includes(e.type)).map((e) => ({ ev: `${e.type}${e.info !== '' ? ' ' + e.info : ''}`, worst: worst(win(e.t)) }));
  const startWin = worst(frames.filter((f) => f.t - frames[0]?.t < 15000));
  const js = frames.map((f) => f.js);
  const over50 = js.filter((v) => v > 50).length;

  // checkpoint → reload → Continue
  let cont = { tried: false };
  const save = await page.evaluate(() => JSON.parse(localStorage.getItem('hushward_save') || 'null'));
  if (save) {
    cont = { tried: true, saved: { lit: save.lit, pilgrims: save.pilgrims.length } };
    await page.goto(url);
    await page.waitForFunction(() => window.hush?.ready && window.hush.state?.ready, null, { timeout: 180000 });
    await page.waitForTimeout(1500);
    const hasBtn = await page.evaluate(() => !!document.querySelector('.continue'));
    // Continue on the same seed: B stores the run and reloads with ?continue=1, then restores it at setup
    const nav = page.waitForURL(/continue=1/, { timeout: 30000 }).catch(() => null);
    await page.evaluate(() => {
      const b = document.querySelector('.continue');
      if (b) b.click();
    });
    await nav;
    await page.waitForFunction(() => window.hush?.ready && window.hush.state?.ready, null, { timeout: 180000 });
    await page.waitForTimeout(2500);
    cont.url = page.url().replace(/^.*\?/, '?');
    if (!(await page.evaluate(() => window.hush.state.started))) {
      cont.neededBegin = true;
      await page.evaluate(() => window.hush.state.begin());
    }
    const after = await page.evaluate(() => {
      const g = window.hush;
      return { started: g.state.started, lit: g.state.beaconsLit, alive: g.pilgrims.count(), names: g.pilgrims.alive().map((p) => p.name), beacon: g.beacons.current?.index ?? null, editedChunks: g.world.store.edited.size };
    });
    await page.evaluate(() => { window.hush.timeScale = 3; });
    await page.waitForTimeout(15000);
    const later = await page.evaluate(() => ({ alive: window.hush.pilgrims.count(), moved: window.hush.pilgrims.alive().filter((p) => p.state === 0 || p.state === 4 || p.stuck).length }));
    await page.screenshot({ path: `${out}/journey_${seed}_continued.jpg`, quality: 70 });
    cont = { ...cont, continueButton: hasBtn, after, later, ok: after.started && after.lit === save.lit && after.alive === save.pilgrims.length && after.beacon === save.lit };
  }
  const r = {
    seed, minutes, beaconsLit: final.lit, alive: final.alive, lost: final.lost, gameOver: final.gameOver, victory: final.victory,
    gameTime: final.time, stuckS: final.watch.stuckS, nanPositions: final.watch.nan, insideRock: final.watch.below,
    bot: final.bot, botLog,
    loadingWorst: loadingFrames.map((f) => f.js).sort((a, b) => b - a).slice(0, 3).map((v) => +v.toFixed(1)),
    frames: { n: frames.length, avgJs: +(js.reduce((a, b) => a + b, 0) / Math.max(1, js.length)).toFixed(2), worst: worst(frames), over50, over33: js.filter((v) => v > 33).length, start: startWin, windows },
    checkpointSeen, continue: cont,
    timeline: timeline.map((s) => `${s.time}s lit=${s.lit} alive=${s.alive} hush=${s.hush} echo=${s.echo} stuck=[${s.stuck.join(' ')}]`),
    hud: final.hud, logs: logs.slice(0, 20), errors: errors.slice(0, 10), warnings: [...new Set(warnings)].slice(0, 10),
  };
  results.push(r);
  console.log(JSON.stringify(r, null, 1));
  await ctx.close();
}
console.log('SUMMARY ' + JSON.stringify(results.map((r) => ({ seed: r.seed, lit: r.beaconsLit, alive: r.alive, stuckS: r.stuckS, worst: r.frames.worst[0], over50: r.frames.over50, continue: r.continue.ok, errors: r.errors.length }))));
await browser.close();
