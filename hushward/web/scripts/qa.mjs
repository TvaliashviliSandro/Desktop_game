// Player-style QA run of the web (phone) build: drives real touch (CDP multi-touch) and mouse/keyboard input,
// checks what a player would see, and records PASS / FAIL with evidence (numbers, screenshots in
// shots/qa_*.jpg, console errors). Every section starts its own page, so they can run one at a time:
//
//   npm run build && npx vite preview --port 4191 &
//   PORT=4191 node scripts/qa.mjs [section ...]      # default: all
//   sections: boot camera tools wizards beacons dangers lose save pause audio layout perf desktop
//   PERF_MIN=10 sets the length of the perf run (minutes). Results: shots/qa_results.json (merged per check).
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
const require = createRequire(import.meta.url);
let pw;
try { pw = require('playwright'); } catch { pw = require('/opt/node22/lib/node_modules/playwright'); }

const PORT = process.env.PORT || 4173;
const BASE = `http://localhost:${PORT}/`;
const OUT = 'shots';
mkdirSync(OUT, { recursive: true });
const RES_FILE = `${OUT}/qa_results.json`;
const results = existsSync(RES_FILE) ? JSON.parse(readFileSync(RES_FILE, 'utf8')) : {};
const ALL = ['boot', 'camera', 'tools', 'wizards', 'scenario', 'beacons', 'dangers', 'lose', 'save', 'pause', 'audio', 'layout', 'perf', 'desktop'];
const want = process.argv.slice(2).length ? process.argv.slice(2) : ALL;
const browser = await pw.chromium.launch({
  args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-precise-memory-info', '--js-flags=--expose-gc'],
});
let section = '';
const check = (name, ok, info) => {
  const key = `${section}: ${name}`;
  results[key] = { pass: !!ok, info: info === undefined ? '' : typeof info === 'string' ? info : JSON.stringify(info), at: new Date().toISOString() };
  console.log(`${ok ? 'PASS' : 'FAIL'} ${key}${info !== undefined ? '  ' + results[key].info.slice(0, 400) : ''}`);
  writeFileSync(RES_FILE, JSON.stringify(results, null, 1));
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const PHONES = {
  pixel7: { ...pw.devices['Pixel 7'], viewport: { width: 915, height: 412 }, screen: { width: 915, height: 412 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true },
  small: { ...pw.devices['Pixel 7'], viewport: { width: 640, height: 360 }, screen: { width: 640, height: 360 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true },
  tall: { ...pw.devices['Pixel 7'], viewport: { width: 800, height: 360 }, screen: { width: 800, height: 360 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true },
  tablet: { ...pw.devices['Pixel 7'], viewport: { width: 1180, height: 820 }, screen: { width: 1180, height: 820 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true },
};

/** A page with helpers. kind: 'phone' (Pixel 7 landscape) | 'desktop' | a PHONES key. */
async function open(kind, query = '', { fresh = true } = {}) {
  const ctx = kind === 'desktop'
    ? await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 })
    : await browser.newContext(PHONES[kind === 'phone' ? 'pixel7' : kind]);
  const page = await ctx.newPage();
  const errors = [], warnings = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => {
    const t = m.text();
    // SwiftShader driver chatter and the headless autoplay notice are not the game's
    if (/GL Driver Message|GPU stall|AudioContext was not allowed|WebGL: too many errors|Automatic fallback to software WebGL/.test(t)) return;
    if (m.type() === 'error') errors.push(t);
    else if (m.type() === 'warning') warnings.push(t);
  });
  if (fresh) await page.addInitScript(() => { if (!sessionStorage.getItem('qa')) { localStorage.clear(); sessionStorage.setItem('qa', '1'); } });
  await page.addInitScript(() => {
    window.waitGame = (sec) => new Promise((res) => { const t0 = window.hush.time; const id = setInterval(() => { if (window.hush.time - t0 >= sec) { clearInterval(id); res(); } }, 50); });
    // Echo bookkeeping that regen can't blur: what the tools spent and what came back
    window.ecoWatch = () => {
      const e = window.hush.economy;
      if (!e.__w) {
        e.__w = { spent: 0, back: 0 };
        const s = e.spend.bind(e), r = e.refund.bind(e);
        e.spend = (n) => { const ok = s(n); if (ok) e.__w.spent += n; return ok; };
        e.refund = (n) => { e.__w.back += n; r(n); };
      }
      return { spent: e.__w.spent, back: e.__w.back };
    };
    window.proj = (v) => { const c = window.hush.renderer.camera; const p = v.clone().project(c); return { x: (p.x + 1) / 2 * innerWidth, y: (1 - p.y) / 2 * innerHeight, z: p.z }; };
  });
  const touchKind = kind !== 'desktop';
  const q = `quality=${touchKind ? 'phone' : 'high'}&scale=0.4&save=qa${Date.now()}${query ? '&' + query : ''}`;
  const url = BASE + '?' + q;
  const cdp = touchKind ? await ctx.newCDPSession(page) : null;
  const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map((p, i) => ({ x: p[0], y: p[1], id: p[2] ?? i })) });
  const h = {
    ctx, page, errors, warnings, url, touch,
    ev: (fn, arg) => page.evaluate(fn, arg),
    shot: (n) => page.screenshot({ path: `${OUT}/qa_${n}.jpg`, quality: 70, type: 'jpeg' }),
    // a tap sent in one go: SwiftShader takes ~150 ms per CDP event, which would turn a tap into a hold
    async tap(x, y) { await Promise.all([touch('touchStart', [[x, y]]), touch('touchEnd', [])]); await sleep(60); },
    async drag(pts, ms = 16) { await touch('touchStart', [pts[0]]); for (const p of pts.slice(1)) { await touch('touchMove', [p]); await sleep(ms); } await touch('touchEnd', []); },
    async hold(x, y, sec, wiggle = 6) {
      await touch('touchStart', [[x, y]]);
      const t0 = Date.now(); let i = 0;
      while (Date.now() - t0 < sec * 1000) { await touch('touchMove', [[x + Math.sin(i++ / 3) * wiggle, y]]); await sleep(30); }
      await touch('touchEnd', []);
    },
    async two(a0, b0, a1, b1, steps = 30, ms = 16) {
      await touch('touchStart', [[a0[0], a0[1], 0], [b0[0], b0[1], 1]]);
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        await touch('touchMove', [[a0[0] + (a1[0] - a0[0]) * t, a0[1] + (a1[1] - a0[1]) * t, 0], [b0[0] + (b1[0] - b0[0]) * t, b0[1] + (b1[1] - b0[1]) * t, 1]]);
        await sleep(ms);
      }
      await touch('touchEnd', []);
    },
    /** centre of a visible element (null if hidden / missing) */
    box: (sel) => page.evaluate((sel) => {
      const e = [...document.querySelectorAll(sel)].find((x) => { const r = x.getBoundingClientRect(); const s = getComputedStyle(x); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && +s.opacity > 0.05; });
      if (!e) return null;
      const r = e.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height, text: e.textContent.trim() };
    }, sel),
    async press(sel) { const b = await h.box(sel); if (!b) return false; if (touchKind) await h.tap(b.x, b.y); else await page.mouse.click(b.x, b.y); await sleep(150); return true; },
    async fanPick(name) {
      await h.press('.phone .fab');
      await sleep(350);
      const b = await page.evaluate((name) => { const e = [...document.querySelectorAll('.fan .fitem')].find((x) => x.textContent.trim() === name); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }, name);
      if (!b) return false;
      await h.tap(b.x, b.y);
      await sleep(300);
      return true;
    },
    async ready(sel = 'window.hush?.state?.ready && window.hush.beacons?.current') { await page.waitForFunction(sel, null, { timeout: 240000 }); },
    async close() { await ctx.close(); },
  };
  await page.goto(url);
  return h;
}

/** a screen point on editable ground near the group: [x, y] in CSS px (or null) */
const groundPoint = (h, dx = 0, dz = -4) => h.ev(([dx, dz]) => {
  const g = window.hush, c = g.state.centroid().clone();
  const V = c.constructor;
  const p = new V(c.x + dx, 0, c.z + dz);
  p.y = g.world.surfaceY(p.x, p.z, c.y + 20);
  const s = window.proj(p);
  return { x: s.x, y: s.y, p: p.toArray(), editable: g.world.isEditable(p.x, p.z) };
}, [dx, dz]);

/** frame recorder: main-thread JS per frame from the game's profiler */
const recStart = (h) => h.ev(() => window.hush.profiler.start());
const recStop = (h) => h.ev(() => { const f = window.hush.profiler.stop(); const js = f.map((s) => s.js).sort((a, b) => b - a); return { frames: f.length, worst: js.slice(0, 5).map((v) => +v.toFixed(1)), over50: js.filter((v) => v > 50).length, avg: +(js.reduce((a, b) => a + b, 0) / Math.max(1, js.length)).toFixed(2) }; });

/** camera track: per-frame position, rock check, for jump / oscillation / inside-rock analysis */
const camStart = (h) => h.ev(() => {
  const g = window.hush, rig = g.rig, cam = rig.camera;
  if (!window.__camOrig) window.__camOrig = rig.update.bind(rig);
  const f = window.__camOrig;
  window.__cam = [];
  rig.update = (dt) => { const t0 = performance.now(); f(dt); const ms = performance.now() - t0; window.__cam.push([dt, cam.position.x, cam.position.y, cam.position.z, g.world.sdf(cam.position.x, cam.position.y, cam.position.z), rig.yawS, rig.pitchS, rig.distS, rig.focusS.x, rig.focusS.y, rig.focusS.z, rig.armS, g.world.isEditable(cam.position.x, cam.position.z) ? 1 : 0, g.world.isEditable(rig.focusS.x, rig.focusS.z) ? 1 : 0, rig.pitchAdj, ms]); };
});
const camStop = (h) => h.ev((trace) => {
  const a = window.__cam; window.__cam = [];
  if (trace) window.__camTrace = a;
  const revAt = []; let maxMove = 0, maxSpike = 0, minSdf = 99, rev = 0, prevV = null, maxSpeed = 0, worst = null, deep = null;
  for (let i = 1; i < a.length; i++) {
    const [dt, x, y, z, sdf] = a[i];
    // per-frame moves scaled to a 60 fps frame (SwiftShader runs at ~10-15 fps: raw frame moves look 5x jumpier)
    const k60 = 1 / 60 / Math.max(dt, 1 / 120);
    const d = Math.hypot(x - a[i - 1][1], y - a[i - 1][2], z - a[i - 1][3]) * k60;
    if (sdf < minSdf) { minSdf = sdf; deep = a[i].map((v) => +(+v).toFixed(2)); }
    if (d > maxMove) worst = [a[i - 1], a[i]].map((r) => r.map((v) => +(+v).toFixed(2)));
    maxMove = Math.max(maxMove, d);
    maxSpeed = Math.max(maxSpeed, d / Math.max(dt, 1e-3));
    if (i >= 2) {
      const d0 = Math.hypot(a[i - 1][1] - a[i - 2][1], a[i - 1][2] - a[i - 2][2], a[i - 1][3] - a[i - 2][3]) / 60 / Math.max(a[i - 1][0], 1 / 120);
      maxSpike = Math.max(maxSpike, Math.abs(d - d0));
      const v = [x - a[i - 1][1], y - a[i - 1][2], z - a[i - 1][3]];
      // a reversal = both moves visible at 60 fps (> 0.08 m per 60 fps frame, ~5 m/s): wobble, not a slow drift turning
      if (prevV && Math.hypot(...v) * k60 > 0.08 && Math.hypot(...prevV) / 60 / Math.max(a[i - 1][0], 1 / 120) > 0.08 && v[0] * prevV[0] + v[1] * prevV[1] + v[2] * prevV[2] < -0.5 * Math.hypot(...v) * Math.hypot(...prevV)) { rev++; if (revAt.length < 14) revAt.push([i, ...[1, 2, 3, 8, 9, 10, 11, 14].map((k) => +(+a[i][k]).toFixed(2)), +Math.hypot(...v).toFixed(2), +Math.hypot(...prevV).toFixed(2)]); }
      prevV = v;
    } else prevV = [x - a[i - 1][1], y - a[i - 1][2], z - a[i - 1][3]];
  }
  const ms = a.map((r) => r[15]).sort((x, y) => x - y);
  return { frames: a.length, rigMs: { avg: +(ms.reduce((x, y) => x + y, 0) / Math.max(1, ms.length)).toFixed(3), p95: +(ms[Math.floor(ms.length * 0.95)] ?? 0).toFixed(3), max: +(ms[ms.length - 1] ?? 0).toFixed(3) }, maxMove60: +maxMove.toFixed(3), maxSpike60: +maxSpike.toFixed(3), minSdf: +minSdf.toFixed(2), reversals: rev, ...(minSdf < 0 || maxSpike > 0.5 ? { worst, deep } : {}), ...(rev > 3 ? { revAt } : {}) };
}, !!process.env.QA_TRACE);

