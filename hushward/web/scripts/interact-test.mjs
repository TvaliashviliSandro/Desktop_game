// Interaction test (desktop mouse + phone multi-touch via CDP). Prints what changed after each gesture.
//   node scripts/interact-test.mjs [outDir]
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
const require = createRequire(import.meta.url);
let pw;
try { pw = require('playwright'); } catch { pw = require('/opt/node22/lib/node_modules/playwright'); }
const out = process.argv[2] ?? 'shots';
mkdirSync(out, { recursive: true });
const browser = await pw.chromium.launch({ args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const results = {};
const errors = [];
const state = (page) => page.evaluate(() => {
  const g = window.hush, r = g.rig;
  return { echo: +g.economy.echo.toFixed(2), dist: +r.distance.toFixed(2), yaw: +r.yaw.toFixed(3), pitch: +r.pitch.toFixed(3), fx: +r.focus.x.toFixed(2), fz: +r.focus.z.toFixed(2), move: g.tools.moveMode, tool: g.tools.tool, edited: g.world.store.edited.size, gesture: g.input.lastGesture };
});
const cx = (page) => page.viewportSize().width / 2;

// ---------------- desktop: carve with the mouse, undo, raise, bridge, wheel, orbit
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`http://localhost:${process.env.PORT || 4173}/?autostart&quality=high&save=it${Date.now()}`);
  await page.waitForFunction(() => window.hush?.ready, null, { timeout: 120000 });
  await page.evaluate(() => { window.hush.economy.echo = 200; window.hush.rig.distance = 30; });
  await page.waitForTimeout(1500);
  const s0 = await state(page);
  await page.keyboard.press('Digit1');
  const sdfBefore = await page.evaluate(() => { const h = window.hush.tools.hit; return h ? { p: h.point.toArray(), sdf: window.hush.world.sdf(h.point.x, h.point.y - 0.6, h.point.z) } : null; });
  await page.mouse.move(640, 420);
  await page.waitForTimeout(300);
  const hit = await page.evaluate(() => window.hush.tools.hit?.point.toArray());
  await page.mouse.down();
  await page.waitForTimeout(1500);
  await page.mouse.up();
  await page.waitForTimeout(1500);
  const s1 = await state(page);
  const carved = await page.evaluate((p) => window.hush.world.sdf(p[0], p[1] - 0.5, p[2]), hit);
  await page.screenshot({ path: `${out}/desktop_carve.png` });
  results.desktopCarve = { before: s0.echo, after: s1.echo, edited: s1.edited, hit, sdfBelowHitAfter: carved, sdfBefore };
  await page.keyboard.down('Control'); await page.keyboard.press('KeyZ'); await page.keyboard.up('Control');
  await page.waitForTimeout(800);
  const s2 = await state(page);
  results.undo = { echoAfterUndo: s2.echo, sdfBelowHitAfterUndo: await page.evaluate((p) => window.hush.world.sdf(p[0], p[1] - 0.5, p[2]), hit) };
  // raise
  await page.keyboard.press('Digit2');
  await page.mouse.move(560, 420);
  await page.waitForTimeout(200);
  await page.mouse.down(); await page.waitForTimeout(1500); await page.mouse.up();
  await page.waitForTimeout(1200);
  results.raise = { echo: (await state(page)).echo };
  // bridge drag
  await page.keyboard.press('Digit3');
  await page.mouse.move(480, 450); await page.waitForTimeout(200);
  await page.mouse.down(); await page.mouse.move(800, 430, { steps: 8 }); await page.waitForTimeout(300);
  await page.screenshot({ path: `${out}/desktop_bridge_preview.png` });
  await page.mouse.up(); await page.waitForTimeout(1500);
  results.bridge = { echo: (await state(page)).echo };
  await page.screenshot({ path: `${out}/desktop_after_tools.png` });
  // wheel zoom + right-drag orbit
  const b = await state(page);
  await page.mouse.wheel(0, 300); await page.waitForTimeout(100);
  await page.mouse.move(640, 300); await page.mouse.down({ button: 'right' }); await page.mouse.move(740, 340, { steps: 5 }); await page.mouse.up({ button: 'right' });
  const a = await state(page);
  results.desktopCamera = { distBefore: b.dist, distAfter: a.dist, yawBefore: b.yaw, yawAfter: a.yaw, pitchBefore: b.pitch, pitchAfter: a.pitch };
  // keyboard fly
  await page.keyboard.down('KeyW'); await page.waitForTimeout(600); await page.keyboard.up('KeyW');
  const k = await state(page);
  results.keys = { fzBefore: a.fz, fzAfter: k.fz };
  await ctx.close();
}

