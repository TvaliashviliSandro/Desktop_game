// Functional checks for the UI / audio / meta port: node scripts/ui-test.mjs [phone|desktop]
// Needs a preview server (PORT, default 4173). Prints PASS/FAIL lines and the UI's per-frame cost.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let pw;
try { pw = require('playwright'); } catch { pw = require('/opt/node22/lib/node_modules/playwright'); }
const mode = process.argv[2] || 'phone';
const port = process.env.PORT || 4173;
const phone = mode === 'phone';
const browser = await pw.chromium.launch({ args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
const ctx = phone
  ? await browser.newContext({ ...pw.devices['Pixel 7'], viewport: { width: 915, height: 412 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true })
  : await browser.newContext({ viewport: { width: 1600, height: 900 } });
const page = await ctx.newPage();
const errs = [];
const bad = [];
page.on('pageerror', (e) => errs.push(String(e)));
page.on('response', (r) => { if (r.status() >= 400) bad.push(`${r.status()} ${r.url()}`); });
let fails = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${info ? '  ' + info : ''}`); if (!ok) fails++; };
const url = `http://localhost:${port}/?quality=${phone ? 'phone' : 'high'}&uidemo&scale=0.5&save=t${Date.now()}`;
await page.addInitScript(() => { if (!sessionStorage.getItem('c')) { localStorage.clear(); sessionStorage.setItem('c', '1'); } });
await page.goto(url);
await page.waitForFunction(() => window.hush?.ready && window.hushUI?.title.visible, null, { timeout: 120000 });

// music rules (pure logic, many draws)
const rules = await page.evaluate(() => {
  const d = window.hushUI.audio.music;
  const PL = [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16];
  let ok = true, repeats = 0, victory = 0;
  const keep = { track: d.track, queue: [...d.queue] };
  d.track = 9;
  const seen = new Set();
  for (let i = 0; i < 400; i++) {
    const n = d.nextTrack();
    if (n === d.track) repeats++;
    if (n === 3) victory++;
    if (!PL.includes(n)) ok = false;
    seen.add(n);
    d.track = n;
  }
  d.track = keep.track; d.queue = keep.queue;
  return { ok, repeats, victory, distinct: seen.size };
});
check('music: shuffle of 05-17 only, no immediate repeat, 04 never in rotation', rules.ok && rules.repeats === 0 && rules.victory === 0 && rules.distinct === 13, JSON.stringify(rules));

// begin with a tap / click (also unlocks audio)
if (phone) await page.touchscreen.tap(450, 200); else await page.mouse.click(800, 120);
await page.waitForTimeout(2500);
const a = await page.evaluate(() => ({ started: window.hush.state.started, ctx: window.hushUI.audio.ctx?.state, track: window.hushUI.audio.music.track, title: window.hushUI.title.visible }));
check('title tap begins the journey', a.started && !a.title, JSON.stringify(a));
check('audio unlocked + first song from 05-17', a.ctx === 'running' && a.track >= 4 && a.track <= 16, JSON.stringify(a));

// game speed: scales game time only; 1x while paused
await page.evaluate(() => window.hushUI.speed.set(2));
await page.waitForTimeout(300);
const s1 = await page.evaluate(() => window.hush.timeScale);
await page.evaluate(() => window.hushUI.setPaused(true));
await page.waitForTimeout(300);
const s2 = await page.evaluate(() => ({ ts: window.hush.timeScale, paused: window.hush.paused, menu: window.hushUI.pause.visible }));
await page.evaluate(() => window.hushUI.back()); // Android back closes the menu
await page.waitForTimeout(300);
const s3 = await page.evaluate(() => ({ ts: window.hush.timeScale, paused: window.hush.paused, menu: window.hushUI.pause.visible }));
check('3x speed', s1 === 3, String(s1));
check('pause menu: game paused, speed back to 1x', s2.ts === 1 && s2.paused && s2.menu, JSON.stringify(s2));
check('back button closes the menu, 3x again', s3.ts === 3 && !s3.paused && !s3.menu, JSON.stringify(s3));
await page.evaluate(() => window.hushUI.back());
const s4 = await page.evaluate(() => window.hushUI.pause.visible);
check('back button opens the menu while playing', s4);
await page.evaluate(() => window.hushUI.background());
const s5 = await page.evaluate(() => ({ menu: window.hushUI.pause.visible, ctx: window.hushUI.audio.ctx.state }));
check('background: stays paused, audio suspended', s5.menu && s5.ctx !== 'running', JSON.stringify(s5));
await page.evaluate(() => { window.hushUI.audio.foreground(); window.hushUI.setPaused(false); window.hushUI.speed.set(0); });

// music: crossfade into the next song near the end, real time even at 3x
const cf = await page.evaluate(async () => {
  const d = window.hushUI.audio.music;
  const p = d.players[d.cur];
  await new Promise((r) => { if (isFinite(p.el.duration)) r(); else p.el.addEventListener('loadedmetadata', r, { once: true }); setTimeout(r, 5000); });
  const before = d.track;
  p.el.currentTime = Math.max(0, p.el.duration - 5);
  await new Promise((r) => setTimeout(r, 1500));
  return { before, after: d.track, fading: d.fadeFrom >= 0, hist: d.history.slice() };
});
check('crossfade starts with <5.5 s left, next song differs', cf.after !== cf.before && cf.fading && cf.after >= 4, JSON.stringify(cf));

// tool bar: tapping a tile selects it and never edits the ground
// (phones: the round tool button opens the fan, then the Bridge item)
const rectOf = (sel, i = 0) => page.evaluate(([s, i]) => { const e = document.querySelectorAll(s)[i]; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }, [sel, i]);
if (phone) {
  const fab = await rectOf('.phone .fab');
  await page.touchscreen.tap(fab.x, fab.y);
  await page.waitForTimeout(400);
  const fanOpen = await page.evaluate(() => window.hushUI.phone.fanOpen);
  check('phone: the tool button opens the fan', fanOpen);
  const tb = await page.evaluate(() => { const e = [...document.querySelectorAll('.fan .fitem')].find((b) => b.textContent === 'Bridge'); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  await page.touchscreen.tap(tb.x, tb.y);
} else {
  const tb = await rectOf('.toolbar .tile', 3);
  await page.mouse.click(tb.x, tb.y);
}
await page.waitForTimeout(400);
const t1 = await page.evaluate(() => ({ tool: window.hush.tools.tool, move: window.hush.tools.moveMode, undo: window.hush.tools.undoStack.length }));
check('tap on the Bridge tile picks Bridge, no edit', t1.tool === 2 && !t1.move && t1.undo === 0, JSON.stringify(t1));

// tap-to-jump on an edge marker (Lio is off to the east)
await page.evaluate(() => {
  const g = window.hush, p = g.pilgrims.all()[5], c = g.pilgrims.centroid();
  if (!g.state.halted) g.state.toggleHalt();
  p.position.set(c.x + 70, g.world.groundHeight(c.x + 70, c.z) + 0.2, c.z); // a stuck pilgrim off to the east
  window.__pin = true;
  g.addSystem({ fixedUpdate() { if (window.__pin) { p.stuck = true; p.position.set(c.x + 70, g.world.groundHeight(c.x + 70, c.z) + 0.2, c.z); } } });
  g.rig.following = true;
});
await page.waitForTimeout(900);
const edge = await page.evaluate(() => { const e = [...document.querySelectorAll('.indicators .edge.pilgrim')].find((x) => x.style.display !== 'none'); if (!e) return null; const r = e.querySelector('.disc').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
if (edge) {
  if (phone) await page.touchscreen.tap(edge.x, edge.y); else await page.mouse.click(edge.x, edge.y);
  await page.waitForTimeout(300);
}
const j = await page.evaluate(() => { const r = window.hush.rig; const p = window.hush.pilgrims.all()[5].position; return { following: r.following, d: Math.hypot(r.focus.x - p.x, r.focus.z - p.z), undo: window.hush.tools.undoStack.length }; });
await page.evaluate(() => { window.__pin = false; const g = window.hush; g.pilgrims.all()[5].stuck = false; if (g.state.halted) g.state.toggleHalt(); g.rig.following = true; });
check('tap an edge "?" jumps the camera there (no edit)', !!edge && !j.following && j.d < 1 && j.undo === 0, JSON.stringify({ edge, ...j }));

// UI cost per frame
const cost = await page.evaluate(async () => {
  const ui = window.hushUI;
  const f = ui.update.bind(ui);
  const t = [];
  ui.update = (dt) => { const a = performance.now(); f(dt); t.push(performance.now() - a); };
  await new Promise((r) => setTimeout(r, 4000));
  ui.update = f;
  t.sort((a, b) => a - b);
  return { frames: t.length, avg: t.reduce((a, b) => a + b, 0) / t.length, p95: t[Math.floor(t.length * 0.95)], max: t[t.length - 1] };
});
console.log('UI update ms/frame', JSON.stringify(cost));
check('UI update cheap (avg < 1 ms)', cost.avg < 1, '');

// checkpoint at a lit beacon → Continue on the title → restore (the real rules: the group lights the beacon)
await page.evaluate(async () => {
  const g = window.hush, b = g.beacons.current.position;
  for (const p of g.pilgrims.alive()) if (!p.stray) p.position.set(b.x + (Math.random() - 0.5) * 2, b.y + 0.5, b.z + 1.5);
});
await page.waitForFunction(() => { const s = JSON.parse(localStorage.getItem('hushward_save') || 'null'); return s && s.run; }, null, { timeout: 90000 }).catch(() => {});
const saved = await page.evaluate(() => localStorage.getItem('hushward_save'));
check('checkpoint written when the next beacon wakes (with the run)', !!saved && JSON.parse(saved).lit === 1 && !!JSON.parse(saved).run, saved?.slice(0, 120));
await page.goto(url);
await page.waitForFunction(() => window.hush?.ready && window.hushUI?.title.visible, null, { timeout: 120000 });
const cbtn = await page.evaluate(() => { const b = document.querySelector('.title-screen .continue'); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, text: b.textContent }; });
check('title shows Continue with the summary', !!cbtn && /beacon 1/.test(cbtn.text), cbtn?.text);
const nav = page.waitForURL(/continue=1/, { timeout: 30000 }).catch(() => null);
if (cbtn) { if (phone) await page.touchscreen.tap(cbtn.x, cbtn.y); else await page.mouse.click(cbtn.x, cbtn.y); }
await nav;
await page.waitForFunction(() => window.hush?.state?.started, null, { timeout: 120000 }).catch(() => {});
const r = await page.evaluate(() => ({ started: window.hush.state.started, lit: window.hush.state.beaconsLit, beacons: window.hush.beacons.list.length }));
check('Continue restores the run', r.started && r.lit === 1 && r.beacons === 2, JSON.stringify(r));
// game over erases the checkpoint
await page.evaluate(() => { const st = window.hush.state; st.gameOver = true; window.hush.events.emit('game:over', { victory: false }); });
await page.waitForTimeout(300);
check('game over erases the checkpoint', await page.evaluate(() => localStorage.getItem('hushward_save') === null));

check('no page errors', errs.length === 0, errs.slice(0, 5).join(' | '));
check('no failed requests', bad.length === 0, bad.slice(0, 5).join(' | '));
await browser.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
process.exit(fails ? 1 : 0);
