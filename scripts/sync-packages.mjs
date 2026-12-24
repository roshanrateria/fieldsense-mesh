#!/usr/bin/env node
/**
 * Syncs packages to site vendor directories for self-contained static hosting.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');

// Sync oaw-local-ml-action package files (excluding .map source maps)
const packageFiles = ['index.js', 'index.d.ts', 'README.md'];
const packageSrcDir = path.join(ROOT, 'packages/oaw-local-ml-action');
const packageDestDir = path.join(ROOT, 'sites/hub/vendor/oaw-local-ml-action');

if (!fs.existsSync(packageDestDir)) {
  fs.mkdirSync(packageDestDir, { recursive: true });
}

for (const file of packageFiles) {
  const src = path.join(packageSrcDir, file);
  const dest = path.join(packageDestDir, file);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, dest);
    console.log(`✓ Synced package: ${file}`);
  } else {
    console.warn(`⚠ Missing package file: ${file}`);
  }
}

// Sync ONNX Runtime Web files to hub vendor directory
const ortSrcDir = path.join(ROOT, 'node_modules/onnxruntime-web/dist');
const ortDestDir = path.join(ROOT, 'sites/hub/vendor/ort');

// Files needed for single-threaded WASM inference (no COOP/COEP required)
// Note: .map source maps excluded to reduce sync size
const ortFiles = [
  'ort.wasm.min.mjs',           // Main ESM entry point
  'ort-wasm-simd-threaded.mjs', // Worker glue
  'ort-wasm-simd-threaded.wasm' // WASM binary (SIMD, single-threaded compatible)
];

if (fs.existsSync(ortSrcDir)) {
  if (!fs.existsSync(ortDestDir)) {
    fs.mkdirSync(ortDestDir, { recursive: true });
  }
  
  for (const file of ortFiles) {
    const srcFile = path.join(ortSrcDir, file);
    const destFile = path.join(ortDestDir, file);
    if (fs.existsSync(srcFile)) {
      fs.copyFileSync(srcFile, destFile);
      const stats = fs.statSync(destFile);
      const sizeMB = (stats.size / (1024 * 1024)).toFixed(2);
      console.log(`✓ Synced ONNX: ${file} (${sizeMB} MB)`);
    } else {
      console.warn(`⚠ Missing ONNX file: ${file}`);
    }
  }
  
  // Verify no file exceeds 25 MiB (Cloudflare Pages limit)
  const files = fs.readdirSync(ortDestDir);
  for (const file of files) {
    const filePath = path.join(ortDestDir, file);
    const stats = fs.statSync(filePath);
    const sizeMB = stats.size / (1024 * 1024);
    if (sizeMB > 25) {
      console.error(`✗ ERROR: ${file} exceeds 25 MiB limit (${sizeMB.toFixed(2)} MiB)`);
      process.exit(1);
    }
  }
} else {
  console.warn('⚠ onnxruntime-web not found in node_modules - skipping ONNX sync');
}

console.log('\nSync complete.');
