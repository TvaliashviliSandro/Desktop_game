// Phone UX screenshots + UI coverage (Pixel 7 landscape, 915 × 412):
//   node scripts/ux-shots.mjs [outDir=shots]   (preview server on PORT, default 4173)
// Writes ux_play, ux_toolmenu, ux_bridge, ux_more, ux_title, ux_pause (.jpg) and prints the share of the
// screen covered by HUD elements in normal play (and with a tip toast showing).
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
const require = createRequire(import.meta.url);
let pw;
try { pw = require('playwright'); } catch { pw = require('/opt/node22/lib/node_modules/playwright'); }
const out = process.argv[2] ?? 'shots';
mkdirSync(out, { recursive: true });
const port = process.env.PORT || 4173;
const browser = await pw.chromium.launch({ args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ ...pw.devices['Pixel 7'], deviceScaleFactor: 1, viewport: { width: 915, height: 412 }, isMobile: true, hasTouch: true });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
const shot = (name) => page.screenshot({ path: `${out}/ux_${name}.jpg`, quality: 82 });
const sleep = (ms) => page.waitForTimeout(ms);
const center = (sel) => page.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }, sel);
const tap = async (sel) => { const [x, y] = await center(sel); await page.touchscreen.tap(x, y); await sleep(350); };

// UI coverage: union of the visible HUD boxes on a 3 px grid
const coverage = () => page.evaluate(() => {
  const W = innerWidth, H = innerHeight, S = 3, gw = Math.ceil(W / S), gh = Math.ceil(H / S);
  const grid = new Uint8Array(gw * gh);
  const els = [...document.querySelectorAll('#ui .phone .pstatus, #ui .phone .phush, #ui .phone .pbtn, #ui .phone .fab, #ui .phone .phint, #ui .phone .pconfirm, #ui .tipcard, #ui .tutorial, #ui .speedpill, #ui .caption .ctext, #ui .indicators .edge')];
  const shown = (e) => { for (let n = e; n && n.id !== 'ui'; n = n.parentElement) { const cs = getComputedStyle(n); if (cs.display === 'none' || cs.visibility === 'hidden' || +cs.opacity < 0.05) return false; } return true; };
  const names = [];
  for (const e of els) {
    if (!shown(e)) continue;
    const r = e.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    names.push(e.className.baseVal ?? e.className);
    for (let y = Math.max(0, Math.floor(r.top / S)); y < Math.min(gh, Math.ceil(r.bottom / S)); y++)
      for (let x = Math.max(0, Math.floor(r.left / S)); x < Math.min(gw, Math.ceil(r.right / S)); x++) grid[y * gw + x] = 1;
  }
  let n = 0;
  for (const v of grid) n += v;
  return { pct: +((100 * n) / grid.length).toFixed(1), elements: names };
});

await page.addInitScript(() => { try { localStorage.setItem('hushward_tutorial_done', '1'); } catch {} });
await page.goto(`http://localhost:${port}/?quality=phone&uidemo&save=ux${Date.now()}`);
await page.waitForFunction(() => window.hush?.ready && window.hushUI?.title.visible, null, { timeout: 120000 });
await sleep(1500);
await shot('title');
const titleFits = await page.evaluate(() => { const t = document.querySelector('.title-screen'); const sc = t.querySelector('.tcol') ?? t; return { scrollH: sc.scrollHeight, clientH: sc.clientHeight, vh: innerHeight }; });
await page.touchscreen.tap(450, 200);
await sleep(3500);
// let the demo tip run out, then normal play
await page.evaluate(() => { const t = window.hushUI.tips; t.t = 0.01; t.queue.length = 0; });
await sleep(2500);
const covPlay = await coverage();
await shot('play');
// a tip toast
await page.evaluate(() => window.hushUI.tips.tip('stuck_demo', 'A pilgrim can’t find a way.  Press 5 (Tunnel) and drag through the rock toward the beacon, or 3 (Bridge) and drag across a gap.'));
await sleep(1200);
const covTip = await coverage();
await shot('tip');
await page.evaluate(() => { const t = window.hushUI.tips; t.t = 0.01; });
await sleep(800);
// tool menu
await tap('.phone .fab');
await sleep(500);
await shot('toolmenu');
const fanTargets = await page.evaluate(() => [...document.querySelectorAll('.fan .fitem, .fan .bkey')].map((e) => { const r = e.getBoundingClientRect(); return Math.min(r.width, r.height); }));
// Bridge: tap the item, then tap start + end on the ground
await tap('.fan .fitem:nth-child(2)');
const picked = await page.evaluate(() => window.hush.tools.tool);
await page.evaluate(() => { window.hush.economy.echo = 120; });
await page.touchscreen.tap(380, 250); await sleep(500);
await page.touchscreen.tap(560, 215); await sleep(900);
const bridge = await page.evaluate(() => ({ a: !!window.hush.tools.pathA, b: !!window.hush.tools.pathB, cost: window.hush.tools.pathCost(), confirm: document.querySelector('.pconfirm').className }));
await shot('bridge');
// ⋯ sheet
await page.evaluate(() => window.hush.tools.cancelPath());
await tap('.phone .more');
await shot('more');
await tap('.phone .more');
// pause
await page.evaluate(() => window.hushUI.setPaused(true));
await sleep(700);
await shot('pause');
const pauseFits = await page.evaluate(() => { const c = document.querySelector('.pcard'); const r = c?.getBoundingClientRect(); return r ? { top: r.top, bottom: r.bottom, vh: innerHeight } : null; });
console.log(JSON.stringify({ coveragePlay: covPlay, coverageWithTip: covTip, fanMinTargetPx: Math.min(...fanTargets), picked, bridge, titleFits, pauseFits, errors }, null, 1));
await browser.close();