// =====================================================================================================
// 1. boot, title, tutorial with real gestures, skip
async function boot() {
  section = 'boot';
  for (const kind of ['phone', 'desktop']) {
    const h = await open(kind, 'tutorial');
    const t0 = Date.now();
    const sawLoading = await h.page.waitForFunction(() => { const l = document.querySelector('.loading'); return l && !l.classList.contains('hidden'); }, null, { timeout: 30000 }).then(() => true).catch(() => false);
    await h.page.waitForFunction(() => window.hushUI?.title.visible, null, { timeout: 240000 });
    const loadS = (Date.now() - t0) / 1000;
    await sleep(800);
    await h.shot(`${kind}_title`);
    check(`${kind}: loading screen then title`, sawLoading, { loadS });
    // Begin
    const begin = await h.box('.title-screen .btn.primary, .title-screen .begin, .title-screen .go .btn');
    if (kind === 'phone') await h.tap(begin ? begin.x : 450, begin ? begin.y : 300); else await h.page.keyboard.press('Enter');
    await h.page.waitForFunction(() => window.hush.state.started, null, { timeout: 15000 }).catch(() => {});
    const started = await h.ev(() => ({ started: window.hush.state.started, title: window.hushUI.title.visible }));
    check(`${kind}: Begin starts the journey`, started.started && !started.title, started);
    const lesson = () => h.ev(() => { const t = document.querySelector('.tutorial'); return { shown: t?.classList.contains('show'), n: t?.querySelector('.tp')?.textContent, title: t?.querySelector('.tt')?.textContent }; });
    await h.page.waitForFunction(() => document.querySelector('.tutorial')?.classList.contains('show'), null, { timeout: 20000 }).catch(() => {});
    const l1 = await lesson();
    await h.shot(`${kind}_lesson1`);
    const W = kind === 'phone' ? 915 : 1280, H = kind === 'phone' ? 412 : 720;
    const steps = [];
    const waitLesson = async (n) => h.page.waitForFunction((n) => (document.querySelector('.tutorial .tp')?.textContent || '').includes(`${n} /`) || !document.querySelector('.tutorial')?.classList.contains('show'), n, { timeout: 12000 }).then(() => true).catch(() => false);
    if (kind === 'phone') {
      // 1 look around: twist
      await h.two([W / 2 - 90, H / 2], [W / 2 + 90, H / 2], [W / 2 - 40, H / 2 + 80], [W / 2 + 40, H / 2 - 80], 30);
      steps.push(['twist → lesson 2', await waitLesson(2)]);
      // 2 walkable ground: ⋯ then the button
      await h.press('.phone .pbtn.more'); await sleep(300);
      const wb = await h.page.evaluate(() => { const e = [...document.querySelectorAll('.psheet .shbtn')].find((x) => /Walkable/.test(x.textContent)); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
      await h.tap(wb.x, wb.y);
      steps.push(['walkable ground → lesson 3', await waitLesson(3)]);
      await h.tap(W / 2, H / 2); // close the sheet
      // 3 stop
      await h.press('.phone .pbtn.halt2');
      steps.push(['Stop → lesson 4', await waitLesson(4)]);
      // 4 bridge: tool button, Bridge, two taps, ✓
      await h.ev(() => { window.hush.economy.echo = 200; });
      await h.fanPick('Bridge');
      const a = await groundPoint(h, -3, -2), b = await groundPoint(h, 3, -8);
      await h.tap(a.x, a.y); await sleep(250); await h.tap(b.x, b.y); await sleep(400);
      await h.press('.pconfirm .cbtn.ok');
      steps.push(['Bridge ✓ → lesson 5', await waitLesson(5)]);
      // 5 go
      await h.press('.phone .pbtn.halt2');
      steps.push(['Go → lesson 6', await waitLesson(6)]);
      // 6 lantern
      await h.fanPick('Lantern');
      await h.ev(() => { window.__lp = 0; window.hush.events.on('lantern:place', () => window.__lp++); });
      const c = { x: 560, y: 190 };
      await h.tap(c.x, c.y);
      await sleep(800);
      const fin = await h.ev(() => ({ shown: document.querySelector('.tutorial').classList.contains('show'), done: localStorage.getItem('hushward_tutorial_done'), lanterns: window.__lp }));
      steps.push(['Lantern → lesson complete', !fin.shown && fin.done === '1' && fin.lanterns > 0, { ...fin, tap: [c.x, c.y], echo: await h.ev(() => window.hush.economy.echo) }]);
    } else {
      const m = h.page.mouse;
      await m.move(W / 2, H / 2); await m.down({ button: 'right' });
      for (let i = 1; i <= 20; i++) { await m.move(W / 2 + i * 12, H / 2); await sleep(16); }
      await m.up({ button: 'right' });
      steps.push(['right-drag → lesson 2', await waitLesson(2)]);
      await h.page.keyboard.press('KeyV');
      steps.push(['V → lesson 3', await waitLesson(3)]);
      await h.page.keyboard.press('Space');
      steps.push(['Space → lesson 4', await waitLesson(4)]);
      await h.ev(() => { window.hush.economy.echo = 200; });
      await h.page.keyboard.press('Digit3');
      const a = await groundPoint(h, -3, -2), b = await groundPoint(h, 3, -8);
      await m.move(a.x, a.y); await m.down();
      for (let i = 1; i <= 10; i++) { await m.move(a.x + (b.x - a.x) * i / 10, a.y + (b.y - a.y) * i / 10); await sleep(30); }
      await m.up();
      steps.push(['bridge drag → lesson 5', await waitLesson(5)]);
      await h.page.keyboard.press('Space');
      steps.push(['Space → lesson 6', await waitLesson(6)]);
      await h.page.keyboard.press('Digit6');
      const c = await groundPoint(h, 2, -14);
      await m.click(c.x, c.y);
      await sleep(800);
      const fin = await h.ev(() => ({ shown: document.querySelector('.tutorial').classList.contains('show'), done: localStorage.getItem('hushward_tutorial_done'), lanterns: window.hush.guides.lanterns.length }));
      steps.push(['click lantern → lesson complete', !fin.shown && fin.done === '1' && fin.lanterns > 0, { ...fin, tap: [c.x, c.y], echo: await h.ev(() => window.hush.economy.echo) }]);
    }
    check(`${kind}: lesson 1 shows after Begin`, l1.shown && /1 \//.test(l1.n), l1);
    for (const [n, ok, info] of steps) check(`${kind}: tutorial ${n}`, ok, info);
    check(`${kind}: no console errors`, !h.errors.length, h.errors.slice(0, 3));
    await h.close();
  }
  // skip: tap the card (phone) / K (desktop)
  for (const kind of ['phone', 'desktop']) {
    const h = await open(kind, 'tutorial');
    await h.page.waitForFunction(() => window.hushUI?.title.visible, null, { timeout: 240000 });
    if (kind === 'phone') await h.tap(450, 300); else await h.page.keyboard.press('Enter');
    await h.page.waitForFunction(() => document.querySelector('.tutorial')?.classList.contains('show'), null, { timeout: 20000 }).catch(() => {});
    await sleep(900);
    if (kind === 'phone') await h.press('.tutorial'); else await h.page.keyboard.press('KeyK');
    await sleep(600);
    const s = await h.ev(() => ({ shown: document.querySelector('.tutorial').classList.contains('show'), done: localStorage.getItem('hushward_tutorial_done') }));
    check(`${kind}: skip the lesson`, !s.shown && s.done === '1', s);
    await h.close();
  }
}

// =====================================================================================================
// 2. camera on the phone
async function camera() {
  section = 'camera';
  const h = await open('phone', 'autostart');
  await h.ready();
  await h.ev(() => window.hush.tools.setMoveMode(true));
  await sleep(2500);
  const W = 915, H = 412;
  const rig = () => h.ev(() => { const r = window.hush.rig; return { fx: r.focus.x, fz: r.focus.z, fy: r.focus.y, yaw: r.yaw, pitch: r.pitch, dist: r.distance, following: r.following, sfx: r.focusS.x, sfz: r.focusS.z }; });
  // pan
  await camStart(h);
  let r0 = await rig();
  await h.drag(Array.from({ length: 25 }, (_, i) => [600 - i * 10, 220 + i * 2]), 16);
  await sleep(120);
  let r1 = await rig();
  const panM = Math.hypot(r1.fx - r0.fx, r1.fz - r0.fz);
  check('one-finger pan moves the view, stops following', panM > 2 && !r1.following, { metres: +panM.toFixed(1) });
  // fling: fast last moves → keeps going after release
  await h.drag([[600, 220], ...Array.from({ length: 8 }, (_, i) => [600 - (i + 1) * 28, 220])], 12);
  const atRelease = await rig();
  await sleep(700);
  const glide = await rig();
  const glideM = Math.hypot(glide.fx - atRelease.fx, glide.fz - atRelease.fz);
  await sleep(1500);
  const settle1 = await rig(); await sleep(300); const settle2 = await rig();
  check('fling glides on, then stops', glideM > 1 && Math.hypot(settle2.fx - settle1.fx, settle2.fz - settle1.fz) < 0.05, { glideM: +glideM.toFixed(2) });
  // pinch out → closer
  r0 = await rig();
  await h.two([W / 2 - 50, H / 2], [W / 2 + 50, H / 2], [W / 2 - 170, H / 2], [W / 2 + 170, H / 2], 30);
  await sleep(500);
  r1 = await rig();
  check('pinch out zooms in', r1.dist < r0.dist * 0.8, { from: +r0.dist.toFixed(1), to: +r1.dist.toFixed(1) });
  // pinch in → further
  r0 = r1;
  await h.two([W / 2 - 170, H / 2], [W / 2 + 170, H / 2], [W / 2 - 60, H / 2], [W / 2 + 60, H / 2], 30);
  await sleep(500);
  r1 = await rig();
  check('pinch in zooms out', r1.dist > r0.dist * 1.2, { from: +r0.dist.toFixed(1), to: +r1.dist.toFixed(1) });
  // twist
  r0 = r1;
  await h.two([W / 2 - 100, H / 2], [W / 2 + 100, H / 2], [W / 2 - 70, H / 2 + 70], [W / 2 + 70, H / 2 - 70], 30);
  await sleep(500);
  r1 = await rig();
  check('twist turns the view (little zoom)', Math.abs(r1.yaw - r0.yaw) > 0.4 && Math.abs(r1.dist / r0.dist - 1) < 0.15, { dyaw: +(r1.yaw - r0.yaw).toFixed(2), dzoom: +(r1.dist / r0.dist).toFixed(2) });
  // tilt (two fingers up)
  r0 = r1;
  await h.two([W / 2 - 70, 300], [W / 2 + 70, 300], [W / 2 - 70, 160], [W / 2 + 70, 160], 30);
  await sleep(500);
  r1 = await rig();
  check('two-finger drag tilts', Math.abs(r1.pitch - r0.pitch) > 0.15, { from: +r0.pitch.toFixed(2), to: +r1.pitch.toFixed(2) });
  const feel1 = await camStop(h);
  check('gestures: no jumps or oscillation, camera never in rock', feel1.maxSpike60 < 0.5 && feel1.reversals <= 2 && feel1.minSdf > 0, feel1);
  // double-tap recentre
  await Promise.all([h.touch('touchStart', [[450, 250]]), h.touch('touchEnd', []), h.touch('touchStart', [[452, 251]]), h.touch('touchEnd', [])]);
  await sleep(300);
  check('double-tap follows the group again', (await rig()).following);
  // pan away, then the ◎ button
  await h.drag(Array.from({ length: 20 }, (_, i) => [500 - i * 12, 220]), 16);
  await sleep(400);
  const rcVisible = await h.box('.phone .pbtn.recenter.show');
  await h.press('.phone .pbtn.recenter.show');
  await sleep(300);
  check('recentre button shows when away and follows the group', !!rcVisible && (await rig()).following, { button: !!rcVisible });
  // idle return (Move: 8 s)
  await h.drag(Array.from({ length: 20 }, (_, i) => [500 - i * 12, 220]), 16);
  await sleep(1000);
  const away = (await rig()).following;
  await sleep(9000);
  check('idle 8 s → camera eases back to the group', !away && (await rig()).following);

  // drag across cliffs / ridges: long pans in several directions at a close zoom, low pitch
  await h.ev(() => { const r = window.hush.rig; r.distance = 14; r.pitch = -0.35; });
  await sleep(1500);
  await camStart(h);
  for (let k = 0; k < 6; k++) {
    const ang = k * 1.05;
    const pts = Array.from({ length: 40 }, (_, i) => [W / 2 + Math.cos(ang) * (160 - i * 8), H / 2 + Math.sin(ang) * (120 - i * 6)]);
    await h.drag(pts, 16);
    await sleep(400);
  }
  await sleep(1200);
  const feel2 = await camStop(h);
  await h.shot('camera_cliffs');
  check('dragging over ridges/cliff edges stays smooth, never in rock', feel2.maxSpike60 < 0.5 && feel2.minSdf > 0 && feel2.reversals <= 3, feel2);
  await steepDrag(h, W, H);
  // orbit up close beside a beacon at a low tilt: the cairn never sits between the camera and the view's
  // centre (nor around the camera): it is a camera obstacle, like rock
  const cairn = await h.ev(async () => {
    const g = window.hush, b = g.beacons?.current;
    if (!b) return null;
    const r = g.rig;
    // focus 4 m beside the cairn: for part of the orbit the arm runs straight through it
    r.stopFollowing(); r.focus.copy(b.position).add({ x: 4, y: 0, z: 0 }); r.distance = 10; r.pitch = -0.2;
    await new Promise((res) => setTimeout(res, 2500));
    let minGap = 99;
    const t0 = performance.now(), y0 = r.yaw;
    await new Promise((res) => {
      const f = () => {
        const t = (performance.now() - t0) / 1000;
        r.yaw = y0 + t * 1.1; // one full turn in ~6 s, whatever the frame rate
        const c = r.camera.position, q = r.pivot, p = b.position;
        for (let i = 0; i <= 24; i++) {
          const k = i / 24, x = c.x + (q.x - c.x) * k, y = c.y + (q.y - c.y) * k, z = c.z + (q.z - c.z) * k;
          if (y < p.y || y > p.y + b.camHeight) continue;
          minGap = Math.min(minGap, Math.hypot(x - p.x, z - p.z) - b.camRadius * (1 - 0.5 * (y - p.y) / b.camHeight));
        }
        if (t < 6) requestAnimationFrame(f); else res();
      };
      requestAnimationFrame(f);
    });
    return { minGap: +minGap.toFixed(2) };
  });
  check('orbiting beside a beacon: the cairn never blocks the view or swallows the camera', cairn && cairn.minGap > 0, cairn);
  // a view at rest settles and stays still (the tilt over a hill behind used to cycle up and down)
  await h.ev(() => { const g = window.hush, b = g.beacons?.current, r = g.rig; if (!b) return; r.stopFollowing(); r.focus.copy(b.position); r.distance = 16; r.pitch = -0.4; });
  await sleep(5000);
  await camStart(h);
  await sleep(3000);
  const still = await camStop(h);
  check('a view at rest stays still (no tilt cycling)', still.maxMove60 < 0.03, { maxMove60: still.maxMove60, frames: still.frames });
  // far away, then ◎: the flight back to the group never goes through the mountain
  await h.ev(() => { const r = window.hush.rig, c = window.hush.state.centroid(); r.stopFollowing(); r.focus.set(c.x + 70, c.y, c.z - 70); r.distance = 20; });
  await sleep(3000);
  await camStart(h);
  await h.press('.phone .pbtn.recenter.show');
  await sleep(5000);
  const feel4 = await camStop(h);
  if (process.env.QA_TRACE) writeFileSync(process.env.QA_TRACE + 'recentre.json', JSON.stringify(await h.ev(() => window.__camTrace)));
  check('recentre from far away: the camera rides over the terrain, never through it, no jumps', feel4.minSdf > 0 && feel4.maxSpike60 < 0.6 && (await rig()).following, feel4);
  check('no console errors', !h.errors.length, h.errors.slice(0, 3));
  await h.close();
}


/** the steepest place near the group: drag the camera along it with one finger (cliff snap check) */
async function steepDrag(h, W, H, label = '') {
  // the steepest place near the group: fly the camera along it with one finger
  const steep = await h.ev(() => {
    const g = window.hush, c = g.state.centroid();
    let best = null, bg = 0;
    for (let a = 0; a < 24; a++) for (let d = 6; d < 40; d += 2) {
      const x = c.x + Math.cos(a / 24 * Math.PI * 2) * d, z = c.z + Math.sin(a / 24 * Math.PI * 2) * d;
      if (!g.world.isEditable(x, z)) continue;
      const h0 = g.world.surfaceY(x, z, c.y + 60), h1 = g.world.surfaceY(x + Math.cos(a / 24 * Math.PI * 2) * 2, z + Math.sin(a / 24 * Math.PI * 2) * 2, c.y + 60);
      if (Math.abs(h1 - h0) > bg) { bg = Math.abs(h1 - h0); best = { x, z, a: a / 24 * Math.PI * 2 }; }
    }
    if (!best) return null;
    const r = g.rig;
    r.stopFollowing();
    r.focus.set(best.x - Math.cos(best.a) * 10, c.y, best.z - Math.sin(best.a) * 10);
    // look along the slope direction: forward = (-sin yaw, -cos yaw)
    r.yaw = Math.atan2(-Math.cos(best.a), -Math.sin(best.a));
    r.distance = 16; r.pitch = -0.4;
    return { rise: +bg.toFixed(2), ...best };
  });
  await sleep(2500);
  await camStart(h);
  for (let k = 0; k < 3; k++) { await h.drag(Array.from({ length: 30 }, (_, i) => [W / 2, 120 + i * 7]), 16); await sleep(200); }
  for (let k = 0; k < 3; k++) { await h.drag(Array.from({ length: 30 }, (_, i) => [W / 2, 330 - i * 7]), 16); await sleep(200); }
  await sleep(1200);
  const feel3 = await camStop(h);
  if (process.env.QA_TRACE) writeFileSync(process.env.QA_TRACE + label.replace(/\W+/g, "_") + ".json", JSON.stringify(await h.ev(() => window.__camTrace)));
  await h.shot('camera_steep');
  check('dragging over the steepest edge nearby' + label + ': smooth, never in rock', feel3.maxSpike60 < 0.5 && feel3.minSdf > 0 && feel3.reversals <= 3, { steep, ...feel3 });
  return feel3;
}

// quick: only the cliff drag, on several seeds (SEEDS=a,b,c)
async function cliff() {
  section = 'cliff';
  for (const seed of (process.env.SEEDS || '20261220').split(',')) {
    const h = await open('phone', 'autostart&seed=' + seed);
    await h.ready();
    await h.ev(() => window.hush.tools.setMoveMode(true));
    await sleep(2500);
    await steepDrag(h, 915, 412, ' (seed ' + seed + ')');
    await h.close();
  }
}
// =====================================================================================================
// 3. every tool on the phone
async function tools() {
  section = 'tools';
  const h = await open('phone', 'autostart');
  await h.ready();
  await sleep(2500);
  await h.ev(() => { const g = window.hush; g.state.toggleHalt(); g.rig.distance = 22; g.rig.pitch = -0.7; g.economy.echo = 300; g.economy.add(0); });
  await sleep(2500);
  const sdfAt = (p) => h.ev((p) => window.hush.world.sdf(p[0], p[1], p[2]), p);
  const st = () => h.ev(() => { const w = window.ecoWatch(); return { echo: window.hush.economy.echo, undo: window.hush.tools.undoStack.length, spent: w.spent, back: w.back }; });
  const spentOf = (a, b) => +(b.spent - a.spent - (b.back - a.back)).toFixed(2);
  const brush = async (name, dx, dz, sec = 1.4) => {
    await h.fanPick(name);
    const tp = await groundPoint(h, dx, dz);
    const fingerY = tp.y + 70; // the brush works 70 px above the finger
    const before = await st();
    const sdf0 = await sdfAt(tp.p);
    // watch where the brush points while held
    let cursor = null;
    await h.touch('touchStart', [[tp.x, fingerY]]);
    const t0 = Date.now(); let i = 0;
    while (Date.now() - t0 < sec * 1000) {
      await h.touch('touchMove', [[tp.x + Math.sin(i++ / 3) * 4, fingerY]]);
      if (!cursor && Date.now() - t0 > 400) cursor = await h.ev(() => { const t = window.hush.tools; return { py: t.pointer?.y, label: t.label.visible ? t.label.text : '' }; });
      await sleep(30);
    }
    await h.touch('touchEnd', []);
    await sleep(500);
    const after = await st();
    const sdf1 = await sdfAt(tp.p);
    return { tp, before, after, sdf0, sdf1, cursor, fingerY };
  };
  // Carve
  let r = await brush('Carve', -4, -5);
  await h.shot('tool_carve');
  check('Carve digs where the cursor is (70 px above the finger), spends Echo, live cost', r.sdf1 > r.sdf0 + 0.3 && spentOf(r.before, r.after) > 1 && r.after.undo === r.before.undo + 1 && Math.abs(r.cursor?.py - (r.fingerY - 70)) < 8 && /Echo/.test(r.cursor?.label), { sdf: [+r.sdf0.toFixed(2), +r.sdf1.toFixed(2)], spent: spentOf(r.before, r.after), cursor: r.cursor, finger: r.fingerY });
  // Undo → terrain restored, Echo refunded
  const spent = spentOf(r.before, r.after);
  await h.press('.phone .pbtn.undo');
  await sleep(500);
  const u = await st();
  const sdfU = await sdfAt(r.tp.p);
  check('Undo restores the ground and refunds the Echo', Math.abs(sdfU - r.sdf0) < 0.05 && Math.abs(u.back - r.after.back - spent) < 0.05, { sdf: +sdfU.toFixed(2), refunded: +(u.back - r.after.back).toFixed(2), spent });
  // Raise
  r = await brush('Raise', 4, -5);
  check('Raise builds up ground and spends Echo', r.sdf1 < r.sdf0 - 0.3 && spentOf(r.before, r.after) > 1, { sdf: [+r.sdf0.toFixed(2), +r.sdf1.toFixed(2)], spent: spentOf(r.before, r.after) });
  // Smooth over the raised bump
  const sm = await brush('Smooth', 4, -5, 1.2);
  check('Smooth changes the bump and costs only what moved', spentOf(sm.before, sm.after) > 0 && spentOf(sm.before, sm.after) < 40, { spent: spentOf(sm.before, sm.after) });
  // Flatten: on flat-ish ground, then again on the same spot (nothing left to change → ~no Echo)
  const f1 = await brush('Flatten', 0, -9, 1.2);
  const f2 = await brush('Flatten', 0, -9, 1.2);
  check('Flatten levels; a second pass over flat ground costs ~nothing (pay only for change)', spentOf(f1.before, f1.after) > 0.5 && spentOf(f2.before, f2.after) < Math.max(1.0, spentOf(f1.before, f1.after) * 0.3), { first: spentOf(f1.before, f1.after), second: spentOf(f2.before, f2.after) });
  // a quick tap with a brush changes nothing
  await h.fanPick('Carve');
  const qt = await groundPoint(h, -2, -10);
  const q0 = await st();
  await h.tap(qt.x, qt.y + 70);
  await sleep(400);
  const q1 = await st();
  check('a quick tap with a brush edits nothing', spentOf(q0, q1) === 0 && q1.undo === q0.undo, { spent: spentOf(q0, q1) });
  // second finger cancels a stroke and refunds
  const c0 = await st();
  const cp = await groundPoint(h, -6, -3);
  await h.touch('touchStart', [[cp.x, cp.y + 70, 0]]);
  for (let i = 0; i < 25; i++) { await h.touch('touchMove', [[cp.x + Math.sin(i) * 3, cp.y + 70, 0]]); await sleep(30); }
  const mid = await st();
  await h.touch('touchStart', [[cp.x, cp.y + 70, 0], [cp.x + 150, cp.y + 40, 1]]);
  await sleep(100);
  await h.touch('touchEnd', []);
  await sleep(400);
  const c1 = await st();
  check('a second finger cancels the stroke and refunds it', spentOf(c0, mid) > 0.5 && Math.abs(spentOf(c0, c1)) < 0.05 && c1.undo === c0.undo, { during: spentOf(c0, mid), net: spentOf(c0, c1) });

  // path tools
  // a tunnel goes through a hill: find a nearby 12 m run whose line is mostly inside rock
  const hill = await h.ev(() => {
    const g = window.hush, c = g.state.centroid(), V = c.constructor, TE = g.world.editor.constructor;
    let best = null;
    for (let ai = 0; ai < 24; ai++) for (const d0 of [3, 5, 7]) {
      const ang = ai / 24 * Math.PI * 2, dx = Math.cos(ang), dz = Math.sin(ang);
      const A = new V(c.x + dx * d0, 0, c.z + dz * d0); A.y = g.world.surfaceY(A.x, A.z, c.y + 8);
      const B = new V(A.x + dx * 12, 0, A.z + dz * 12); B.y = g.world.surfaceY(B.x, B.z, A.y + 20);
      if (!g.world.isEditable(B.x, B.z) || Math.abs(A.y - c.y) > 2) continue;
      const E = TE.tunnelEnd(A, B); if (!E) continue;
      let inside = 0;
      for (let i = 1; i < 10; i++) { const t = i / 10; if (g.world.sdf(A.x + (E.x - A.x) * t, A.y + (E.y - A.y) * t + 1.2, A.z + (E.z - A.z) * t) < 0) inside++; }
      if (!best || inside > best.inside) best = { inside, a: [A.x - c.x, A.z - c.z], b: [B.x - c.x, B.z - c.z] };
    }
    if (best) { g.rig.stopFollowing(); g.rig.focus.set(c.x + (best.a[0] + best.b[0]) / 2, c.y, c.z + (best.a[1] + best.b[1]) / 2); g.rig.distance = 26; g.rig.pitch = -0.9; }
    return best;
  });
  await sleep(2500);
  const tunnelAB = hill && hill.inside >= 5 ? [hill.a, hill.b] : [[0, -3], [0, -16]];
  for (const [name, a, b] of [['Tunnel', ...tunnelAB], ['Bridge', [-4, -2], [4, -12]], ['Stairs', [3, -2], [6, -12]]]) {
    if (name === 'Bridge') { await h.ev(() => { const r = window.hush.rig; r.following = true; r.distance = 22; r.pitch = -0.7; }); await sleep(2500); }
    await h.fanPick(name);
    const pa = await groundPoint(h, ...a), pb = await groundPoint(h, ...b);
    await h.tap(pa.x, pa.y); await sleep(250);
    const mid1 = await h.ev(() => ({ a: !!window.hush.tools.pathA, bar: document.querySelector('.pconfirm').classList.contains('show') }));
    await h.tap(pb.x, pb.y); await sleep(400);
    const bar = await h.box('.pconfirm .ctxt');
    const e0 = await st();
    const cost = await h.ev(() => window.hush.tools.pathCost());
    await h.shot(`tool_${name.toLowerCase()}_preview`);
    // ✕ first: nothing built
    await h.press('.pconfirm .cbtn.no');
    const afterNo = { a: await h.ev(() => !!window.hush.tools.pathA), ...(await st()) };
    // again, then ✓
    await h.tap(pa.x, pa.y); await sleep(250); await h.tap(pb.x, pb.y); await sleep(300);
    const u0 = (await st()).undo;
    await h.press('.pconfirm .cbtn.ok');
    await sleep(600);
    const s1 = await st();
    check(`${name}: tap start, tap end, cost shown, ✕ cancels, ✓ builds`, mid1.a && mid1.bar && bar && /Echo/.test(bar.text) && !afterNo.a && spentOf(e0, afterNo) === 0 && s1.undo === u0 + 1 && Math.abs(spentOf(e0, s1) - cost) < 0.05, { bar: bar?.text, cost: +cost.toFixed(1), spent: spentOf(e0, s1) });
    // walkable: a navmesh path along it (after the rebake)
    await sleep(2500);
    const walk = await h.ev(([pa, pb, name]) => {
      const g = window.hush, V = g.rig.focus.constructor;
      const A = new V(...pa), B = new V(...pb);
      if (name === 'Tunnel') { const e = g.world.editor.constructor.tunnelEnd(A, B); if (e) B.set(e.x, e.y, e.z); }
      if (name === 'Stairs') { const e = g.world.editor.constructor.stairsEnd(A, B); if (e) B.set(e.x, e.y, e.z); }
      const ca = g.nav.closestPoint(A), cb = g.nav.closestPoint(B);
      const path = ca && cb ? g.nav.findPath(ca, cb) : [];
      const end = path.length ? path[path.length - 1] : null;
      // navmesh under the whole length (the floor of the bridge / tunnel / stairs)
      let on = 0;
      for (let i = 0; i <= 20; i++) { const x = A.x + (B.x - A.x) * i / 20, z = A.z + (B.z - A.z) * i / 20, y = A.y + (B.y - A.y) * i / 20; const sy = g.world.surfaceY(x, z, y + 1.6); const cp = g.nav.closestPoint(new V(x, sy, z), undefined, { x: 0.5, y: 1.2, z: 0.5 }); if (cp && Math.hypot(cp.x - x, cp.z - z) < 0.6) on++; }
      return { len: path.length, endGap: end ? +Math.hypot(end.x - cb.x, end.z - cb.z).toFixed(2) : null, aSnap: ca ? +ca.distanceTo(A).toFixed(2) : null, bSnap: cb ? +cb.distanceTo(B).toFixed(2) : null, cover: +(on / 21).toFixed(2) };
    }, [pa.p, pb.p, name]);
    await h.shot(`tool_${name.toLowerCase()}_built`);
    if (name === 'Tunnel') walk.hill = hill;
    check(`${name}: the pilgrims' navmesh walks it end to end`, walk.len > 0 && walk.endGap !== null && walk.endGap < 2.5 && walk.aSnap < 2 && walk.bSnap < 2.5 && walk.cover >= 0.85, walk);
  }
  // Lantern: place, route dots, remove (refund)
  await h.fanPick('Lantern');
  const lp = await groundPoint(h, 3, -7);
  const l0 = await st();
  await h.tap(lp.x, lp.y);
  void l0;
  await sleep(1200);
  const lA = { n: await h.ev(() => window.hush.guides.lanterns.length), dots: await h.ev(() => window.hush.pilgrims.guides.root.children.filter((c) => c.visible).length), ...(await st()) };
  await h.shot('tool_lantern');
  const lp2 = await h.ev((p) => { const V = window.hush.rig.focus.constructor; return window.proj(new V(p[0], p[1], p[2])); }, lA.n ? await h.ev(() => window.hush.guides.lanterns[0].toArray()) : lp.p);
  await h.tap(lp2.x, lp2.y);
  await sleep(800);
  const lB = { n: await h.ev(() => window.hush.guides.lanterns.length), ...(await st()) };
  check('Lantern: tap places one (5 Echo), shows the route; tap it again removes it (60% back)', lA.n === 1 && Math.abs(spentOf(l0, lA) - 5) < 0.01 && lA.dots > 1 && lB.n === 0 && Math.abs(lB.back - lA.back - 3) < 0.01, { placed: lA.n, spent: spentOf(l0, lA), dots: lA.dots, removed: lB.n, back: +(lB.back - lA.back).toFixed(2) });
  const dots = await h.ev(() => { const g = window.hush; const w = g.pilgrims; return { routeDots: !!(w.guides.dots ?? w.routeDots ?? w.guides.root) }; });
  void dots;
  // out of Echo
  await h.ev(() => { const g = window.hush; window.__zero = true; g.addSystem({ fixedUpdate() { if (window.__zero) g.economy.echo = 0; } }); g.economy.echo = 0; g.economy.add(0); });
  await sleep(300);
  r = await brush('Carve', -6, -12, 1.0);
  const hint = await h.ev(() => ({ broke: document.querySelectorAll('.fan .fitem.broke').length, low: document.querySelector('.pstatus').classList.contains('low') }));
  check('out of Echo: brushes change nothing, tools show as unaffordable', Math.abs(r.sdf1 - r.sdf0) < 0.05 && hint.broke >= 6 && hint.low, { sdf: [r.sdf0, r.sdf1], ...hint });
  await h.fanPick('Bridge');
  const oa = await groundPoint(h, -4, -2), ob = await groundPoint(h, 4, -12);
  await h.tap(oa.x, oa.y); await sleep(250); await h.tap(ob.x, ob.y); await sleep(400);
  const ok = await h.ev(() => ({ disabled: document.querySelector('.pconfirm .cbtn.ok').disabled, txt: document.querySelector('.pconfirm .ctxt').textContent }));
  check('out of Echo: the ✓ is disabled and says "not enough"', ok.disabled && /not enough/.test(ok.txt), ok);
  await h.press('.pconfirm .cbtn.no');
  await h.ev(() => { window.__zero = false; });
  check('no console errors', !h.errors.length, h.errors.slice(0, 3));
  await h.close();
}

// =====================================================================================================
// 4. wizards (pilgrims)
async function wizards() {
  section = 'wizards';
  const h = await open('phone', 'autostart');
  await h.ready();
  await sleep(1500);
  await h.ev(() => {
    const g = window.hush;
    const w = (window.__w = { below: 0, nan: 0, samples: 0 });
    g.addSystem({ fixedUpdate() {
      w.samples++;
      for (const p of g.pilgrims.alive()) {
        const q = p.position;
        if (!Number.isFinite(q.x + q.y + q.z)) w.nan++;
        else if (g.world.isEditable(q.x, q.z) && g.world.sdf(q.x, q.y + 1.0, q.z) < -0.5) w.below++;
      }
    } });
  });
  // speed 3× through the ⋯ sheet
  const setSpeed = async (label) => {
    await h.press('.phone .pbtn.more'); await sleep(250);
    const b = await h.page.evaluate((l) => { const e = [...document.querySelectorAll('.psheet .shbtn')].find((x) => x.textContent.trim() === l); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }, label);
    await h.tap(b.x, b.y); await sleep(200);
    await h.tap(450, 380); await sleep(200);
    return h.ev(() => window.hush.timeScale);
  };
  const d0 = await h.ev(() => { const g = window.hush; const b = g.beacons.current.position; return g.pilgrims.alive().filter((p) => !p.stray).map((p) => Math.hypot(p.position.x - b.x, p.position.z - b.z)); });
  const t3 = await setSpeed('3×');
  // echo per real second at 3x vs 1x; camera eases in real time
  // per game second (SwiftShader can't run 3× in real time: the fixed step caps at 5 per frame)
  const echoRate = async () => h.ev(async () => { const g = window.hush; g.economy.echo = 20; const e0 = g.economy.echo, t0 = g.time; await new Promise((r) => setTimeout(r, 2500)); return { perGameS: (g.economy.echo - e0) / (g.time - t0), ts: g.timeScale }; });
  const camEase = async () => h.ev(async () => { const r = window.hush.rig; r.stopFollowing(); r.yaw += 1; const y0 = r.yawS, target = r.yaw; const t0 = performance.now(); while (Math.abs(r.yawS - target) > 0.05 && performance.now() - t0 < 5000) await new Promise((q) => setTimeout(q, 16)); r.following = true; return (performance.now() - t0) / 1000; void y0; });
  const e3 = await echoRate();
  const c3 = await camEase();
  const music3 = await h.ev(() => { const d = window.hushUI.audio.music; return d.players.map((p) => p.el.playbackRate); });
  await h.ev(() => window.waitGame(25));
  const d1 = await h.ev(() => { const g = window.hush; const b = g.beacons.current.position; return g.pilgrims.alive().filter((p) => !p.stray).map((p) => Math.hypot(p.position.x - b.x, p.position.z - b.z)); });
  await h.shot('wizards_walking');
  const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  check('3× speed through the ⋯ sheet', t3 === 3, { timeScale: t3 });
  check('the group walks toward the beacon', avg(d1) < avg(d0) - 5, { from: +avg(d0).toFixed(1), to: +avg(d1).toFixed(1) });
  const t1 = await setSpeed('1×');
  const e1 = await echoRate();
  const c1 = await camEase();
  check('Echo regen is per game second (so 3× game speed = 3× game seconds per second = 9× Echo/s)', Math.abs(e3.perGameS - 0.9 * 3) < 0.1 && Math.abs(e1.perGameS - 0.9) < 0.05, { at3x: e3, at1x: e1, timeScale: t1 });
  check('camera and music run in real time at 3×', Math.abs(c3 - c1) < 0.35 && music3.every((r) => r === 1), { ease3: +c3.toFixed(2), ease1: +c1.toFixed(2), musicRate: music3 });
  // Stop / Go
  await h.press('.phone .pbtn.halt2');
  const p0 = await h.ev(() => window.hush.pilgrims.alive().map((p) => p.position.toArray()));
  await h.ev(() => window.waitGame(3));
  const p1 = await h.ev(() => window.hush.pilgrims.alive().map((p) => p.position.toArray()));
  const movedHalted = Math.max(...p0.map((a, i) => Math.hypot(a[0] - p1[i][0], a[2] - p1[i][2])));
  const lab = await h.box('.phone .pbtn.halt2');
  await h.press('.phone .pbtn.halt2');
  await h.ev(() => window.waitGame(3));
  const p2 = await h.ev(() => window.hush.pilgrims.alive().map((p) => p.position.toArray()));
  const movedGo = Math.max(...p1.map((a, i) => Math.hypot(a[0] - p2[i][0], a[2] - p2[i][2])));
  check('Stop halts the group (button says Go), Go sends them on', movedHalted < 0.6 && /Go/.test(lab.text) && movedGo > 1, { movedHalted: +movedHalted.toFixed(2), movedGo: +movedGo.toFixed(2), label: lab.text });
  // tap a pilgrim (Move mode) → the camera follows it
  await h.ev(() => window.hush.tools.setMoveMode(true));
  await sleep(300);
  const pp = await h.ev(() => { const g = window.hush; const p = g.pilgrims.alive()[0]; const s = window.proj(p.renderPos ?? p.position); const s2 = window.proj((p.renderPos ?? p.position).clone().setY(p.position.y + 1)); return { x: s.x, y: (s.y + s2.y) / 2, name: p.name }; });
  await h.tap(pp.x, pp.y);
  await sleep(500);
  const fol = await h.ev(() => ({ followed: window.hush.pilgrims.followed?.name ?? null, target: !!window.hush.rig.followTarget }));
  check('tap a wizard → the camera follows them', fol.followed === pp.name && fol.target, { tapped: pp.name, ...fol });
  await Promise.all([h.touch('touchStart', [[450, 250]]), h.touch('touchEnd', []), h.touch('touchStart', [[451, 251]]), h.touch('touchEnd', [])]); await sleep(300);
  // walkable-ground view
  await h.press('.phone .pbtn.more'); await sleep(250);
  const wb = await h.page.evaluate(() => { const e = [...document.querySelectorAll('.psheet .shbtn')].find((x) => /Walkable/.test(x.textContent)); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  await h.tap(wb.x, wb.y); await sleep(1500);
  const wv = await h.ev(() => {
    const g = window.hush, w = g.walkView;
    // does the green overlay lie on the ground? (vertex height vs the terrain surface under it)
    let n = 0, near = 0, tris = 0;
    for (const m of w.root.children) {
      const pos = m.geometry.attributes.position; if (!pos || !m.geometry.attributes.rim) continue;
      tris += pos.count / 3;
      for (let i = 0; i < pos.count; i += 7) { const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i); if (!g.world.isEditable(x, z)) continue; const sy = g.world.surfaceY(x, z, y + 1.5); n++; if (Math.abs(y - sy) < 0.6) near++; }
    }
    return { on: w.on, visible: w.root.visible, meshes: w.root.children.length, tris, onGround: +(near / Math.max(1, n)).toFixed(3), samples: n };
  });
  await h.shot('wizards_walkview');
  await h.tap(wb.x, wb.y); await sleep(300);
  const wvOff = await h.ev(() => window.hush.walkView.on);
  await h.tap(450, 380);
  check('walkable-ground view toggles on (drawn) and off', wv.on && wv.visible && wv.meshes > 0 && !wvOff, { ...wv, off: !wvOff });
  check('walkable-ground view lies on the terrain (≥ 90 % of its vertices within 0.6 m)', wv.onGround >= 0.9, wv);
  // "!" refuse the Hush: raise the Hush right under them, the only way leads down into it
  const refuse = await h.ev(async () => {
    const g = window.hush; const ps = g.pilgrims.alive(); const c = g.pilgrims.centroid();
    g.guides.clear();
    // a walkable spot well below them; a guide lantern there and the Hush just under it: the way leads down into it
    const low = g.nav.reachableSpots(c).filter((s) => s.y < c.y - 5 && Math.hypot(s.x - c.x, s.z - c.z) < 40).sort((a, b2) => a.y - b2.y)[0];
    if (!low) return { marks: '', none: true };
    g.economy.echo = 100; g.guides.place(low);
    g.hush.setLevel(low.y - 1.0); g.hush.rate = 0;
    const b = g.beacons.current.position.clone();
    for (let i = 0; i < 40; i++) { await window.waitGame(0.25); if (ps.some((p) => p.stuck && p.mark === '!')) break; }
    const marks = ps.map((p) => p.stuck ? p.mark : '').join('');
    g.hush.setLevel(c.y - 26); g.hush.rate = 0.045; g.guides.clear();
    return { marks, lowY: +low.y.toFixed(1), alive: g.pilgrims.alive().length, beaconY: +b.y.toFixed(1), groupY: +c.y.toFixed(1) };
  });
  check('a way that leads into the Hush: "!" (refuse)', /!/.test(refuse.marks), refuse);
  // stuck "?": dig a deep moat around the group
  const moat = await h.ev(async () => {
    const g = window.hush; const ps = g.pilgrims.alive();
    g.state.halted || g.state.toggleHalt();
    const c = g.pilgrims.centroid();
    for (const p of ps) p.position.set(c.x + (Math.random() - 0.5) * 2, g.world.surfaceY(c.x, c.z, c.y + 10) + 0.1, c.z + (Math.random() - 0.5) * 2);
    for (let a = 0; a < 40; a++) {
      const x = c.x + Math.cos(a / 40 * Math.PI * 2) * 7, z = c.z + Math.sin(a / 40 * Math.PI * 2) * 7;
      for (let d = 0; d < 6; d++) g.world.editor.sphere({ x, y: c.y - d * 1.5, z }, 2.2, 'remove');
    }
    g.state.toggleHalt();
    for (let i = 0; i < 80; i++) { await window.waitGame(0.25); if (ps.filter((p) => p.stuck).length * 2 >= ps.length) break; }
    return { stuck: ps.filter((p) => p.stuck).length, marks: ps.map((p) => p.stuck ? p.mark : '').join(''), n: ps.length, c: c.toArray() };
  });
  await h.ev(() => { const r = window.hush.rig; r.following = true; r.distance = 26; });
  await sleep(1500);
  const qMark = await h.ev(() => [...document.querySelectorAll('.pmark, .mark, .wlabel')].filter((e) => /\?/.test(e.textContent) && e.getBoundingClientRect().width > 0).length);
  await h.shot('wizards_stuck');
  check('cut off by a moat: they wait, "?" shown', moat.stuck * 2 >= moat.n && /\?/.test(moat.marks), { ...moat, domMarks: qMark });
  // bury one under Raise → unburied
  const bury = await h.ev(async () => {
    const g = window.hush; const p = g.pilgrims.alive()[0]; const q = p.position.clone();
    g.world.editor.sphere({ x: q.x, y: q.y + 1, z: q.z }, 3, 'add');
    await window.waitGame(1);
    return { sdfChest: +g.world.sdf(p.position.x, p.position.y + 1.0, p.position.z).toFixed(2), rise: +(p.position.y - q.y).toFixed(2) };
  });
  check('buried under Raise: the wizard climbs out on top', bury.sdfChest > 0, bury);
  const watch = await h.ev(() => window.__w);
  check('never fell through the terrain / NaN', watch.below === 0 && watch.nan === 0, watch);
  check('no console errors', !h.errors.length, h.errors.slice(0, 3));
  await h.close();
}

// =====================================================================================================
// 5. beacons: walk to the first, then force through to the Crown
async function beacons() {
  section = 'beacons';
  const h = await open('phone', 'autostart');
  await h.ready();
  await h.ev(() => { window.hushUI.speed.set(2); window.__evs = []; for (const t of ['beacon:lit', 'beacon:next', 'region:changed', 'story', 'game:over', 'run:checkpoint']) window.hush.events.on(t, (p) => window.__evs.push({ t, i: p?.index, k: p?.kind, name: p?.name, text: p?.text, v: p?.victory, card: p?.card, time: window.hush.time })); });
  const t0 = await h.ev(() => window.hush.time);
  // first cairn reachable without help (game time, 3x)
  const first = await h.ev(async () => {
    const g = window.hush;
    for (let i = 0; i < 400; i++) { await window.waitGame(1); if (g.state.beaconsLit >= 1 || g.state.gameOver) break; }
    return { lit: g.state.beaconsLit, alive: g.pilgrims.alive().length, t: g.time };
  });
  await h.shot('beacon_first');
  check('the first cairn is reached and lit without help', first.lit >= 1, { ...first, gameSeconds: +(first.t - t0).toFixed(0) });
  // singing → next beacon
  await h.page.waitForFunction(() => window.hush.beacons.list.length >= 2 && !window.hush.beacons.current.lit, null, { timeout: 60000 }).catch(() => {});
  const nx = await h.ev(() => ({ list: window.hush.beacons.list.length, cur: window.hush.beacons.current.index, evs: window.__evs.map((e) => e.t + (e.i ?? '')) }));
  check('after the singing the next beacon wakes', nx.list >= 2 && nx.cur === 1, nx);
  // force the group onto each beacon up to the Crown
  const kinds = [];
  for (let i = 1; i <= 8; i++) {
    const r = await h.ev(async (i) => {
      const g = window.hush;
      for (let k = 0; k < 80 && !(g.beacons.current && g.beacons.current.index === i && !g.beacons.current.lit); k++) await window.waitGame(0.5);
      const b = g.beacons.current;
      if (!b || b.index !== i) return { i, missing: true, cur: b?.index };
      const kind = b.kind;
      for (const p of g.pilgrims.alive()) if (!p.stray) p.position.set(b.position.x + (Math.random() - 0.5) * 2, b.position.y + 0.5, b.position.z + 1.5 + Math.random());
      for (let k = 0; k < 60 && !b.lit; k++) await window.waitGame(0.25);
      return { i, kind, lit: b.lit, region: g.state.region };
    }, i);
    kinds.push(r);
    if (i === 3 || i === 6) { await sleep(1200); await h.shot(`beacon_region_${i}`); }
    if (r.missing) break;
  }
  await h.ev(async () => { for (let i = 0; i < 80 && !window.hush.state.gameOver; i++) await window.waitGame(0.25); });
  await sleep(1500);
  const evs = await h.ev(() => window.__evs);
  const over = await h.ev(() => ({ victory: window.hush.state.victory, over: window.hush.state.gameOver, screen: !document.querySelector('.over')?.classList.contains('hidden'), text: document.querySelector('.over')?.textContent.slice(0, 120) }));
  await h.shot('beacon_victory');
  check('beacon kinds: every third is special (Deep Bell / Gathering Fire), the 9th is the Crown', kinds.length === 8 && kinds.every((k) => k.lit) && kinds[1].kind !== 0 && kinds[4].kind !== 0 && kinds[7].kind === 3, kinds.map((k) => `${k.i}:${k.kind}${k.lit ? '' : '(unlit)'}`).join(' '));
  const regions = evs.filter((e) => e.t === 'region:changed');
  const regionCardSeen = await h.ev(() => document.querySelectorAll('.regioncard').length);
  check('region changes (Pale Steps, Silent Crown) with their card', regions.length >= 2 && regions.some((r) => /Pale/.test(r.name)) && regions.some((r) => /Crown/.test(r.name)), { regions: regions.map((r) => r.name), cardsInDom: regionCardSeen });
  check('story lines appear along the way', evs.filter((e) => e.t === 'story').length >= 3, { n: evs.filter((e) => e.t === 'story').length, first: evs.find((e) => e.t === 'story')?.text });
  check('the Crown → victory screen', over.victory && over.over && over.screen, over);
  // endless: tap "Keep climbing"
  await h.press('.over [data-act="continue"]');
  await sleep(1500);
  const endless = await h.ev(() => ({ over: window.hush.state.gameOver, screen: !document.querySelector('.over')?.classList.contains('hidden'), rate: window.hush.hush.rate, beacons: window.hush.beacons.list.length }));
  await h.ev(() => window.waitGame(12));
  const endless2 = await h.ev(() => ({ cur: window.hush.beacons.current?.index, lit: window.hush.beacons.current?.lit }));
  check('Keep climbing → endless mode, a new beacon beyond the Crown', !endless.over && !endless.screen && endless.rate > 0 && endless2.cur >= 9, { ...endless, ...endless2 });
  check('no console errors', !h.errors.length, h.errors.slice(0, 3));
  await h.close();
}

// =====================================================================================================
// 6. dangers
async function dangers() {
  section = 'dangers';
  const h = await open('phone', 'autostart');
  await h.ready();
  // the group waits at the camp: a lit beacon's light would drive the test shades off before the stroke
  await h.ev(() => { const st = window.hush.state; if (!st.halted) st.toggleHalt(); });
  await sleep(2000);
  // Hush rises
  const hr = await h.ev(async () => { const g = window.hush; const a = g.hushLevel; await window.waitGame(6); return { from: a, to: g.hushLevel }; });
  check('the Hush rises', hr.to > hr.from, hr);
  // surge: warning, swell, sink back partway
  const surge = await h.ev(async () => {
    const g = window.hush, d = g.dangers; const msgs = [];
    const off = g.events.on('hud:message', (m) => msgs.push(m.text));
    g.state.beaconsLit = Math.max(1, g.state.beaconsLit); // surges start after the first beacon
    const base = g.hushLevel; d.nextSurge = 0.1;
    let peak = base;
    for (let i = 0; i < 60; i++) { await window.waitGame(0.5); peak = Math.max(peak, g.hushLevel); }
    off();
    return { base: +base.toFixed(2), peak: +peak.toFixed(2), end: +g.hushLevel.toFixed(2), warned: msgs.some((m) => /gathers/i.test(m)) };
  });
  check('Hush surge: warning, swell of several metres, then sinks back partway', surge.warned && surge.peak > surge.base + 4 && surge.end < surge.peak - 2, surge);
  // shades: carve under one with a real touch stroke (tool picked first, so the shade has no time to wander)
  await h.ev(() => { const g = window.hush; g.state.halted || g.state.toggleHalt(); g.economy.echo = 200; const c = g.pilgrims.centroid(); g.rig.stopFollowing(); g.rig.focus.set(c.x + 9, c.y, c.z - 6); g.rig.distance = 16; g.rig.pitch = -0.8; });
  await h.fanPick('Carve');
  await sleep(1500);
  const sh = await h.ev(async () => {
    const g = window.hush; const c = g.pilgrims.centroid();
    const at = c.clone().add({ x: 9, y: 0, z: -6 }); at.y = g.world.surfaceY(at.x, at.z, c.y + 10);
    const s = g.shades.spawn(at);
    window.__dbg = [];
    g.world.onEdited(() => { const hh = g.tools.hit?.point; window.__dbg.push([g.tools.tool, hh ? +hh.distanceTo(s.position).toFixed(2) : null, s.dying, +s.position.y.toFixed(1), hh ? +hh.y.toFixed(1) : null]); });
    await window.waitGame(0.1);
    const p = window.proj(s.position);
    return { n: g.shades.count(), x: p.x, y: p.y, crushed: g.state.shadesCrushed, undo: g.tools.undoStack.length };
  });
  await h.hold(sh.x, sh.y + 70, 0.9, 3);
  await sleep(600);
  const sh2 = await h.ev(() => ({ crushed: window.hush.state.shadesCrushed, dying: window.hush.shades.list.filter((s) => s.dying).length, undo: window.hush.tools.undoStack.length, dbg: window.__dbg.slice(0, 6) }));
  await h.shot('danger_shade');
  check('a shade crawls up; a Carve stroke right under it throws it off', sh.n >= 1 && sh2.crushed > sh.crushed, { before: sh, after: sh2 });
  // cracked ledge: Raise (touch) on it shores it up
  await h.fanPick('Raise');
  const ledge = await h.ev(async () => {
    const g = window.hush; const c = g.pilgrims.centroid().clone().add({ x: 9, y: 0, z: -6 });
    c.y = g.world.surfaceY(c.x, c.z, c.y + 10);
    g.dangers.makeLedge(c);
    await window.waitGame(0.1);
    const p = window.proj(c);
    return { n: g.dangers.ledges.length, x: p.x, y: p.y, undo: g.tools.undoStack.length };
  });
  await h.hold(ledge.x, ledge.y + 70, 1.0, 3);
  await sleep(1000);
  const ledge2 = await h.ev(() => ({ n: window.hush.dangers.ledges.filter((l) => l.shrink < 0).length, undo: window.hush.tools.undoStack.length }));
  check('a cracked ledge: Raise on it shores it up', ledge2.n === ledge.n - 1, { before: ledge, after: ledge2 });
  // avalanche: many edits (Pale Steps) never start one; the timer does
  const av = await h.ev(async () => {
    const g = window.hush, d = g.dangers; g.state.regionIndex = 1; d.nextAvalanche = 1000;
    const n0 = g.boulders.list.length; const c = g.pilgrims.centroid();
    for (let i = 0; i < 20; i++) g.world.editor.sphere({ x: c.x + 6, y: c.y - 1, z: c.z - 8 + i * 0.3 }, 2.5, 'remove', 0.4);
    await window.waitGame(2);
    const n1 = g.boulders.list.length; const msgs = [];
    const off = g.events.on('hud:message', (m) => msgs.push(m.text));
    d.nextAvalanche = 0.1;
    await window.waitGame(6);
    off();
    return { before: n0, afterEdits: n1, afterTimer: g.boulders.list.length, warned: msgs.some((m) => /groans/i.test(m)) };
  });
  await h.shot('danger_avalanche');
  check('avalanches: never from edits, only the timer ("The mountain groans…")', av.afterEdits === av.before && av.afterTimer > av.before && av.warned, av);
  // boulders crush shades
  const crush = await h.ev(async () => {
    const g = window.hush; const b = g.boulders.list.find((x) => x.state !== 'frozen') ?? g.boulders.list[0];
    if (!b) return { none: true };
    const s = g.shades.spawn(b.obj.position.clone());
    const c0 = g.state.shadesCrushed;
    await window.waitGame(1.5);
    return { crushed: g.state.shadesCrushed - c0, dying: s.dying, state: b.state };
  });
  check('a rolling boulder crushes a shade', crush.crushed >= 1 || crush.dying, crush);
  // blizzard, gusts, lightning
  const storm = await h.ev(async () => {
    const g = window.hush, d = g.dangers; g.state.regionIndex = 2; g.state.halted && g.state.toggleHalt();
    const fog0 = g.renderer.fog.density;
    d.stormTarget = 1; d.storm = 1; d.stormT = 9999; d.nextGust = 0.5; d.nextBolt = 1;
    await window.waitGame(3);
    const r = { fog0, fog1: g.renderer.fog.density, gusts: d.gusts, strikes: d.strikes, speed: d.speedFactor(), echo: d.echoFactor(), snow: g.weather.snow.visible };
    return r;
  });
  await h.shot('danger_storm');
  await h.ev(() => { const d = window.hush.dangers; d.stormTarget = 0; d.storm = 0; d.stormT = 0; window.hush.state.regionIndex = 0; });
  check('blizzard: thick fog, slower walking, half Echo; gusts and lightning strike', storm.fog1 > storm.fog0 * 2 && storm.gusts >= 1 && storm.strikes >= 1 && storm.speed < 1 && storm.echo < 1, storm);
  // shrine: a pilgrim touching it gives +40 Echo
  const shrine = await h.ev(async () => {
    const g = window.hush; const s = g.shrines.list?.[0] ?? g.shrines.shrines?.[0];
    if (!s) return { none: true, keys: Object.keys(g.shrines) };
    const pos = s.position ?? s.pos ?? s.obj?.position;
    const e0 = g.economy.echo = 50;
    const p = g.pilgrims.alive()[0]; p.position.set(pos.x + 0.5, pos.y, pos.z + 0.5);
    await window.waitGame(1.5);
    return { gain: +(g.economy.echo - e0).toFixed(1) };
  });
  check('an Echo shrine touched by a pilgrim: +40 Echo', shrine.gain >= 35, shrine);
  check('no console errors', !h.errors.length, h.errors.slice(0, 3));
  await h.close();
}

// =====================================================================================================
// 7. lose
async function lose() {
  section = 'lose';
  const h = await open('phone', 'autostart');
  await h.ready();
  await sleep(1500);
  await h.ev(async () => { for (const p of window.hush.pilgrims.alive()) p.quiet('test'); await window.waitGame(0.5); });
  await sleep(1500);
  const o = await h.ev(() => ({ over: window.hush.state.gameOver, victory: window.hush.state.victory, screen: !document.querySelector('.over')?.classList.contains('hidden'), text: document.querySelector('.over')?.textContent.slice(0, 100) }));
  await h.shot('lose_gameover');
  check('all lanterns quiet → game over screen', o.over && !o.victory && o.screen, o);
  const nav = h.page.waitForNavigation({ timeout: 30000 }).catch(() => null);
  await h.press('.over [data-act="restart"]');
  await nav;
  await h.ready();
  await sleep(1500);
  const r = await h.ev(() => ({ over: window.hush.state.gameOver, alive: window.hush.pilgrims.alive().length, title: window.hushUI.title.visible, started: window.hush.state.started }));
  check('Begin again → a fresh run', !r.over && r.alive >= 6 && (r.title || r.started), r);
  check('no console errors', !h.errors.length, h.errors.slice(0, 3));
  await h.close();
}

// =====================================================================================================
// 8. save & continue
async function save() {
  section = 'save';
  const h = await open('phone', '');
  await h.page.waitForFunction(() => window.hushUI?.title.visible, null, { timeout: 240000 });
  await h.tap(450, 300);
  await h.ready('window.hush?.state?.started && window.hush.beacons?.current');
  await h.ev(() => window.hushUI.speed.set(2));
  // carve a mark and place a lantern (both should come back), then light the first beacon by walking
  const mark = await h.ev(async () => {
    const g = window.hush; const c = g.pilgrims.centroid();
    const p = { x: c.x - 7, y: g.world.surfaceY(c.x - 7, c.z + 4, c.y + 10), z: c.z + 4 };
    g.world.editor.sphere(p, 2.5, 'remove');
    return [p.x, p.y, p.z, g.world.sdf(p.x, p.y, p.z)];
  });
  const lit = await h.ev(async () => {
    const g = window.hush; const b = g.beacons.current.position;
    for (const p of g.pilgrims.alive()) if (!p.stray) p.position.set(b.x + (Math.random() - 0.5) * 2, b.y + 0.5, b.z + 1.5);
    for (let i = 0; i < 80 && g.state.beaconsLit < 1; i++) await window.waitGame(0.25);
    for (let i = 0; i < 80 && !(g.beacons.list.length >= 2 && !g.beacons.current.lit); i++) await window.waitGame(0.25);
    await new Promise((r) => setTimeout(r, 2500));
    return { lit: g.state.beaconsLit, save: localStorage.getItem('hushward_save') };
  });
  const saved = JSON.parse(lit.save || 'null');
  check('checkpoint written after the beacon (with the run)', !!saved && saved.lit === 1 && !!saved.run, { lit: lit.lit, hasRun: !!saved?.run, pilgrims: saved?.pilgrims?.length });
  const before = await h.ev(() => ({ beacons: window.hush.beacons.list.map((b) => [b.index, b.lit, b.position.toArray().map((v) => +v.toFixed(1))]), pilgrims: window.hush.pilgrims.alive().filter((p) => !p.stray).map((p) => p.name).sort(), echo: +window.hush.economy.echo.toFixed(0) }));
  await h.ev(() => window.hush.world.persistence.flush());
  await sleep(1000);
  // reload the page like a player coming back
  await h.page.goto(h.url.replace(/&?autostart/, ''));
  await h.page.waitForFunction(() => window.hushUI?.title.visible, null, { timeout: 240000 });
  const cbtn = await h.box('.title-screen .continue');
  await h.shot('save_title_continue');
  check('title shows Continue with the summary', !!cbtn && /beacon 1/.test(cbtn.text), cbtn?.text);
  const nav = h.page.waitForURL(/continue=1/, { timeout: 30000 }).catch(() => null);
  if (cbtn) await h.tap(cbtn.x, cbtn.y);
  await nav;
  await h.ready('window.hush?.state?.ready && window.hush.state.started');
  await sleep(2500);
  const after = await h.ev((m) => ({
    beacons: window.hush.beacons.list.map((b) => [b.index, b.lit, b.position.toArray().map((v) => +v.toFixed(1))]),
    pilgrims: window.hush.pilgrims.alive().filter((p) => !p.stray).map((p) => p.name).sort(),
    echo: +window.hush.economy.echo.toFixed(0), sdf: window.hush.world.sdf(m[0], m[1], m[2]), title: window.hushUI.title.visible,
  }), mark);
  await h.shot('save_continued');
  check('Continue: same beacons', JSON.stringify(after.beacons) === JSON.stringify(before.beacons), { before: before.beacons, after: after.beacons });
  check('Continue: same wizards (no duplicates)', JSON.stringify(after.pilgrims) === JSON.stringify(before.pilgrims), { before: before.pilgrims, after: after.pilgrims });
  check('Continue: Echo restored', Math.abs(after.echo - saved.echo) < 8, { saved: +saved.echo.toFixed(0), after: after.echo });
  check('Continue: terrain edits restored', Math.abs(after.sdf - mark[3]) < 0.1, { saved: +mark[3].toFixed(2), after: +after.sdf.toFixed(2) });
  check('no console errors', !h.errors.length, h.errors.slice(0, 3));
  await h.close();
}

// =====================================================================================================
// 9. pause menu
async function pause() {
  section = 'pause';
  const h = await open('phone', 'autostart');
  await h.ready();
  await sleep(1500);
  await h.press('.phone .pbtn.more'); await sleep(250);
  const mb = await h.page.evaluate(() => { const e = [...document.querySelectorAll('.psheet .shbtn')].find((x) => x.textContent.trim() === 'Menu'); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  await h.tap(mb.x, mb.y); await sleep(500);
  const p0 = await h.ev(() => ({ open: window.hushUI.pause.visible, paused: window.hush.paused }));
  check('⋯ → Menu opens the pause menu (game paused)', p0.open && p0.paused, p0);
  const tabs = await h.ev(() => [...document.querySelectorAll('.pause .ptabs .tab')].map((t) => t.textContent));
  const tabRes = [];
  for (let i = 0; i < tabs.length; i++) {
    const b = await h.ev((i) => { const r = document.querySelectorAll('.pause .ptabs .tab')[i].getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }, i);
    await h.tap(b.x, b.y); await sleep(300);
    const s = await h.ev(() => { const p = document.querySelector('.pause .page.on'); return { tab: window.hushUI.pause.tab, h: p.scrollHeight, text: p.textContent.length }; });
    await h.shot(`pause_tab${i}`);
    tabRes.push(s.tab === i && s.text > 20);
  }
  check('every tab opens (How to play, Controls, Settings, Experimental)', tabRes.every(Boolean) && tabs.length === 4, tabs);
  // settings: open the Settings tab and use each control
  const tb = await h.ev(() => { const r = document.querySelectorAll('.pause .ptabs .tab')[2].getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  await h.tap(tb.x, tb.y); await sleep(300);
  const rowBtn = (title) => h.ev((title) => { const row = [...document.querySelectorAll('.pause .page.on .srow')].find((r) => r.querySelector('.sh').textContent === title); const b = row.querySelector('button, input'); b.scrollIntoView({ block: 'center' }); const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, l: r.left }; }, title);
  let b = await rowBtn('Graphics'); await h.tap(b.x, b.y); await sleep(200);
  b = await rowBtn('Difficulty'); await h.tap(b.x, b.y); await sleep(200);
  const diff = await h.ev(() => ({ st: window.hush.state.difficulty }));
  // sliders: drag the thumb to the left part of each
  const slide = async (title, frac) => { const s = await rowBtn(title); const x0 = s.l + 4, x1 = s.l + s.w * frac; await h.drag([[s.x, s.y], ...Array.from({ length: 12 }, (_, i) => [s.x + (x1 - s.x) * (i + 1) / 12, s.y])], 20); await sleep(200); void x0; };
  await slide('Volume', 0.3);
  await slide('Music', 0.2);
  await slide('Camera sensitivity', 0.85);
  const live = await h.ev(() => ({ set: JSON.parse(localStorage.getItem('hushward_settings')), master: window.hushUI.audio.master?.gain.value, sens: window.hush.rig.sensitivity, quality: localStorage.getItem('hushward_quality') }));
  await h.shot('pause_settings');
  check('settings apply live: difficulty, volume (master gain), sensitivity', live.set.difficulty === diff.st && diff.st !== 1 && live.set.volume < 0.6 && Math.abs(live.master - live.set.volume) < 0.15 && Math.abs(live.sens - live.set.sensitivity) < 1e-6 && live.set.sensitivity > 1.2 && live.set.music < 0.5 && live.quality === 'high', live);
  // experimental: flip the first switch
  const xb = await h.ev(() => { const r = document.querySelectorAll('.pause .ptabs .tab')[3].getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  await h.tap(xb.x, xb.y); await sleep(300);
  const sw = await h.ev(() => { const b = document.querySelector('.pause .page.on .switch'); const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, was: b.textContent }; });
  await h.tap(sw.x, sw.y); await sleep(200);
  const sw2 = await h.ev(() => ({ now: document.querySelector('.pause .page.on .switch').textContent, stored: Object.entries(localStorage).filter(([k]) => /feature/i.test(k)) }));
  check('Experimental switch flips and is stored', sw.was !== sw2.now && sw2.stored.length > 0, { ...sw, ...sw2 });
  // Resume
  const rb = await h.box('.pause .btn.primary');
  await h.tap(rb.x, rb.y); await sleep(300);
  const res = await h.ev(() => ({ open: window.hushUI.pause.visible, paused: window.hush.paused }));
  check('Resume closes the menu and unpauses', !res.open && !res.paused, res);
  // reload (without the test's ?quality= override): remembered
  await h.page.goto(h.url.replace(/quality=phone&?/, ''));
  await h.ready();
  await sleep(500);
  const rem = await h.ev(() => ({ set: JSON.parse(localStorage.getItem('hushward_settings') || '{}'), quality: window.hush.quality.level, sens: window.hush.rig.sensitivity, diff: window.hush.state.difficulty, master: window.hushUI.audio.master?.gain.value }));
  check('settings remembered after a reload (quality applied, sensitivity, difficulty, volume)', rem.quality === 'high' && Math.abs(rem.sens - live.set.sensitivity) < 1e-6 && rem.diff === live.set.difficulty && Math.abs(rem.master - live.set.volume) < 0.15, rem);
  check('no console errors', !h.errors.length, h.errors.slice(0, 3));
  await h.close();
}

// =====================================================================================================
// 10. audio
async function audio() {
  section = 'audio';
  const h = await open('phone', '');
  await h.page.waitForFunction(() => window.hushUI?.title.visible, null, { timeout: 240000 });
  const a0 = await h.ev(() => ({ ctx: window.hushUI.audio.ctx.state, playing: window.hushUI.audio.music.players.some((p) => !p.el.paused) }));
  await h.tap(450, 300);
  await sleep(3000);
  const a1 = await h.ev(async () => {
    const d = window.hushUI.audio.music; const p = d.players[d.cur];
    const t0 = p.el.currentTime; await new Promise((r) => setTimeout(r, 1500));
    return { ctx: window.hushUI.audio.ctx.state, track: d.track, playing: !p.el.paused, advanced: +(p.el.currentTime - t0).toFixed(2), rate: p.el.playbackRate, src: p.el.currentSrc.split('/').pop() };
  });
  check('music starts after the first tap (context running, the song advances)', a1.ctx === 'running' && a1.playing && a1.advanced > 0.5, { before: a0, after: a1 });
  // sfx: count sources started via the audio API
  const sfx = await h.ev(async () => {
    const A = window.hushUI.audio; let n = 0; const names = [];
    const f = A.sfx.bind(A); A.sfx = (name, db, pitch) => { n++; names.push(name); f(name, db, pitch); };
    const g = window.hush; g.economy.echo = 100;
    g.tools.undoLast(); // nothing to undo: message only
    g.events.emit('sfx', { name: 'bell', db: -10, pitch: 1 });
    const c = g.pilgrims.centroid(); g.tools.tool = 0; g.tools.pointer = null;
    g.state.toggleHalt();
    await new Promise((r) => setTimeout(r, 300));
    const loaded = [...(A.buffers?.keys?.() ?? [])];
    return { n, names, loaded };
    void c;
  });
  check('sfx fire and the wavs are decoded', sfx.n >= 1 && sfx.loaded.length >= 4, sfx);
  // muffled near the Hush
  const muff = await h.ev(async () => {
    const g = window.hush, A = window.hushUI.audio, d = A.music;
    const lp = d.lp ?? d.filter ?? d.lowpass; const before = lp?.frequency.value;
    const c = g.pilgrims.centroid(); g.hush.setLevel(c.y - 1); g.hush.rate = 0;
    await new Promise((r) => setTimeout(r, 2500));
    const near = lp?.frequency.value; const close = d.hushCloseness;
    g.hush.setLevel(c.y - 26);
    return { before, near, closeness: close, keys: lp ? null : Object.keys(d) };
  });
  check('music muffled near the Hush (low-pass drops)', muff.near < muff.before * 0.5 && muff.closeness > 0.5, muff);
  // 3x: playback rate stays 1, ctx not sped
  await h.ev(() => window.hushUI.speed.set(2));
  await sleep(1000);
  const r3 = await h.ev(() => window.hushUI.audio.music.players.map((p) => p.el.playbackRate));
  check('music stays at normal speed at 3×', r3.every((r) => r === 1), r3);
  // crossfade near the end of a song
  const cf = await h.ev(async () => {
    const d = window.hushUI.audio.music; const p = d.players[d.cur];
    if (!isFinite(p.el.duration)) await new Promise((r) => { p.el.addEventListener('loadedmetadata', r, { once: true }); setTimeout(r, 4000); });
    const before = d.track; p.el.currentTime = Math.max(0, p.el.duration - 6);
    await new Promise((r) => setTimeout(r, 3000));
    const both = d.players.filter((q) => !q.el.paused).length;
    await new Promise((r) => setTimeout(r, 5000));
    return { before, after: d.track, bothPlaying: both };
  });
  check('songs crossfade into the next', cf.after !== cf.before && cf.bothPlaying === 2, cf);
  check('no console errors', !h.errors.length, h.errors.slice(0, 3));
  await h.close();
}

// =====================================================================================================
// 11. phone layout
async function layout() {
  section = 'layout';
  const measure = (h) => h.ev(() => {
    const vis = (e) => { const r = e.getBoundingClientRect(); if (r.width <= 2 || r.height <= 2 || !e.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false; for (let a = e; a; a = a.parentElement) if (+getComputedStyle(a).opacity < 0.3) return false; return true; };
    const W = innerWidth, H = innerHeight;
    const sel = ['.phone .pstatus', '.phone .phush', '.phone .pbtn.more', '.phone .fab', '.phone .pbtn.halt2', '.phone .pbtn.undo', '.phone .pbtn.recenter'];
    const boxes = sel.map((s) => { const e = document.querySelector(s); return e && vis(e) ? { s, r: e.getBoundingClientRect() } : null; }).filter(Boolean);
    const overlaps = [];
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i].r, b = boxes[j].r;
      if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) overlaps.push(`${boxes[i].s} × ${boxes[j].s}`);
    }
    const cut = boxes.filter((b) => b.r.left < -1 || b.r.top < -1 || b.r.right > W + 1 || b.r.bottom > H + 1).map((b) => b.s);
    const small = [...document.querySelectorAll('.phone button, .phone .fitem')].filter(vis).map((e) => { const r = e.getBoundingClientRect(); return { c: e.className, w: Math.round(r.width), h: Math.round(r.height) }; }).filter((b) => Math.min(b.w, b.h) < 44);
    const tiny = [...document.querySelectorAll('#ui *')].filter((e) => e.childNodes.length && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && vis(e)).map((e) => ({ t: e.textContent.trim().slice(0, 20), px: parseFloat(getComputedStyle(e).fontSize) })).filter((x) => x.px < 11);
    return { overlaps, cut, small, tiny: tiny.slice(0, 6) };
  });
  const fanMeasure = (h) => h.ev(() => {
    const W = innerWidth, H = innerHeight;
    const items = [...document.querySelectorAll('.fan .fitem')].map((e) => { const r = e.getBoundingClientRect(); return { t: e.textContent.trim(), l: r.left, t0: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height }; });
    const cut = items.filter((i) => i.l < 0 || i.t0 < 0 || i.r > W || i.b > H).map((i) => i.t);
    const ov = [];
    // round buttons: they overlap when their centres are closer than a diameter
    for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) { const a = items[i], b = items[j]; if (Math.hypot((a.l + a.r - b.l - b.r) / 2, (a.t0 + a.b - b.t0 - b.b) / 2) < (a.w + b.w) / 2 - 1) ov.push(`${a.t}×${b.t}`); }
    const small = items.filter((i) => Math.min(i.w, i.h) < 44).map((i) => `${i.t} ${Math.round(i.w)}x${Math.round(i.h)}`);
    const sz = document.querySelector('.fan .fsize'); const sr = sz?.getBoundingClientRect();
    const szCut = sr && (sr.left < 0 || sr.top < 0 || sr.right > W || sr.bottom > H);
    const szOv = sr ? items.filter((i) => i.l < sr.right && sr.left < i.r && i.t0 < sr.bottom && sr.top < i.b).map((i) => i.t) : [];
    return { cut, ov, small, szCut, szOv };
  });
  for (const kind of ['pixel7', 'small', 'tall', 'tablet']) {
    const h = await open(kind, '');
    await h.page.waitForFunction(() => window.hushUI?.title.visible, null, { timeout: 240000 });
    await sleep(600);
    const title = await h.ev(() => { const W = innerWidth, H = innerHeight; const els = [...document.querySelectorAll('.title-screen .btn, .title-screen .name, .title-screen .esc')].map((e) => { const r = e.getBoundingClientRect(); return { c: e.className, cut: r.left < 0 || r.right > W || r.top < 0 || r.bottom > H, h: r.height }; }); const sc = document.querySelector('.title-screen'); return { cut: els.filter((e) => e.cut).map((e) => e.c), scrollable: sc.scrollHeight > sc.clientHeight + 2, btnH: els.filter((e) => /btn/.test(e.c)).map((e) => Math.round(e.h)) }; });
    await h.shot(`layout_${kind}_title`);
    await h.tap(innerWidthOf(kind) / 2, 30);
    await h.ready('window.hush?.state?.started && window.hush.beacons?.current');
    await sleep(2500);
    const hud = await measure(h);
    await h.shot(`layout_${kind}_hud`);
    await h.press('.phone .fab'); await sleep(500);
    const fan = await fanMeasure(h);
    await h.shot(`layout_${kind}_fan`);
    await h.press('.phone .fab'); await sleep(300);
    await h.press('.phone .pbtn.more'); await sleep(400);
    const sheet = await h.ev(() => { const s = document.querySelector('.psheet').getBoundingClientRect(); return { cut: s.bottom > innerHeight || s.left < 0, small: [...document.querySelectorAll('.psheet button')].map((b) => b.getBoundingClientRect()).filter((r) => r.height < 44).length }; });
    await h.shot(`layout_${kind}_sheet`);
    await h.ev(() => window.hushUI.setPaused(true)); await sleep(500);
    const pm = await h.ev(() => { const c = document.querySelector('.pause .pcard').getBoundingClientRect(); const btns = [...document.querySelectorAll('.pause .pleft .btn, .pause .tab')].map((b) => b.getBoundingClientRect()); return { cut: c.left < -1 || c.top < -1 || c.right > innerWidth + 1 || c.bottom > innerHeight + 1, small: btns.filter((r) => r.height < 44).length, hidden: btns.filter((r) => r.bottom > innerHeight || r.top < 0).length }; });
    await h.shot(`layout_${kind}_pause`);
    check(`${kind}: title fits (buttons reachable)`, !title.cut.length || title.scrollable, title);
    check(`${kind}: HUD — no overlaps, nothing cut off, targets ≥ 44 px, text ≥ 11 px`, !hud.overlaps.length && !hud.cut.length && !hud.small.length && !hud.tiny.length, hud);
    check(`${kind}: tool fan — all 9 on screen, no overlaps, ≥ 44 px`, !fan.cut.length && !fan.ov.length && !fan.small.length && !fan.szCut && !fan.szOv.length, fan);
    check(`${kind}: ⋯ sheet fits, buttons ≥ 44 px`, !sheet.cut && !sheet.small, sheet);
    check(`${kind}: pause menu fits, buttons ≥ 44 px`, !pm.cut && !pm.small && !pm.hidden, pm);
    await h.close();
  }
  // safe areas: the HUD reads env(safe-area-inset-*) (Chromium can't emulate a notch; check the CSS)
  const css = readFileSync('src/ui/ui.css', 'utf8');
  check('safe-area insets used by the HUD (viewport-fit=cover)', /safe-area-inset-left/.test(css) && /safe-area-inset-right/.test(css) && /viewport-fit=cover/.test(readFileSync('index.html', 'utf8')));
}
const innerWidthOf = (k) => PHONES[k].viewport.width;

// =====================================================================================================
// 12. performance: a long run at 3× with the journey bot
async function perf() {
  section = 'perf';
  const min = Number(process.env.PERF_MIN || 10);
  const h = await open('phone', 'autostart');
  await h.ready();
  const { BOT } = await import('./bot.mjs');
  await h.page.evaluate(`(${BOT.toString()})({ bot: true })`);
  await h.ev(() => { window.hushUI.speed.set(2); window.__mem = []; });
  await recStart(h);
  const mem = [];
  const t0 = Date.now();
  let k = 0;
  while (Date.now() - t0 < min * 60000) {
    await sleep(30000);
    const m = await h.ev(() => { if (window.gc) window.gc(); return { heap: +(performance.memory.usedJSHeapSize / 1048576).toFixed(1), lit: window.hush.state.beaconsLit, over: window.hush.state.gameOver, geos: window.hush.renderer.renderer.info.memory.geometries, tex: window.hush.renderer.renderer.info.memory.textures }; });
    mem.push(m);
    if (k++ % 4 === 0) console.log('  perf', ((Date.now() - t0) / 60000).toFixed(1), 'min', JSON.stringify(m));
    if (m.over) await h.ev(() => { const st = window.hush.state; if (st.victory) st.continueEndless(); });
  }
  const fr = await recStop(h);
  await h.shot('perf_end');
  const firstHalf = mem.slice(1, Math.ceil(mem.length / 2)).map((m) => m.heap), secondHalf = mem.slice(Math.ceil(mem.length / 2)).map((m) => m.heap);
  const avg = (a) => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);
  check(`${min} min at 3×: no main-thread frame over 50 ms`, fr.over50 === 0, fr);
  check(`${min} min: memory not growing`, avg(secondHalf) < avg(firstHalf) * 1.25 + 5, { heapMB: mem.map((m) => m.heap), geos: mem.map((m) => m.geos) });
  check(`${min} min: no console errors or warnings`, !h.errors.length && !h.warnings.length, { errors: h.errors.slice(0, 3), warnings: h.warnings.slice(0, 3), lit: mem.at(-1)?.lit });
  await h.close();
}

// =====================================================================================================
// 13. desktop
async function desktop() {
  section = 'desktop';
  const h = await open('desktop', '');
  await h.page.waitForFunction(() => window.hushUI?.title.visible, null, { timeout: 240000 });
  await h.page.keyboard.press('Enter');
  await h.ready('window.hush?.state?.started && window.hush.beacons?.current');
  await sleep(2000);
  const m = h.page.mouse, kb = h.page.keyboard;
  const rig = () => h.ev(() => { const r = window.hush.rig; return { fx: r.focus.x, fz: r.focus.z, yaw: r.yaw, dist: r.distance, following: r.following }; });
  await h.ev(() => { window.hush.economy.echo = 150; window.hush.rig.distance = 24; });
  await sleep(1500);
  let r0 = await rig();
  await m.move(640, 360); await m.down({ button: 'right' }); for (let i = 1; i <= 15; i++) { await m.move(640 + i * 10, 360); await sleep(16); } await m.up({ button: 'right' });
  await m.wheel(0, 300); await sleep(500);
  let r1 = await rig();
  check('right-drag orbits, wheel zooms', Math.abs(r1.yaw - r0.yaw) > 0.3 && r1.dist > r0.dist, { dyaw: +(r1.yaw - r0.yaw).toFixed(2), dist: [r0.dist, r1.dist] });
  r0 = r1;
  await kb.down('KeyW'); await sleep(1500); await kb.up('KeyW');
  await kb.down('KeyQ'); await sleep(1000); await kb.up('KeyQ');
  await sleep(300);
  r1 = await rig();
  check('WASD moves, Q/E turn', Math.hypot(r1.fx - r0.fx, r1.fz - r0.fz) > 2 && Math.abs(r1.yaw - r0.yaw) > 0.2, { moved: +Math.hypot(r1.fx - r0.fx, r1.fz - r0.fz).toFixed(2), dyaw: +(r1.yaw - r0.yaw).toFixed(2) });
  await kb.press('KeyF'); await sleep(1500);
  check('F follows the group again', (await rig()).following);
  // carve with the mouse, Ctrl+Z
  await kb.press('Digit1');
  const p = await groundPoint(h, -3, -5);
  const e0 = await h.ev(() => window.hush.economy.echo);
  const s0 = await h.ev((q) => window.hush.world.sdf(...q), p.p);
  await m.move(p.x, p.y); await m.down(); await sleep(900); await m.up();
  await sleep(300);
  const s1 = await h.ev((q) => window.hush.world.sdf(...q), p.p);
  const e1 = await h.ev(() => window.hush.economy.echo);
  await kb.press('Control+KeyZ'); await sleep(400);
  const s2 = await h.ev((q) => window.hush.world.sdf(...q), p.p);
  const e2 = await h.ev(() => window.hush.economy.echo);
  check('mouse Carve digs and spends Echo; Ctrl+Z restores and refunds', s1 > s0 + 0.15 && e1 < e0 && Math.abs(s2 - s0) < 0.05 && Math.abs(e2 - e0) < 1.5, { sdf: [s0, s1, s2].map((v) => +v.toFixed(2)), echo: [e0, e1, e2].map((v) => +v.toFixed(1)) });
  // bridge drag
  await kb.press('Digit3');
  const a = await groundPoint(h, -4, -2), b = await groundPoint(h, 4, -12);
  const u0 = await h.ev(() => window.hush.tools.undoStack.length);
  await m.move(a.x, a.y); await m.down(); for (let i = 1; i <= 10; i++) { await m.move(a.x + (b.x - a.x) * i / 10, a.y + (b.y - a.y) * i / 10); await sleep(30); }
  const lab = await h.ev(() => window.hush.tools.label.text);
  await m.up(); await sleep(400);
  check('Bridge: drag shows length + cost, release builds', /Echo/.test(lab) && (await h.ev(() => window.hush.tools.undoStack.length)) === u0 + 1, { label: lab });
  // lantern click
  await kb.press('Digit6');
  const lp = await groundPoint(h, 2, -6);
  await m.click(lp.x, lp.y); await sleep(600);
  check('6 + click places a guide lantern', (await h.ev(() => window.hush.guides.lanterns.length)) === 1);
  // Space Stop/Go, Tab speed, V walk view, Esc pause
  await kb.press('Space'); await sleep(200);
  const halted = await h.ev(() => window.hush.state.halted);
  await kb.press('Space'); await sleep(200);
  await kb.press('Tab'); await sleep(200);
  const ts = await h.ev(() => window.hush.timeScale);
  await kb.press('KeyV'); await sleep(800);
  const wv = await h.ev(() => window.hush.walkView.on);
  await kb.press('KeyV');
  await kb.press('Escape'); await sleep(400);
  const pz = await h.ev(() => ({ menu: window.hushUI.pause.visible, paused: window.hush.paused, ts: window.hush.timeScale }));
  await h.shot('desktop_pause');
  await kb.press('Escape'); await sleep(300);
  const pz2 = await h.ev(() => ({ menu: window.hushUI.pause.visible, ts: window.hush.timeScale }));
  check('Space stops, Tab speeds up, V walkable view, Esc pauses (1×) and resumes', halted && ts === 2 && wv && pz.menu && pz.paused && pz.ts === 1 && !pz2.menu && pz2.ts === 2, { halted, ts, wv, pz, pz2 });
  // click a pilgrim → follow
  await kb.press('KeyM'); await sleep(200);
  const pp = await h.ev(() => { const p = window.hush.pilgrims.alive()[0]; const s = window.proj(p.renderPos ?? p.position); const s2 = window.proj((p.renderPos ?? p.position).clone().setY(p.position.y + 1)); return { x: s.x, y: (s.y + s2.y) / 2, name: p.name }; });
  await m.click(pp.x, pp.y); await sleep(500);
  check('click a wizard → follow them', (await h.ev(() => window.hush.pilgrims.followed?.name)) === pp.name, pp.name);
  await h.shot('desktop_play');
  check('no console errors', !h.errors.length, h.errors.slice(0, 3));
  await h.close();
}

// the pilgrims' own scenario script (?testpilgrims): moat → stuck, a Bridge opens the way, lanterns, rescue
async function scenario() {
  section = 'scenario';
  const { execFileSync } = await import('node:child_process');
  let out = '';
  try { out = execFileSync('node', ['scripts/pilgrims-scenario.mjs', OUT, 'phone', BASE], { encoding: 'utf8', timeout: 900000 }); } catch (e) { out = String(e.stdout ?? '') + String(e); }
  const lines = out.split('\n').filter((l) => /^(PASS|FAIL) /.test(l));
  for (const l of lines) { const [, ok, rest] = /^(PASS|FAIL) (.*)$/.exec(l); const [name, info] = rest.split(' — '); check(name, ok === 'PASS', info ?? ''); }
  if (!lines.length) check('pilgrims-scenario ran', false, out.slice(-300));
}

const SECTIONS = { cliff, scenario, boot, camera, tools, wizards, beacons, dangers, lose, save, pause, audio, layout, perf, desktop };
for (const s of want) {
  const t = Date.now();
  for (const k of Object.keys(results)) if (k.startsWith(s + ':')) delete results[k];
  try { await SECTIONS[s](); } catch (e) { section = s; check('section ran to the end', false, String(e).slice(0, 300)); }
  console.log(`-- ${s} ${((Date.now() - t) / 1000).toFixed(0)} s`);
}
await browser.close();
const mine = Object.entries(results).filter(([k]) => want.some((s) => k.startsWith(s + ':')));
const failed = mine.filter(([, r]) => !r.pass);
console.log(`\n${mine.length - failed.length}/${mine.length} passed`);
for (const [k, r] of failed) console.log(`FAIL ${k}  ${r.info.slice(0, 200)}`);
