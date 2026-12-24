#!/usr/bin/env node
/**
 * Verification script for FieldSense Mesh.
 * Runs build checks, unit tests, and OAW conformance checks.
 * 
 * Usage:
 *   node scripts/verify-all.mjs           # Build checks and unit tests only
 *   node scripts/verify-all.mjs --conformance  # Full verification including conformance checks
 */

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const SITES_DIR = path.join(ROOT, 'sites');
const SKILL_DIR = path.join(ROOT, 'reference/agentic-web/skills/agentify-website');
const REFERENCE_RUNTIME = path.join(SKILL_DIR, 'runtime');

let exitCode = 0;
let passCount = 0;
let failCount = 0;

function runCommand(cmd, args, options = {}) {
  const result = spawnSync(cmd, args, {
    stdio: 'inherit',
    shell: true,
    cwd: options.cwd || ROOT,
    ...options
  });
  return result.status;
}

function runCommandCapture(cmd, args, options = {}) {
  const result = spawnSync(cmd, args, {
    stdio: ['pipe', 'pipe', 'pipe'],
    shell: true,
    cwd: options.cwd || ROOT,
    encoding: 'utf8',
    ...options
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

/**
 * Compare two directories recursively, returning list of differences.
 * Returns { match: boolean, differences: string[] }
 */
async function compareDirectories(dir1, dir2, relativePath = '') {
  const differences = [];
  
  const entries1 = await fsp.readdir(dir1, { withFileTypes: true }).catch(() => []);
  const entries2 = await fsp.readdir(dir2, { withFileTypes: true }).catch(() => []);
  
  const names1 = new Set(entries1.filter(e => e.isFile()).map(e => e.name));
  const names2 = new Set(entries2.filter(e => e.isFile()).map(e => e.name));
  
  // Check for missing files
  for (const name of names1) {
    if (!names2.has(name)) {
      differences.push(`Missing: ${path.join(relativePath, name)}`);
    }
  }
  
  for (const name of names2) {
    if (!names1.has(name)) {
      differences.push(`Extra: ${path.join(relativePath, name)}`);
    }
  }
  
  // Compare common files
  for (const name of names1) {
    if (!names2.has(name)) continue;
    
    const file1 = path.join(dir1, name);
    const file2 = path.join(dir2, name);
    
    try {
      const content1 = await fsp.readFile(file1, 'utf8');
      const content2 = await fsp.readFile(file2, 'utf8');
      
      if (content1 !== content2) {
        differences.push(`Modified: ${path.join(relativePath, name)}`);
      }
    } catch {
      differences.push(`Error reading: ${path.join(relativePath, name)}`);
    }
  }
  
  // Recursively check subdirectories
  const subdirs1 = entries1.filter(e => e.isDirectory()).map(e => e.name);
  const subdirs2 = new Set(entries2.filter(e => e.isDirectory()).map(e => e.name));
  
  for (const subdir of subdirs1) {
    if (subdirs2.has(subdir)) {
      const subDiff = await compareDirectories(
        path.join(dir1, subdir),
        path.join(dir2, subdir),
        path.join(relativePath, subdir)
      );
      if (subDiff.differences && subDiff.differences.length > 0) {
        for (const d of subDiff.differences) {
          differences.push(d);
        }
      }
    }
  }
  
  return { match: differences.length === 0, differences };
}

/**
 * P7.3.1: Verify runtime/ directories match reference exactly.
 */
async function verifyRuntimeIntegrity() {
  console.log('\n=== P7.3.1: Runtime Integrity Check ===\n');
  console.log(`Reference: ${path.relative(ROOT, REFERENCE_RUNTIME)}\n`);
  
  const sites = ['hub', 'agronomy-peer', 'coop-peer', 'outbreak-peer'];
  let allMatch = true;
  
  for (const site of sites) {
    const siteRuntime = path.join(SITES_DIR, site, 'runtime');
    console.log(`Checking ${site}/runtime/...`);
    
    if (!fs.existsSync(siteRuntime)) {
      console.log(`  ✗ FAIL: runtime/ directory not found`);
      failCount++;
      allMatch = false;
      continue;
    }
    
    const result = await compareDirectories(REFERENCE_RUNTIME, siteRuntime);
    
    if (result.match) {
      console.log(`  ✓ PASS: Matches reference runtime`);
      passCount++;
    } else {
      console.log(`  ✗ FAIL: Runtime modified!`);
      for (const diff of result.differences.slice(0, 10)) {
        console.log(`    ${diff}`);
      }
      if (result.differences.length > 10) {
        console.log(`    ... and ${result.differences.length - 10} more`);
      }
      failCount++;
      allMatch = false;
    }
  }
  
  return allMatch;
}

/**
 * P7.3.2: Run build_network.mjs --check on all 4 origins.
 */
function verifyNetworkBuilds() {
  console.log('\n=== P7.3.2: Network Build Check ===\n');
  
  const origins = [
    { name: 'hub', hocon: 'fieldsense_hub.hocon' },
    { name: 'agronomy-peer', hocon: 'agronomy_peer.hocon' },
    { name: 'coop-peer', hocon: 'coop_peer.hocon' },
    { name: 'outbreak-peer', hocon: 'outbreak_peer.hocon' }
  ];
  
  let allPass = true;
  
  for (const origin of origins) {
    console.log(`Building ${origin.name}...`);
    const result = runCommand('node', [
      path.join(SKILL_DIR, 'scripts/build_network.mjs'),
      origin.hocon,
      '--manifest', 'agent-manifest.json',
      '--check'
    ], { cwd: path.join(SITES_DIR, origin.name) });
    
    if (result === 0) {
      console.log(`  ✓ PASS: ${origin.name} network build\n`);
      passCount++;
    } else {
      console.log(`  ✗ FAIL: ${origin.name} network build\n`);
      failCount++;
      allPass = false;
    }
  }
  
  return allPass;
}

/**
 * P7.3.3: Run ALL node --test suites.
 */
function runAllTests() {
  console.log('\n=== P7.3.3: Unit Test Suites ===\n');
  
  const testFiles = [
    'packages/oaw-local-ml-action/test.js',
    'sites/agronomy-peer/test.js',
    'sites/coop-peer/test.js',
    'sites/outbreak-peer/test.js'
  ];
  
  let allPass = true;
  
  for (const testFile of testFiles) {
    const fullPath = path.join(ROOT, testFile);
    if (!fs.existsSync(fullPath)) {
      console.log(`⊘ SKIP: ${testFile} not found`);
      continue;
    }
    
    console.log(`Testing ${testFile}...`);
    const result = runCommand('node', ['--test', testFile]);
    
    if (result === 0) {
      console.log(`  ✓ PASS: ${testFile}\n`);
      passCount++;
    } else {
      console.log(`  ✗ FAIL: ${testFile}\n`);
      failCount++;
      allPass = false;
    }
  }
  
  return allPass;
}

/**
 * P7.3.4: Run check_site.mjs on all 4 origins.
 */
function runConformanceChecks() {
  console.log('\n=== P7.3.4: OAW Conformance Checks ===\n');
  
  // check_site.mjs --local-site only supports localhost/127.0.0.1/[::1]
  // We use localhost with distinct ports since Windows netsh loopback isolation is unreliable
  const origins = [
    { name: 'hub', url: 'http://localhost:4101/' },
    { name: 'agronomy-peer', url: 'http://localhost:4102/' },
    { name: 'coop-peer', url: 'http://localhost:4103/' },
    { name: 'outbreak-peer', url: 'http://localhost:4104/' }
  ];
  
  let allPass = true;
  
  for (const origin of origins) {
    console.log(`Checking ${origin.name} (${origin.url})...`);
    const result = runCommand('node', [
      path.join(ROOT, 'reference/agentic-web/conformance/check_site.mjs'),
      origin.url,
      '--local-site'
    ]);
    
    if (result === 0) {
      console.log(`  ✓ PASS: ${origin.name} conformance\n`);
      passCount++;
    } else {
      console.log(`  ✗ FAIL: ${origin.name} conformance\n`);
      failCount++;
      allPass = false;
    }
  }
  
  return allPass;
}

/**
 * P7.3.5: Run check_partner.mjs on all 3 peer bridges.
 */
function runPartnerChecks() {
  console.log('\n=== P7.3.5: Partner Bridge Checks ===\n');
  
  // Use localhost with distinct ports since Windows netsh loopback isolation is unreliable
  const partners = [
    { name: 'Hub → Agronomy', url: 'http://localhost:4102/agronomy_peer', origin: 'http://localhost:4101' },
    { name: 'Hub → Co-op', url: 'http://localhost:4103/coop_peer', origin: 'http://localhost:4101' },
    { name: 'Hub → Outbreak', url: 'http://localhost:4104/outbreak_peer', origin: 'http://localhost:4101' }
  ];
  
  let allPass = true;
  
  for (const partner of partners) {
    console.log(`Checking ${partner.name}...`);
    const result = runCommand('node', [
      path.join(SKILL_DIR, 'scripts/check_partner.mjs'),
      partner.url,
      '--origin', partner.origin
    ]);
    
    if (result === 0) {
      console.log(`  ✓ PASS: ${partner.name}\n`);
      passCount++;
    } else {
      console.log(`  ✗ FAIL: ${partner.name}\n`);
      failCount++;
      allPass = false;
    }
  }
  
  return allPass;
}

/**
 * Sync packages to vendor directories.
 */
function syncPackages() {
  console.log('\n=== Syncing Packages ===\n');
  
  const src = path.join(ROOT, 'packages/oaw-local-ml-action/index.js');
  const dest = path.join(ROOT, 'sites/hub/vendor/oaw-local-ml-action/index.js');
  const destDir = path.dirname(dest);
  
  if (!fs.existsSync(destDir)) fs.mkdirSync(destDir, { recursive: true });
  fs.copyFileSync(src, dest);
  console.log(`✓ Synced to ${path.relative(ROOT, dest)}\n`);
}

// Main execution
console.log('FieldSense Mesh Verification');
console.log('=============================');

// 0. Sync packages
syncPackages();

// 1. Runtime integrity check (P7.3.1)
const runtimeOk = await verifyRuntimeIntegrity();

// 2. Network builds (P7.3.2)
const buildsOk = verifyNetworkBuilds();

// 3. Unit tests (P7.3.3)
const testsOk = runAllTests();

// 4. Conformance checks (only with --conformance flag)
if (process.argv.includes('--conformance')) {
  console.log('\nNote: Ensure dev servers are running: node scripts/dev-servers.mjs\n');
  
  const conformanceOk = runConformanceChecks();
  
  // 5. Partner checks (P7.3.5)
  const partnersOk = runPartnerChecks();
  
  if (!runtimeOk || !buildsOk || !testsOk || !conformanceOk || !partnersOk) {
    exitCode = 1;
  }
} else {
  console.log('\n--- OAW Conformance Checks ---');
  console.log('Note: Start servers first with: node scripts/dev-servers.mjs');
  console.log('Then run: node scripts/verify-all.mjs --conformance\n');
  
  if (!runtimeOk || !buildsOk || !testsOk) {
    exitCode = 1;
  }
}

// Summary
console.log('\n=============================');
console.log(`Results: ${passCount} PASS, ${failCount} FAIL`);
console.log(exitCode === 0 ? 'Overall: PASS' : 'Overall: FAIL');
console.log('=============================\n');

process.exit(exitCode);
