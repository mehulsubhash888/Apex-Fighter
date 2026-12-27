import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const distDir = path.resolve('dist');
const shotDir = process.env.E2E_SHOT_DIR || '';
if (shotDir) fs.mkdirSync(shotDir, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
};

const server = http.createServer((req, res) => {
  const cleanUrl = (req.url || '/').split('?')[0];
  const filePath = path.join(distDir, cleanUrl === '/' ? 'index.html' : cleanUrl);
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(404);
    res.end('Not found');
    return;
  }
  const ext = path.extname(filePath);
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
  fs.createReadStream(filePath).pipe(res);
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address();
const url = `http://127.0.0.1:${port}/`;

const consoleErrors = [];
const pageErrors = [];

let browser;
try {
  browser = await chromium.launch({
    channel: 'msedge',
    headless: true,
    args: [
      '--enable-unsafe-webgpu',
      '--ignore-gpu-blocklist',
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-webgl',
    ],
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.goto(url, { waitUntil: 'networkidle' });
  await page.waitForTimeout(2200);

  // Verify canvas exists and has active dimensions.
  const dims = await page.evaluate(() => {
    const g = document.getElementById('gpu-canvas');
    const h = document.getElementById('hud-canvas');
    return {
      gw: g ? g.width : 0,
      gh: g ? g.height : 0,
      hw: h ? h.width : 0,
      hh: h ? h.height : 0,
      hasGpu: Boolean(navigator.gpu),
    };
  });
  console.log('CANVAS_DIMS:', JSON.stringify(dims));
  if (dims.gw < 320 || dims.gh < 240) throw new Error('GPU canvas collapsed');

  // 1) Golden-hour SOLO-OFFLINE chase screenshot approaching APEX-ALPHA plateau.
  if (shotDir) await page.screenshot({ path: path.join(shotDir, 'final_day_solo.png') });

  // 2) Engage afterburner + throttle + bank + fire missile!
  await page.keyboard.press('KeyF');
  await page.keyboard.down('ShiftLeft');
  await page.waitForTimeout(900);
  await page.keyboard.up('ShiftLeft');
  await page.keyboard.down('KeyD');
  await page.waitForTimeout(450);
  await page.keyboard.up('KeyD');
  await page.keyboard.press('KeyJ');
  await page.waitForTimeout(550);
  if (shotDir) await page.screenshot({ path: path.join(shotDir, 'final_afterburner_missile.png') });

  // 3) Switch to live loopback MULTIPLAYER-SHARD mode & fast-forward sun toward dusk/night.
  await page.keyboard.press('Space');
  await page.keyboard.press('KeyF');
  await page.keyboard.press('KeyN');
  await page.keyboard.down('KeyT');
  await page.waitForTimeout(1600);
  await page.keyboard.up('KeyT');
  await page.waitForTimeout(700);
  if (shotDir) await page.screenshot({ path: path.join(shotDir, 'final_night_shard.png') });

  console.log('CONSOLE_ERRORS:', consoleErrors.length, JSON.stringify(consoleErrors));
  console.log('PAGE_ERRORS:', pageErrors.length, JSON.stringify(pageErrors));
  if (consoleErrors.length > 0 || pageErrors.length > 0) {
    process.exitCode = 1;
  }
} finally {
  if (browser) await browser.close();
  server.close();
}
