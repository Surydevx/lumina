import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const rootDir = resolve(__dirname, '..');

const source = resolve(
  rootDir,
  'node_modules/pdfjs-dist/build/pdf.worker.min.mjs',
);
const publicDir = resolve(rootDir, 'public');
const destination = resolve(publicDir, 'pdf.worker.min.mjs');

if (!existsSync(source)) {
  console.error(
    `[copy-pdf-worker] Missing PDF.js worker at ${source}. Run "npm install" first.`,
  );
  process.exit(1);
}

mkdirSync(publicDir, { recursive: true });
copyFileSync(source, destination);
console.log('[copy-pdf-worker] Copied pdf.worker.min.mjs to public/.');