import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const viteBin = path.resolve('node_modules', 'vite', 'bin', 'vite.js');
const outDir = 'dist-vercel';

console.log('\n==> Building Vercel-hosted web bundle with optional Web Analytics enabled (dist-vercel/)');
execFileSync(process.execPath, [viteBin, 'build', '--mode', 'vercel'], {
  stdio: 'inherit',
  env: { ...process.env, VITE_ENABLE_VERCEL_ANALYTICS: 'true' },
});

const assetsDir = path.join(outDir, 'assets');
const hasInsightsRef = fs.readdirSync(assetsDir)
  .filter((f) => f.endsWith('.js'))
  .some((f) => fs.readFileSync(path.join(assetsDir, f), 'utf8').includes('/_vercel/insights'));
if (!hasInsightsRef) {
  throw new Error('dist-vercel bundle is missing expected Vercel Web Analytics integration');
}
const html = fs.readFileSync(path.join(outDir, 'index.html'), 'utf8');
if (html.includes('poki-sdk.js') || html.includes('crazygames-sdk-v3.js') || html.includes('apex-build')) {
  throw new Error('dist-vercel bundle leaked portal SDK or test-unlock marker');
}
console.log('PASS dist-vercel/: Vercel Web Analytics enabled cleanly (zero portal/test leaks).');
