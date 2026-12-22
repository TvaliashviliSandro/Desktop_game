// Pathfinding comparison with Godot (main.gd `_path_stats`, PATHSTATS): runs the real game in phone emulation,
// unaided (no bot) and/or with the journey bot, for a fixed span of game time per seed, and reports
//   majorS  seconds (game time) with most pilgrims stuck         pStuckS  pilgrim-seconds stuck
//   b1d0 / b1min  the group's start / closest distance to the first beacon     litAt  game time of each beacon
// plus per-pilgrim diagnostics (Pilgrim.dbg: replans, no path, partial paths, seconds blocked by rock while the
// path said go, seconds in the air, path length / straight distance) and why the stuck ones are stuck.
//
//   npm run build && npm run preview &
//   node scripts/path-test.mjs [gameSeconds=300] [seeds=20261220,7,1234] [modes=nobot,bot] [outDir=shots]
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { BOT } from './bot.mjs';
const require = createRequire(import.meta.url);
let pw;
try { pw = require('playwright'); } catch { pw = require('/opt/node22/lib/node_modules/playwright'); }

const gameS = Number(process.argv[2] ?? 300);
const seeds = (process.argv[3] ?? '20261220,7,1234').split(',').map(Number);
const modes = (process.argv[4] ?? 'nobot,bot').split(',');
const out = process.argv[5] ?? 'shots';
const base = process.env.BASE ?? 'http://localhost:4173/';
const speed = Number(process.env.SPEED ?? 3);
mkdirSync(out, { recursive: true });

const STATS = () => {
  const g = window.hush;
  const ps = (window.__ps = { t: 0, acc: 0, majorS: 0, pStuckS: 0, b1d0: -1, b1min: Infinity, litAt: [], why: {}, walked: 0, toward: 0, away: 0, prev: new Map(), traj: new Map(), beacons: [] });
  g.addSystem({
    fixedUpdate(dt) {
      if (!g.state.started) return;
      ps.t += dt;
      ps.acc += dt;
      if (ps.acc < 0.5) return;
      ps.acc = 0;
      const al = g.pilgrims.alive();
      const st = al.filter((p) => p.stuck);
      if (al.length && st.length * 2 >= al.length) ps.majorS += 0.5;
      ps.pStuckS += 0.5 * st.length;
      while (ps.litAt.length < g.state.beaconsLit) ps.litAt.push(+ps.t.toFixed(1));
      // route quality (main.gd _path_stats): metres walked, gained toward / lost from each one's own target
      for (const p of al) {
        const d2 = p.flatDistanceToTarget();
        const pr = ps.prev.get(p);
        if (pr && pr.tx === p.target.x && pr.tz === p.target.z) {
          const dd = pr.d - d2;
          if (dd > 0) ps.toward += dd; else ps.away -= dd;
          ps.walked += Math.hypot(p.position.x - pr.x, p.position.z - pr.z);
        }
        ps.prev.set(p, { d: d2, x: p.position.x, z: p.position.z, tx: p.target.x, tz: p.target.z });
      }
      for (const p of al) {
        let tr = ps.traj.get(p.name);
        if (!tr) ps.traj.set(p.name, (tr = []));
        if (tr.length < 4000) tr.push(p.position.x, p.position.z, p.stuck ? 1 : 0);
      }
      const bc = g.beacons.current;
      if (bc && !ps.beacons.some((q) => q[0] === bc.position.x && q[1] === bc.position.z)) ps.beacons.push([bc.position.x, bc.position.z]);
      for (const p of st) {
        const near = Math.hypot(p.position.x - p.pathFinal.x, p.position.z - p.pathFinal.z) < 2.5;
        const w = p.marker === '!' ? 'refuse' : !p.path.length ? 'noPath' : !p.onFloor ? 'air' : !p.pathReachable && near ? 'endsShort'
          : p.navigationFinished() ? 'finishedFar' : 'blocked';
        ps.why[w] = (ps.why[w] ?? 0) + 0.5;
      }
      const b = g.beacons.current;
      if (g.state.beaconsLit === 0 && b && al.length) {
        let cx = 0, cz = 0;
        for (const p of al) { cx += p.position.x; cz += p.position.z; }
        const d = Math.hypot(cx / al.length - b.position.x, cz / al.length - b.position.z);
        if (ps.b1d0 < 0) ps.b1d0 = +d.toFixed(1);
        ps.b1min = Math.min(ps.b1min, +d.toFixed(1));
      }
    },
  });
};


