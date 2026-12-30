import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const outRoot = path.resolve('portal-submission', 'builds');
fs.mkdirSync(outRoot, { recursive: true });
const viteBin = path.resolve('node_modules', 'vite', 'bin', 'vite.js');
const MAX_MOBILE_INITIAL_BYTES = 20 * 1024 * 1024;
const MAX_FILE_COUNT = 1500;

const targets = [
  { mode: 'production', outDir: 'dist', zipName: 'apex-fighter-standalone.zip', expectSdk: null },
  { mode: 'poki', outDir: 'dist-poki', zipName: 'apex-fighter-poki.zip', expectSdk: 'https://game-cdn.poki.com/scripts/v2/poki-sdk.js' },
  { mode: 'crazygames', outDir: 'dist-crazygames', zipName: 'apex-fighter-crazygames.zip', expectSdk: 'https://sdk.crazygames.com/crazygames-sdk-v3.js' },
];

function assertHtmlCompliance(htmlPath, target) {
  const html = fs.readFileSync(htmlPath, 'utf8');
  if (/src="\//.test(html) || /href="\/(?!\/)/.test(html)) {
    throw new Error(`${htmlPath} contains non-relative root path; portal builds require base: "./"`);
  }
  const hasPoki = html.includes('game-cdn.poki.com/scripts/v2/poki-sdk.js');
  const hasCg = html.includes('sdk.crazygames.com/crazygames-sdk-v3.js');
  if (target.expectSdk === null && (hasPoki || hasCg)) {
    throw new Error(`Standalone build ${htmlPath} leaked portal SDK script!`);
  }
  if (target.expectSdk && !html.includes(target.expectSdk)) {
    throw new Error(`${target.mode} build ${htmlPath} is missing expected SDK URL ${target.expectSdk}`);
  }
  if (html.includes('apex-build') || html.includes('test-unlock')) {
    throw new Error(`Release/portal build ${htmlPath} leaked test-unlock marker!`);
  }
  if (html.includes('/_vercel/insights') || html.includes('vercel-analytics') || html.includes('@vercel/analytics')) {
    throw new Error(`Release/portal build ${htmlPath} leaked Vercel Analytics markup!`);
  }
  const assetsDir = path.join(path.dirname(htmlPath), 'assets');
  if (fs.existsSync(assetsDir)) {
    for (const f of fs.readdirSync(assetsDir)) {
      if (!f.endsWith('.js')) continue;
      const js = fs.readFileSync(path.join(assetsDir, f), 'utf8');
      if (js.includes('TEST BUILD · ALL 6 UNLOCKED') || js.includes('CAREER · TEST (ALL 60)') || js.includes('apex_fighter_career_test_v1') || js.includes('__apexTestQa')) {
        throw new Error(`Release/portal bundle ${f} leaked test-unlock code!`);
      }
      if (js.includes('/_vercel/insights') || js.includes('va-script') || js.includes('@vercel/analytics')) {
        throw new Error(`Release/portal bundle ${f} leaked Vercel Analytics code!`);
      }
    }
  }
}

function zipDirectoryPosix(srcDir, zipPath) {
  if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);
  if (process.platform === 'win32') {
    const ps = [
      'Add-Type -AssemblyName System.IO.Compression.FileSystem;',
      `$src = '${path.resolve(srcDir).replaceAll("'", "''")}';`,
      `$zipPath = '${path.resolve(zipPath).replaceAll("'", "''")}';`,
      '$zip = [System.IO.Compression.ZipFile]::Open($zipPath, "Create");',
      'try {',
      '  Get-ChildItem -Path $src -Recurse -File | ForEach-Object {',
      '    $rel = $_.FullName.Substring($src.Length + 1).Replace("\\", "/");',
      '    [void][System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $_.FullName, $rel, "Optimal");',
      '  }',
      '} finally { $zip.Dispose(); }',
    ].join(' ');
    execFileSync('powershell', ['-NoProfile', '-Command', ps], { stdio: 'inherit' });
  } else {
    execFileSync('zip', ['-r', path.resolve(zipPath), '.'], { cwd: path.resolve(srcDir), stdio: 'inherit' });
  }
}

function countAndSizeFiles(dir) {
  let count = 0;
  let totalBytes = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const sub = countAndSizeFiles(full);
      count += sub.count;
      totalBytes += sub.totalBytes;
    } else {
      count += 1;
      totalBytes += fs.statSync(full).size;
    }
  }
  return { count, totalBytes };
}

for (const t of targets) {
  const args = t.mode === 'production' ? ['build'] : ['build', '--mode', t.mode];
  const zipPath = path.join(outRoot, t.zipName);
  console.log(`\n==> Building ${path.relative(process.cwd(), zipPath)} (vite ${args.join(' ')})`);
  execFileSync(process.execPath, [viteBin, ...args], {
    stdio: 'inherit',
    env: { ...process.env, VITE_ENABLE_VERCEL_ANALYTICS: 'false' },
  });
  assertHtmlCompliance(path.join(t.outDir, 'index.html'), t);
  const { count, totalBytes } = countAndSizeFiles(t.outDir);
  if (count > MAX_FILE_COUNT) throw new Error(`${t.outDir} exceeds ${MAX_FILE_COUNT} files (${count})`);
  if (totalBytes > MAX_MOBILE_INITIAL_BYTES) {
    throw new Error(`${t.outDir} raw size ${totalBytes} exceeds mobile 20 MB budget`);
  }
  zipDirectoryPosix(t.outDir, zipPath);
  const stat = fs.statSync(zipPath);
  console.log(`PASS ${path.relative(process.cwd(), zipPath)}: ${stat.size} bytes (${(stat.size / 1024).toFixed(1)} KiB zip, ${(totalBytes / 1024).toFixed(1)} KiB raw), ${count} files`);
}
