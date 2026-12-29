import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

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

function countFiles(dir) {
  let n = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) n += countFiles(full);
    else n += 1;
  }
  return n;
}

for (const t of targets) {
  const args = t.mode === 'production' ? ['build'] : ['build', '--mode', t.mode];
  console.log(`\n==> Building ${t.zipName} (vite ${args.join(' ')})`);
  execFileSync('npx', ['vite', ...args], { stdio: 'inherit', shell: process.platform === 'win32' });
  assertHtmlCompliance(path.join(t.outDir, 'index.html'), t);
  zipDirectoryPosix(t.outDir, t.zipName);
  const stat = fs.statSync(t.zipName);
  const files = countFiles(t.outDir);
  console.log(`PASS ${t.zipName}: ${stat.size} bytes (${(stat.size / 1024).toFixed(1)} KiB), ${files} files`);
}
