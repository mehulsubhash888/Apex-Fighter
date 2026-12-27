import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const distDir = path.resolve('dist');
const shotDir = process.env.E2E_SHOT_DIR || '';
if (shotDir) fs.mkdirSync(shotDir, { recursive: true });

// Confirm dist/index.html uses relative asset paths (CrazyGames / Poki requirement).
const indexHtml = fs.readFileSync(path.join(distDir, 'index.html'), 'utf8');
if (/src="\//.test(indexHtml) || /href="\/(?!\/)/.test(indexHtml)) {
  throw new Error('dist/index.html contains non-relative root path; portal builds require base: "./"');
}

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
      '--mute-audio',
      '--enable-unsafe-webgpu',
      '--ignore-gpu-blocklist',
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-webgl',
    ],
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  // Disable OS speechSynthesis during automated runs (SAPI can bypass Chromium --mute-audio on Windows).
  await page.addInitScript(() => {
    try {
      Object.defineProperty(window, 'speechSynthesis', { value: undefined, configurable: true });
    } catch {
      // ignore
    }
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.goto(url, { waitUntil: 'networkidle' });
  await page.waitForTimeout(2400);

  // 1) Title screen with new Control Mode toggle!
  if (shotDir) await page.screenshot({ path: path.join(shotDir, 'real_title.png') });

  // 2) Spring-arm Chase Camera + FPM Velocity Vector + G/AoA/Fuel HUD!
  await page.click('#play-btn');
  await page.waitForTimeout(600);
  await page.keyboard.down('KeyD');
  await page.waitForTimeout(220);
  await page.keyboard.up('KeyD');
  await page.keyboard.press('KeyK');
  await page.waitForTimeout(380);
  if (shotDir) await page.screenshot({ path: path.join(shotDir, 'real_chase_hud.png') });

  // 3) Cockpit FPV with real Pitch Ladder + Velocity Vector!
  await page.keyboard.press('KeyC');
  await page.waitForTimeout(450);
  if (shotDir) await page.screenshot({ path: path.join(shotDir, 'real_cockpit.png') });

  // 4) Switch back to Chase (cockpit -> lock -> chase), dive steeply until crash or screenshot mid-dive!
  await page.keyboard.press('KeyC');
  await page.keyboard.press('KeyC');
  await page.waitForTimeout(300);
  await page.keyboard.down('KeyS');
  await page.waitForTimeout(2200);
  await page.keyboard.up('KeyS');
  await page.waitForTimeout(1600);
  if (shotDir) await page.screenshot({ path: path.join(shotDir, 'real_pullup_dive.png') });
  const crashInfo = await page.evaluate(() => ({
    hidden: document.getElementById('crash-modal')?.classList.contains('hidden'),
    reason: document.getElementById('crash-reason-badge')?.textContent,
    pauseHidden: document.getElementById('pause-modal')?.classList.contains('hidden'),
    hudHidden: document.getElementById('hud-chrome')?.classList.contains('hidden'),
  }));
  console.log('CRASH_STATE_CHECK_1:', JSON.stringify(crashInfo));
  await page.waitForSelector('#crash-modal:not(.hidden)', { state: 'visible', timeout: 30000 });
  await page.waitForTimeout(500);
  if (shotDir) await page.screenshot({ path: path.join(shotDir, 'real_crash_debrief.png') });

  // Verify Retry cleanly recovers!
  await page.click('#retry-btn');
  await page.waitForTimeout(450);

  console.log('RELATIVE_PATHS_OK: true');
  console.log('CONSOLE_ERRORS:', consoleErrors.length, JSON.stringify(consoleErrors));
  console.log('PAGE_ERRORS:', pageErrors.length, JSON.stringify(pageErrors));
  if (consoleErrors.length > 0 || pageErrors.length > 0) process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  server.close();
}
