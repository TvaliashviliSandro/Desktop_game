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

// ---------------- phone: Move mode one-finger pan, pinch, twist, three-finger tilt, tool hold, cancel by 2nd finger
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
  // three-finger tilt
  await touch('touchStart', [[380, 150, 0], [460, 150, 1], [540, 150, 2]]);
  for (let i = 1; i <= 8; i++) { await touch('touchMove', [[380, 150 + i * 10, 0], [460, 150 + i * 10, 1], [540, 150 + i * 10, 2]]); await sleep(16); }
  await touch('touchEnd', []);
  await sleep(200);
  const s3 = await state(page);
  results.phoneTilt = { pitchBefore: s2.pitch, pitchAfter: s3.pitch, gesture: s3.gesture };
  // tap the Carve tile, then hold one finger: edits after 0.15 s
  const tile = await page.locator('.toolbar .tile').nth(1).boundingBox();
  await page.touchscreen.tap(tile.x + tile.width / 2, tile.y + tile.height / 2);
  await sleep(200);
  const s4 = await state(page);
  await touch('touchStart', [[300, 200]]);
  await sleep(1200);
  const mid = await state(page);
  // second finger lands: the stroke is undone and refunded
  await touch('touchStart', [[300, 200, 0], [600, 200, 1]]);
  await sleep(300);
  const s5 = await state(page);
  await touch('touchEnd', []);
  await sleep(300);
  results.phoneTool = { tool: s4.tool, moveMode: s4.move, echoBefore: s4.echo, echoWhileHolding: mid.echo, echoAfterSecondFinger: s5.echo };
  // quick tap with a brush tool: no edit
  const e0 = (await state(page)).echo;
  await touch('touchStart', [[350, 220]]); await sleep(60); await touch('touchEnd', []);
  await sleep(300);
  results.phoneQuickTap = { echoBefore: e0, echoAfter: (await state(page)).echo };
  await page.screenshot({ path: `${out}/phone_after_gestures.png` });
  await ctx.close();
}
console.log(JSON.stringify({ results, errors }, null, 1));
await browser.close();
