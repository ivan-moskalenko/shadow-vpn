import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(__dirname, 'dist');

const files = [
  'index.html',
  'styles.css',
  'app.js',
  'screens.js',
  'ring3d.js',
  'i18n.js',
  'configBuilder.js'
];

fs.rmSync(distDir, { recursive: true, force: true });
fs.mkdirSync(distDir, { recursive: true });

for (const file of files) {
  const src = path.join(rootDir, file);
  const dst = path.join(distDir, file);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, dst);
  }
}

const assetsSrc = path.join(rootDir, 'assets');
const assetsDst = path.join(distDir, 'assets');
if (fs.existsSync(assetsSrc)) {
  fs.cpSync(assetsSrc, assetsDst, { recursive: true });
}

const vendorSrc = path.join(rootDir, 'vendor');
const vendorDst = path.join(distDir, 'vendor');
if (fs.existsSync(vendorSrc)) {
  fs.cpSync(vendorSrc, vendorDst, { recursive: true });
}

console.log('[Android sync] Copied root web files & assets into Android/dist/');
