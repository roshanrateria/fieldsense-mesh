#!/usr/bin/env node
/**
 * Syncs packages to site vendor directories for self-contained static hosting.
 *
 * Usage:
 *   node scripts/sync-packages.mjs          # copy sources and prune stale source maps
 *   node scripts/sync-packages.mjs --check  # verify vendored copies are in sync (no writes)
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const checkOnly = process.argv.includes('--check');

let failures = 0;

function sha256(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function syncFile(src, dest, label) {
  const relativeDest = path.relative(ROOT, dest);
  if (!fs.existsSync(src)) {
    console.error(`✗ Missing source: ${path.relative(ROOT, src)}`);
    failures += 1;
    return;
  }
  if (checkOnly) {
    if (!fs.existsSync(dest)) {
      console.error(`✗ Missing synced file: ${relativeDest}`);
      failures += 1;
      return;
    }
    if (sha256(src) !== sha256(dest)) {
      console.error(`✗ Out of sync: ${relativeDest}`);
      failures += 1;
      return;
    }
    console.log(`✓ Up to date: ${relativeDest}`);
    return;
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
  const stats = fs.statSync(dest);
  console.log(`✓ Synced ${label}: ${path.basename(dest)} (${(stats.size / (1024 * 1024)).toFixed(2)} MB)`);
}

function pruneSourceMaps(dir, label) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      pruneSourceMaps(fullPath, label);
    } else if (entry.name.endsWith('.map')) {
      const relativePath = path.relative(ROOT, fullPath);
      if (checkOnly) {
        console.error(`✗ Source map must not be deployed: ${relativePath}`);
        failures += 1;
      } else {
        fs.unlinkSync(fullPath);
        console.log(`✓ Removed ${label} source map: ${relativePath}`);
      }
    }
  }
}

// Sync oaw-local-ml-action package files (excluding .map source maps)
const packageFiles = ['index.js', 'index.d.ts', 'README.md'];
const packageSrcDir = path.join(ROOT, 'packages/oaw-local-ml-action');
const packageDestDir = path.join(ROOT, 'sites/hub/vendor/oaw-local-ml-action');

if (!checkOnly) {
  fs.mkdirSync(packageDestDir, { recursive: true });
}

pruneSourceMaps(packageDestDir, 'package');
for (const file of packageFiles) {
  syncFile(path.join(packageSrcDir, file), path.join(packageDestDir, file), 'package');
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

if (!checkOnly) {
  fs.mkdirSync(ortDestDir, { recursive: true });
}

pruneSourceMaps(ortDestDir, 'ONNX');

if (fs.existsSync(ortSrcDir)) {
  for (const file of ortFiles) {
    syncFile(path.join(ortSrcDir, file), path.join(ortDestDir, file), 'ONNX');
  }
} else if (checkOnly) {
  console.error('✗ onnxruntime-web not found in node_modules');
  failures += 1;
} else {
  console.warn('⚠ onnxruntime-web not found in node_modules - skipping ONNX sync');
}

// Verify no vendored file exceeds 25 MiB (Cloudflare Pages limit)
if (fs.existsSync(ortDestDir)) {
  for (const entry of fs.readdirSync(ortDestDir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const filePath = path.join(ortDestDir, entry.name);
    const stats = fs.statSync(filePath);
    const sizeMB = stats.size / (1024 * 1024);
    if (sizeMB > 25) {
      console.error(`✗ ERROR: ${entry.name} exceeds 25 MiB limit (${sizeMB.toFixed(2)} MiB)`);
      failures += 1;
    }
  }
}

if (failures > 0) {
  console.error(`\nSync ${checkOnly ? 'check' : 'operation'} failed with ${failures} error(s).`);
  process.exit(1);
}

console.log(checkOnly ? '\n✓ Vendor files are in sync.' : '\nSync complete.');
