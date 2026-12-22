// UI screenshots: node scripts/ui-shots.mjs [phone|desktop|all] [outDir]
// Needs `npm run preview` (port 4173). Uses ?uidemo (mock pilgrims / beacon / events) to show every HUD piece.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let pw;
try { pw = require('playwright'); } catch { pw = require('/opt/node22/lib/node_modules/playwright'); }
const which = process.argv[2] || 'all';
const out = process.argv[3] || 'shots';
const browser = await pw.chromium.launch({ args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
const port = process.env.PORT || 4173;

async function run(mode) {
  const phone = mode === 'phone';
  const ctx = phone
    ? await browser.newContext({ ...pw.devices['Pixel 7 landscape'] ?? pw.devices['Pixel 7'], viewport: { width: 915, height: 412 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true })
    : await browser.newContext({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  const tag = phone ? 'phone' : 'desktop';
  const shot = async (name) => { await page.screenshot({ path: `${out}/ui_${tag}_${name}.png` }); console.log(`${out}/ui_${tag}_${name}.png`); };
  await page.addInitScript(() => { try { if (!sessionStorage.getItem('cleared')) { localStorage.clear(); sessionStorage.setItem('cleared', '1'); } } catch {} });
  await page.goto(`http://localhost:${port}/?quality=${phone ? 'phone' : 'high'}&uidemo&scale=${phone ? 0.5 : 0.6}&save=ui${Date.now()}`);
  await page.waitForFunction(() => window.hush?.ready && window.hushUI?.title.visible, null, { timeout: 120000 });
  await page.waitForTimeout(1500);
  await shot('title');
  // begin (tap / click on the title)
  if (phone) await page.touchscreen.tap(450, 200); else await page.mouse.click(800, 120);
  await page.waitForTimeout(3500);
  await shot('play_tip');
  await page.evaluate(() => { window.hushUI.speed.set(1); window.hush.tools.setTool(2); });
  await page.waitForTimeout(800);
  await page.evaluate(() => window.hushUI.message('Nadi can’t find a way.', 4));
  await page.waitForTimeout(700);
  await shot('play_speed_bridge');
  await page.evaluate(() => { window.hush.economy.echo = 8; window.hush.economy.add(0); window.hush.tools.setTool(0); window.hush.rig.yaw += 2.6; });
  await page.waitForTimeout(1600);
  await shot('edge_markers_lowecho');
  await page.evaluate(() => { const ev = window.hush.events; ev.emit('region:changed', { index: 1, name: 'The Pale Steps', line: 'Old terraces cut by hands no one remembers. The air grows thin.' }); window.hushUI.dock?.setFolded(true); window.hush.tools.setMoveMode(true); });
  await page.waitForTimeout(2200);
  await shot('region_folded_move');
  await page.evaluate(() => { window.hushUI.dock?.setFolded(false); window.hushUI.setPaused(true); });
  await page.waitForTimeout(500);
  await shot('pause_howto');
  for (const [i, n] of [[1, 'controls'], [2, 'settings'], [3, 'experimental']]) {
    await page.evaluate((i) => window.hushUI.pause.showTab(i), i);
    await page.waitForTimeout(250);
    await shot(`pause_${n}`);
  }
  await page.evaluate(() => window.hushUI.setPaused(false));
  // tutorial card
  await page.evaluate(() => { localStorage.removeItem('hushward_tutorial_done'); });
  // victory
  await page.evaluate(() => { const st = window.hush.state; st.victory = true; st.gameOver = true; st.beaconsLit = 9; st.maxClimb = 412; window.hush.events.emit('game:over', { victory: true }); });
  await page.waitForTimeout(2600);
  await shot('victory');
  await page.evaluate(() => { window.hushUI.over.hide(); window.hushUI.overShown = false; const st = window.hush.state; st.victory = false; st.gameOver = true; st.lost = 6; window.hush.events.emit('game:over', { victory: false }); });
  await page.waitForTimeout(3200);
  await shot('gameover');
  // continue on the title: write a checkpoint and reload
  await page.evaluate(() => { localStorage.setItem('hushward_save', JSON.stringify({ v: 1, seed: window.hush.seed, difficulty: 1, lit: 2, climb: 19, lanterns: 7, echo: 80, run: null, pilgrims: [], time: Date.now() })); localStorage.setItem('hushward_tutorial_done', '0'); });
  await page.goto(`http://localhost:${port}/?quality=${phone ? 'phone' : 'high'}&uidemo&tutorial&scale=${phone ? 0.5 : 0.6}&save=ui${Date.now()}`);
  await page.waitForFunction(() => window.hush?.ready && window.hushUI?.title.visible, null, { timeout: 120000 });
  await page.waitForTimeout(1200);
  await shot('title_continue');
  await page.evaluate(() => window.hushUI.begin());
  await page.waitForTimeout(4200);
  await shot('tutorial');
  if (errs.length) console.log('ERRORS', tag, errs.slice(0, 10));
  await ctx.close();
}
if (which === 'all' || which === 'phone') await run('phone');
if (which === 'all' || which === 'desktop') await run('desktop');
await browser.close();