/** Top-down map: navmesh polygons (grey by height), rim edges (red), each pilgrim's track, beacons (gold). */
const MAP = () => {
  const g = window.hush, ps = window.__ps;
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const tr of ps.traj.values()) for (let i = 0; i < tr.length; i += 3) { x0 = Math.min(x0, tr[i]); x1 = Math.max(x1, tr[i]); z0 = Math.min(z0, tr[i + 1]); z1 = Math.max(z1, tr[i + 1]); }
  for (const b of ps.beacons) { x0 = Math.min(x0, b[0]); x1 = Math.max(x1, b[0]); z0 = Math.min(z0, b[1]); z1 = Math.max(z1, b[1]); }
  x0 -= 25; z0 -= 25; x1 += 25; z1 += 25;
  const S = 1100, sc = S / Math.max(x1 - x0, z1 - z0);
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const k = c.getContext('2d');
  k.fillStyle = '#000'; k.fillRect(0, 0, S, S);
  const X = (x) => (x - x0) * sc, Z = (z) => (z - z0) * sc;
  let ymin = Infinity, ymax = -Infinity;
  for (const t of g.pilgrims.nav.tiles.values()) if (t.debug) for (let i = 1; i < t.debug.fill.length; i += 3) { ymin = Math.min(ymin, t.debug.fill[i]); ymax = Math.max(ymax, t.debug.fill[i]); }
  for (const t of g.pilgrims.nav.tiles.values()) {
    if (!t.debug) continue;
    const f = t.debug.fill;
    for (let i = 0; i < f.length; i += 9) {
      const h = ((f[i + 1] + f[i + 4] + f[i + 7]) / 3 - ymin) / Math.max(1, ymax - ymin);
      k.fillStyle = `rgb(${40 + h * 120},${50 + h * 120},${60 + h * 120})`;
      k.beginPath(); k.moveTo(X(f[i]), Z(f[i + 2])); k.lineTo(X(f[i + 3]), Z(f[i + 5])); k.lineTo(X(f[i + 6]), Z(f[i + 8])); k.closePath(); k.fill();
    }
    const e = t.debug.edges;
    k.strokeStyle = '#c33'; k.lineWidth = 1;
    k.beginPath();
    for (let i = 0; i < e.length; i += 6) { k.moveTo(X(e[i]), Z(e[i + 2])); k.lineTo(X(e[i + 3]), Z(e[i + 5])); }
    k.stroke();
    k.strokeStyle = 'rgba(255,255,255,0.15)';
    k.strokeRect(X(t.tx * 32), Z(t.tz * 32), 32 * sc, 32 * sc);
  }
  const cols = ['#4cf', '#fa4', '#7f7', '#f7f', '#ff7', '#fff', '#8af', '#f88'];
  let ci = 0;
  for (const tr of ps.traj.values()) {
    k.strokeStyle = cols[ci++ % cols.length]; k.lineWidth = 1.5;
    k.beginPath();
    for (let i = 0; i < tr.length; i += 3) (i ? k.lineTo : k.moveTo).call(k, X(tr[i]), Z(tr[i + 1]));
    k.stroke();
    k.fillStyle = '#f00';
    for (let i = 0; i < tr.length; i += 3) if (tr[i + 2]) k.fillRect(X(tr[i]) - 1, Z(tr[i + 1]) - 1, 2, 2);
  }
  k.fillStyle = '#fd3';
  for (const b of ps.beacons) { k.beginPath(); k.arc(X(b[0]), Z(b[1]), 6, 0, 7); k.fill(); }
  return c.toDataURL('image/png');
};

