import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const distDir = path.resolve('dist');
const shotDir = process.env.E2E_SHOT_DIR || '';
if (shotDir) fs.mkdirSync(shotDir, { recursive: true });

// Confirm dist/index.html uses relative asset paths (CrazyGames requirement).
const indexHtml = fs.readFileSync(path.join(distDir, 'index.html'), 'utf8');
if (/src="\//.test(indexHtml) || /href="\/(?!\/)/.test(indexHtml)) {
  throw new Error('dist/index.html contains non-relative root path; CrazyGames requires base: "./"');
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
  await page.waitForTimeout(2400);

  // 1) Title / Launch Screen live cinematic orbit flyover!
  if (shotDir) await page.screenshot({ path: path.join(shotDir, 'overhaul_title.png') });

  // Launch Sortie!
  await page.click('#play-btn');
  await page.waitForTimeout(600);

  // Climb slightly with W (verifying reversed Y-axis), bank, fire cannon/missile/flares!
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(340);
  await page.keyboard.up('KeyW');
  await page.keyboard.down('ArrowRight');
  await page.waitForTimeout(250);
  await page.keyboard.up('ArrowRight');
  await page.keyboard.down('Space');
  await page.waitForTimeout(320);
  await page.keyboard.press('KeyJ');
  await page.keyboard.press('KeyX');
  await page.waitForTimeout(450);
  await page.keyboard.up('Space');
  if (shotDir) await page.screenshot({ path: path.join(shotDir, 'overhaul_combat.png') });

  // 3) Cockpit view + debug telemetry off vs sunset shard view.
  await page.keyboard.press('KeyC');
  await page.waitForTimeout(450);
  if (shotDir) await page.screenshot({ path: path.join(shotDir, 'overhaul_cockpit.png') });

  // 4) Switch back to Chase + Shard Loopback + fast-forward sunset + F3 Debug!
  await page.keyboard.press('KeyC');
  await page.keyboard.press('KeyN');
  await page.keyboard.press('F3');
  await page.keyboard.down('KeyT');
  await page.waitForTimeout(1400);
  await page.keyboard.up('KeyT');
  await page.waitForTimeout(650);
  if (shotDir) await page.screenshot({ path: path.join(shotDir, 'overhaul_sunset_shard.png') });

  console.log('RELATIVE_PATHS_OK: true');
  console.log('CONSOLE_ERRORS:', consoleErrors.length, JSON.stringify(consoleErrors));
  console.log('PAGE_ERRORS:', pageErrors.length, JSON.stringify(pageErrors));
  if (consoleErrors.length > 0 || pageErrors.length > 0) process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  server.close();
}
