import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const outRoot = path.resolve('portal-submission', 'builds');
fs.mkdirSync(outRoot, { recursive: true });
const viteBin = path.resolve('node_modules', 'vite', 'bin', 'vite.js');
const outDir = 'dist-test-unlock';
const zipPath = path.join(outRoot, 'apex-fighter-test-unlock.zip');

console.log('\n==> Building test-only all-unlocked bundle (dist-test-unlock/)');
execFileSync(process.execPath, [viteBin, 'build', '--mode', 'test-unlock'], { stdio: 'inherit' });

const html = fs.readFileSync(path.join(outDir, 'index.html'), 'utf8');
if (!html.includes('content="test-unlock"')) {
  throw new Error('dist-test-unlock/index.html is missing test-unlock marker');
}
if (html.includes('poki-sdk.js') || html.includes('crazygames-sdk-v3.js')) {
  throw new Error('Test-only build must not include portal SDK scripts');
}
if (html.includes('/_vercel/insights') || html.includes('vercel-analytics') || html.includes('@vercel/analytics')) {
  throw new Error('Test-only build must not include Vercel Analytics');
}

const assetsDir = path.join(outDir, 'assets');
const jsFiles = fs.readdirSync(assetsDir).filter((f) => f.endsWith('.js'));
const foundMarker = jsFiles
  .some((f) => fs.readFileSync(path.join(assetsDir, f), 'utf8').includes('TEST BUILD · ALL 6 UNLOCKED'));
if (!foundMarker) {
  throw new Error('dist-test-unlock bundle is missing expected all-unlocked test UI marker');
}
for (const f of jsFiles) {
  const js = fs.readFileSync(path.join(assetsDir, f), 'utf8');
  if (js.includes('/_vercel/insights') || js.includes('va-script') || js.includes('@vercel/analytics')) {
    throw new Error(`Test-only bundle ${f} leaked Vercel Analytics code!`);
  }
}

if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);
if (process.platform === 'win32') {
  const ps = [
    'Add-Type -AssemblyName System.IO.Compression.FileSystem;',
    `$src = '${path.resolve(outDir).replaceAll("'", "''")}';`,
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
  execFileSync('zip', ['-r', path.resolve(zipPath), '.'], { cwd: path.resolve(outDir), stdio: 'inherit' });
}

const stat = fs.statSync(zipPath);
console.log(`PASS ${path.relative(process.cwd(), zipPath)}: ${stat.size} bytes (${(stat.size / 1024).toFixed(1)} KiB zip)`);
