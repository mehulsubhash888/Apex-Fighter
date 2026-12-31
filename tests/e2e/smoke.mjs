import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const flags = new Set(process.argv.slice(2));
const forceWebGl2 = flags.has('--webgl2');
const mockPoki = flags.has('--mock-poki');
const mockCrazyGames = flags.has('--mock-crazygames');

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
  '.bin': 'application/octet-stream',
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
const glWarnings = [];
const launchArgs = [
  '--mute-audio',
  '--ignore-gpu-blocklist',
  '--use-gl=angle',
  '--use-angle=swiftshader',
  '--enable-webgl',
];
if (!forceWebGl2) launchArgs.push('--enable-unsafe-webgpu');

let browser;
try {
  browser = await chromium.launch({
    channel: 'msedge',
    headless: true,
    args: launchArgs,
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  // Disable OS speechSynthesis during automated runs (SAPI can bypass Chromium --mute-audio on Windows).
  await page.addInitScript(({ disableGpu, usePoki, useCg }) => {
    try { Object.defineProperty(window, 'speechSynthesis', { value: undefined, configurable: true }); } catch {}
    if (disableGpu) {
      try { Object.defineProperty(navigator, 'gpu', { value: undefined, configurable: true }); } catch {}
    }
    window.__apexSdkLog = [];
    if (usePoki) {
      window.PokiSDK = {
        init: async () => { window.__apexSdkLog.push('poki:init'); },
        gameLoadingFinished: () => { window.__apexSdkLog.push('poki:loadingFinished'); },
        gameplayStart: () => { window.__apexSdkLog.push('poki:gameplayStart'); },
        gameplayStop: () => { window.__apexSdkLog.push('poki:gameplayStop'); },
        commercialBreak: async (onStart) => { onStart?.(); window.__apexSdkLog.push('poki:commercialBreak'); },
        rewardedBreak: async (onStart) => { onStart?.(); window.__apexSdkLog.push('poki:rewardedBreak'); return true; },
      };
    }
    if (useCg) {
      window.CrazyGames = {
        SDK: {
          environment: 'local',
          init: async () => { window.__apexSdkLog.push('cg:init'); },
          game: {
            loadingStart: () => { window.__apexSdkLog.push('cg:loadingStart'); },
            loadingStop: () => { window.__apexSdkLog.push('cg:loadingStop'); },
            gameplayStart: () => { window.__apexSdkLog.push('cg:gameplayStart'); },
            gameplayStop: () => { window.__apexSdkLog.push('cg:gameplayStop'); },
            happytime: () => { window.__apexSdkLog.push('cg:happytime'); },
          },
          ad: {
            requestAd: (type, cbs) => {
              cbs?.adStarted?.();
              window.__apexSdkLog.push(`cg:ad:${type}`);
              cbs?.adFinished?.();
            },
          },
        },
      };
    }
  }, { disableGpu: forceWebGl2, usePoki: mockPoki, useCg: mockCrazyGames });

  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
    if (msg.type() === 'warning' && msg.text().includes('WEBGL2_INIT_FAILED')) glWarnings.push(msg.text());
  });
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.goto(url, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => {
    const el = document.getElementById('boot-loader');
    return !el || el.classList.contains('done');
  }, null, { timeout: 25000 });
  await page.waitForTimeout(400);
  if (shotDir) await page.screenshot({ path: path.join(shotDir, 'real_title.png') });

  // Opening the website must always stay on the clean Home screen (no auto tutorial or crash popup).
  await page.waitForSelector('#title-overlay:not(.hidden)', { state: 'visible', timeout: 10000 });
  const homeLeak = await page.evaluate(() => ({
    tutVisible: !(document.getElementById('tutorial-next-btn')?.closest('.hidden')),
    crashVisible: !(document.getElementById('crash-modal')?.classList.contains('hidden')),
    victoryVisible: !(document.getElementById('victory-modal')?.classList.contains('hidden')),
  }));
  if (homeLeak.crashVisible || homeLeak.victoryVisible) {
    throw new Error(`Unexpected gameplay popup on Home screen: ${JSON.stringify(homeLeak)}`);
  }
  const tutNext = page.locator('#tutorial-next-btn');
  const tutSkip = page.locator('#tutorial-skip-btn');
  if (await tutNext.isVisible()) {
    throw new Error('Tutorial must not auto-open while browsing Home screen');
  }

  // Launch Quick Play deliberately via Career screen, then complete compulsory first-time tutorial.
  await page.click('#career-open-btn');
  await page.waitForSelector('#play-btn', { state: 'visible', timeout: 10000 });
  await page.click('#play-btn');
  await page.waitForTimeout(300);
  if (await tutNext.isVisible()) {
    if (await tutSkip.isVisible()) {
      throw new Error('Compulsory first-time tutorial must hide #tutorial-skip-btn');
    }
    for (let s = 0; s < 5; s++) {
      await tutNext.click();
      await page.waitForTimeout(140);
    }
    await page.waitForTimeout(200);
  } else if (await tutSkip.isVisible()) {
    await tutSkip.click();
    await page.waitForTimeout(200);
  }
  await page.waitForTimeout(300);
  await page.keyboard.press('F3');
  await page.keyboard.down('KeyD');
  await page.waitForTimeout(220);
  await page.keyboard.up('KeyD');
  await page.keyboard.press('KeyK');
  await page.waitForTimeout(380);
  if (shotDir) await page.screenshot({ path: path.join(shotDir, 'real_chase_hud.png') });

  await page.keyboard.press('KeyC');
  await page.waitForTimeout(450);
  if (shotDir) await page.screenshot({ path: path.join(shotDir, 'real_cockpit.png') });

  // Return to chase view (4-mode cycle: CHASE -> COCKPIT -> FRONT -> LOCK -> CHASE) and hold dive.
  // Use portal-fast (Digit1) + 640x360 during the dive only so headless SwiftShader executes the ~95 fixed-dt
  // frames needed under GAME_TIME_SCALE=0.58 + 1.6s debrief delay in ~18-22s instead of ~95s.
  // Flight physics, clampedFrameDt, input handling, and crash assertions remain completely unchanged.
  await page.keyboard.press('KeyC');
  await page.keyboard.press('KeyC');
  await page.keyboard.press('KeyC');
  await page.waitForTimeout(300);
  await page.setViewportSize({ width: 640, height: 360 });
  await page.keyboard.press('Digit1');
  await page.evaluate(() => {
    window.__smokeRafs = 0;
    const orig = window.requestAnimationFrame.bind(window);
    window.__smokeOrigRaf = orig;
    window.requestAnimationFrame = (cb) => orig((ts) => {
      window.__smokeRafs += 1;
      cb(ts);
    });
  });
  const diveStartMs = Date.now();
  await page.keyboard.down('KeyS');
  try {
    await page.waitForSelector('#crash-modal:not(.hidden)', { state: 'visible', timeout: 60000 });
  } catch (err) {
    const diag = await page.evaluate(() => ({
      rafs: window.__smokeRafs ?? -1,
      canvasW: document.getElementById('gpu-canvas')?.width ?? -1,
      canvasH: document.getElementById('gpu-canvas')?.height ?? -1,
      qualityBtn: (document.getElementById('quality-btn')?.textContent ?? '').trim(),
      hudHidden: document.getElementById('hud-chrome')?.classList.contains('hidden') ?? true,
      crashHidden: document.getElementById('crash-modal')?.classList.contains('hidden') ?? true,
      reason: (document.getElementById('crash-reason-badge')?.textContent ?? '').trim(),
    }));
    throw new Error(`Timed out waiting for #crash-modal after ${Date.now() - diveStartMs}ms: ${JSON.stringify(diag)}`, { cause: err });
  } finally {
    await page.keyboard.up('KeyS');
    await page.evaluate(() => {
      if (window.__smokeOrigRaf) {
        window.requestAnimationFrame = window.__smokeOrigRaf;
        delete window.__smokeOrigRaf;
      }
    });
  }
  const diveElapsedMs = Date.now() - diveStartMs;
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.waitForTimeout(250);
  if (shotDir) await page.screenshot({ path: path.join(shotDir, 'real_crash_debrief.png') });

  const crashState = await page.evaluate(() => ({
    crashHidden: document.getElementById('crash-modal')?.classList.contains('hidden') ?? true,
    reason: (document.getElementById('crash-reason-badge')?.textContent ?? '').trim(),
    hudHidden: document.getElementById('hud-chrome')?.classList.contains('hidden') ?? true,
    diveRafs: window.__smokeRafs ?? -1,
  }));
  console.log('CRASH_STATE:', JSON.stringify({ ...crashState, diveElapsedMs }));
  if (crashState.crashHidden || crashState.reason.length === 0) {
    throw new Error(`Crash modal verification failed: ${JSON.stringify(crashState)}`);
  }

  // Verify Retry cleanly recovers (and triggers post-first-sortie interstitial hook on mocked portals).
  await page.click('#retry-btn');
  await page.waitForTimeout(500);
  const retryState = await page.evaluate(() => ({
    crashHidden: document.getElementById('crash-modal')?.classList.contains('hidden') ?? false,
    hudHidden: document.getElementById('hud-chrome')?.classList.contains('hidden') ?? true,
  }));
  console.log('RETRY_STATE:', JSON.stringify(retryState));
  if (!retryState.crashHidden || retryState.hudHidden) {
    throw new Error(`Retry recovery verification failed: ${JSON.stringify(retryState)}`);
  }

  const sdkLog = await page.evaluate(() => window.__apexSdkLog || []);
  if (mockPoki) {
    for (const ev of ['poki:init', 'poki:loadingFinished', 'poki:gameplayStart', 'poki:gameplayStop', 'poki:commercialBreak']) {
      if (!sdkLog.includes(ev)) throw new Error(`Missing expected Poki SDK event: ${ev} in ${JSON.stringify(sdkLog)}`);
    }
  }
  if (mockCrazyGames) {
    for (const ev of ['cg:init', 'cg:loadingStart', 'cg:loadingStop', 'cg:gameplayStart', 'cg:gameplayStop', 'cg:ad:midgame']) {
      if (!sdkLog.includes(ev)) throw new Error(`Missing expected CrazyGames SDK event: ${ev} in ${JSON.stringify(sdkLog)}`);
    }
  }

  console.log('MODE:', forceWebGl2 ? 'webgl2' : 'webgpu', mockPoki ? '+mock-poki' : mockCrazyGames ? '+mock-crazygames' : '');
  console.log('SDK_LOG:', JSON.stringify(sdkLog));
  console.log('RELATIVE_PATHS_OK: true');
  console.log('GL_WARNINGS:', glWarnings.length, JSON.stringify(glWarnings));
  console.log('CONSOLE_ERRORS:', consoleErrors.length, JSON.stringify(consoleErrors));
  console.log('PAGE_ERRORS:', pageErrors.length, JSON.stringify(pageErrors));
  if (consoleErrors.length > 0 || pageErrors.length > 0 || glWarnings.length > 0) process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  server.close();
}