const browser = await pw.chromium.launch({ args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const results = [];
for (const seed of seeds)
  for (const mode of modes) {
    const ctx = await browser.newContext({ ...pw.devices['Pixel 7'], deviceScaleFactor: 1, viewport: { width: 915, height: 412 }, screen: { width: 915, height: 412 }, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    const lost = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
      if (/^LOST/.test(m.text())) lost.push(m.text());
    });
    await page.goto(`${base}?seed=${seed}&quality=phone&adaptive=0&scale=0.35&save=p${seed}_${Date.now()}&fresh`);
    await page.waitForFunction(() => window.hush?.ready && window.hush.state?.ready, null, { timeout: 180000 });
    await page.evaluate(BOT, { bot: mode === 'bot' });
    await page.evaluate(STATS);
    await page.evaluate(() => window.hush.profiler.start());
    await page.waitForTimeout(1000);
    await page.evaluate(() => window.hush.state.begin());
    await page.evaluate((s) => { window.hush.timeScale = s; window.hush.maxSteps = Math.ceil(s * 2); }, speed);
    const t0 = Date.now();
    let shot = false;
    for (;;) {
      await page.waitForTimeout(5000);
      const s = await page.evaluate(() => ({ t: window.__ps.t, over: window.hush.state.gameOver, stuck: window.hush.pilgrims.alive().filter((p) => p.stuck).length }));
      if (!shot && s.t > gameS * 0.4) {
        shot = true;
        await page.screenshot({ path: `${out}/path_${seed}_${mode}.jpg`, quality: 70 });
      }
      if (s.t >= gameS || s.over || Date.now() - t0 > gameS * 1000 * 1.5) break;
    }
    const frames = await page.evaluate(() => window.hush.profiler.stop());
    const png = await page.evaluate(MAP);
    writeFileSync(`${out}/path_${seed}_${mode}_map.png`, Buffer.from(png.split(',')[1], 'base64'));
    const r = await page.evaluate(() => {
      const g = window.hush, ps = window.__ps;
      return {
        t: +ps.t.toFixed(0), walked: Math.round(ps.walked), toward: Math.round(ps.toward), away: Math.round(ps.away), majorS: ps.majorS, pStuckS: ps.pStuckS, b1d0: ps.b1d0, b1min: ps.b1min, litAt: ps.litAt, why: ps.why,
        alive: g.pilgrims.count(), lit: g.state.beaconsLit, bot: window.__bot?.kinds ?? null,
        pilgrims: g.pilgrims.alive().slice(0, 6).map((p) => ({ n: p.name, ...p.dbg, pathLen: +p.dbg.pathLen.toFixed(1), straight: +p.dbg.straight.toFixed(1), blockedS: +p.dbg.blockedS.toFixed(1), airS: +p.dbg.airS.toFixed(1) })),
        nav: { ...g.pilgrims.nav.stats, worstMainMs: +g.pilgrims.nav.worstMainMs.toFixed(2), phases: g.pilgrims.nav.phases },
      };
    });
    const js = frames.map((f) => f.js).sort((a, b) => b - a);
    r.worstFrames = js.slice(0, 5).map((v) => +v.toFixed(1));
    r.seed = seed;
    r.mode = mode;
    r.errors = errors.slice(0, 5);
    r.lostLog = lost;
    results.push(r);
    console.log(JSON.stringify(r));
    await ctx.close();
  }
console.log('SUMMARY');
for (const r of results) console.log(`${r.seed}\t${r.mode}\tt=${r.t}\tmajorStuck=${r.majorS}\tpilgrimStuck=${r.pStuckS}\tb1 ${r.b1d0}->${r.b1min}\tlit=${r.lit} at ${JSON.stringify(r.litAt)}\twalked=${r.walked} toward=${r.toward} away=${r.away}\talive=${r.alive}\tworst=${r.worstFrames[0]}`);
await browser.close();
