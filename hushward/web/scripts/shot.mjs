// Screenshot helper: node scripts/shot.mjs out.png [phone|desktop] [js to run before the shot] [waitMs]
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let pw;
try { pw = require('playwright'); } catch { pw = require('/opt/node22/lib/node_modules/playwright'); }
const [out = 'shot.png', mode = 'desktop', js = '', wait = '4000'] = process.argv.slice(2);
const browser = await pw.chromium.launch({ args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = mode === 'phone'
  ? await browser.newContext({ ...pw.devices['Pixel 7'], deviceScaleFactor: 1, viewport: { width: 915, height: 412 }, isMobile: true, hasTouch: true })
  : await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
page.on('pageerror', (e) => console.log('pageerror', String(e)));
page.on('console', (m) => { if (m.type() === 'error') console.log('console', m.text()); });
await page.goto(`http://localhost:4173/?quality=${mode === 'phone' ? 'phone' : 'high'}&save=shot${Date.now()}`);
await page.waitForFunction(() => window.hush?.ready, null, { timeout: 120000 });
if (js) console.log('eval:', await page.evaluate(js));
await page.waitForTimeout(+wait);
await page.screenshot({ path: out });
await browser.close();