// ---------------- phone: one-finger pan (+ glide), pinch, twist, two-finger tilt, tool fan, brush hold (offset),
//                  cancel by 2nd finger, Bridge by two taps + ✓, double-tap recentre
{
  const ctx = await browser.newContext({ ...pw.devices['Pixel 7'], deviceScaleFactor: 1, viewport: { width: 915, height: 412 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`http://localhost:${process.env.PORT || 4173}/?autostart&quality=phone&save=it${Date.now()}`);
  await page.waitForFunction(() => window.hush?.ready, null, { timeout: 120000 });
  await page.evaluate(() => { window.hush.economy.echo = 200; });
  await page.waitForTimeout(1000);
  const cdp = await ctx.newCDPSession(page);
  const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map((p, i) => ({ x: p[0], y: p[1], id: p[2] ?? i })) });
  const sleep = (ms) => page.waitForTimeout(ms);
  const s0 = await state(page);
  // one-finger drag in Move mode
  await touch('touchStart', [[450, 200]]);
  for (let i = 1; i <= 10; i++) { await touch('touchMove', [[450 - i * 15, 200 + i * 5]]); await sleep(16); }
  await touch('touchEnd', []);
  await sleep(300);
  const s1 = await state(page);
  results.phonePan = { moveMode: s0.move, focusMoved: Math.hypot(s1.fx - s0.fx, s1.fz - s0.fz).toFixed(2), echoUnchanged: s0.echo <= s1.echo, editedChunks: s1.edited };
  // pinch out + twist
  await touch('touchStart', [[400, 200, 0], [520, 200, 1]]);
  for (let i = 1; i <= 10; i++) { await touch('touchMove', [[400 - i * 8, 200 - i * 4, 0], [520 + i * 8, 200 + i * 4, 1]]); await sleep(16); }
  await touch('touchEnd', []);
  await sleep(200);
  const s2 = await state(page);
  results.phonePinchTwist = { distBefore: s1.dist, distAfter: s2.dist, yawBefore: s1.yaw, yawAfter: s2.yaw, gesture: s2.gesture };
  // two-finger vertical drag: tilt
  await touch('touchStart', [[400, 150, 0], [520, 150, 1]]);
  for (let i = 1; i <= 10; i++) { await touch('touchMove', [[400, 150 + i * 10, 0], [520, 150 + i * 10, 1]]); await sleep(16); }
  await touch('touchEnd', []);
  await sleep(200);
  const s3 = await state(page);
  results.phoneTilt = { pitchBefore: s2.pitch, pitchAfter: s3.pitch, gesture: s3.gesture };
  // the tool button opens the fan; pick Carve, then hold one finger: edits after 0.15 s, 70 px above the finger
  const fanItem = async (name) => {
    const fab = await page.locator('.phone .fab').boundingBox();
    await page.touchscreen.tap(fab.x + fab.width / 2, fab.y + fab.height / 2);
    await sleep(400);
    const r = await page.evaluate((n) => { const e = [...document.querySelectorAll('.fan .fitem')].find((b) => b.textContent === n); const q = e.getBoundingClientRect(); return [q.x + q.width / 2, q.y + q.height / 2]; }, name);
    await page.touchscreen.tap(r[0], r[1]);
    await sleep(300);
  };
  await fanItem('Carve');
  const s4 = await state(page);
  await touch('touchStart', [[300, 260]]);
  await sleep(1200);
  const mid = await state(page);
  const brushAt = await page.evaluate(() => window.hush.tools.pointer);
  // second finger lands: the stroke is undone and refunded
  await touch('touchStart', [[300, 260, 0], [600, 200, 1]]);
  await sleep(300);
  const s5 = await state(page);
  await touch('touchEnd', []);
  await sleep(300);
  results.phoneTool = { tool: s4.tool, moveMode: s4.move, echoBefore: s4.echo, echoWhileHolding: mid.echo, echoAfterSecondFinger: s5.echo, brushPointerY: brushAt?.y };
  // quick tap with a brush tool: no edit
  const e0 = (await state(page)).echo;
  await Promise.all([touch('touchStart', [[350, 220]]), touch('touchEnd', [])]);
  await sleep(300);
  results.phoneQuickTap = { echoBefore: e0, echoAfter: (await state(page)).echo };
  // Bridge: tap start, tap end → preview + ✓ → built (Echo spent)
  await fanItem('Bridge');
  await page.evaluate(() => { window.hush.economy.echo = 200; });
  await page.touchscreen.tap(380, 250); await sleep(400);
  await page.touchscreen.tap(560, 215); await sleep(600);
  const pend = await page.evaluate(() => ({ pending: window.hush.tools.pathPending, cost: window.hush.tools.pathCost(), echo: window.hush.economy.echo }));
  const ok = await page.locator('.pconfirm .cbtn.ok').boundingBox();
  if (ok) await page.touchscreen.tap(ok.x + ok.width / 2, ok.y + ok.height / 2);
  await sleep(600);
  const built = await page.evaluate(() => ({ pending: window.hush.tools.pathPending, echo: window.hush.economy.echo, undo: window.hush.tools.undoStack.length }));
  results.phoneBridge = { ...pend, after: built };
  // pan away in Move mode, then double-tap: follows the group again
  await fanItem('Move');
  await touch('touchStart', [[450, 200]]);
  for (let i = 1; i <= 10; i++) { await touch('touchMove', [[450 - i * 20, 200, 0]]); await sleep(16); }
  await touch('touchEnd', []);
  await sleep(300);
  const away = await page.evaluate(() => window.hush.rig.following);
  // (sent back to back: CDP round trips are slow under SwiftShader)
  await Promise.all([touch('touchStart', [[250, 330]]), touch('touchEnd', []), touch('touchStart', [[252, 331]]), touch('touchEnd', [])]);
  await sleep(300);
  results.phoneRecenter = { followingAfterPan: away, followingAfterDoubleTap: await page.evaluate(() => window.hush.rig.following) };
  await page.screenshot({ path: `${out}/phone_after_gestures.png` });
  await ctx.close();
}
console.log(JSON.stringify({ results, errors }, null, 1));
const R = results;
const checks = [
  ['desktop carve spends Echo', R.desktopCarve.after < R.desktopCarve.before],
  ['desktop undo refunds', R.undo.echoAfterUndo > R.desktopCarve.after],
  ['desktop wheel zoom + right-drag orbit', R.desktopCamera.distAfter !== R.desktopCamera.distBefore && R.desktopCamera.yawAfter !== R.desktopCamera.yawBefore],
  ['desktop W moves the view', R.keys.fzAfter !== R.keys.fzBefore],
  ['phone one-finger pan moves, edits nothing', +R.phonePan.focusMoved > 1 && R.phonePan.echoUnchanged && R.phonePan.editedChunks === 0],
  ['phone pinch (spread) zooms in', R.phonePinchTwist.distAfter < R.phonePinchTwist.distBefore],
  ['phone two-finger vertical drag tilts', R.phoneTilt.pitchAfter !== R.phoneTilt.pitchBefore && R.phoneTilt.gesture === 'tilt'],
  ['phone fan picks Carve; hold carves; 2nd finger refunds', R.phoneTool.tool === 0 && !R.phoneTool.moveMode && R.phoneTool.echoWhileHolding < R.phoneTool.echoBefore && R.phoneTool.echoAfterSecondFinger >= R.phoneTool.echoBefore - 0.5],
  ['phone brush works 70 px above the finger', R.phoneTool.brushPointerY === 190],
  ['phone quick tap with a brush: no edit', R.phoneQuickTap.echoAfter >= R.phoneQuickTap.echoBefore],
  ['phone Bridge: two taps preview, ✓ builds', R.phoneBridge.pending && !R.phoneBridge.after.pending && R.phoneBridge.after.echo < R.phoneBridge.echo],
  ['phone double-tap follows the group again', !R.phoneRecenter.followingAfterPan && R.phoneRecenter.followingAfterDoubleTap],
  ['no page errors', errors.length === 0],
];
let fails = 0;
for (const [n, ok] of checks) { console.log(`${ok ? 'PASS' : 'FAIL'} ${n}`); if (!ok) fails++; }
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
process.exitCode = fails ? 1 : 0;
await browser.close();
