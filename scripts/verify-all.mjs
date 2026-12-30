#!/usr/bin/env node
/**
 * Verification script for FieldSense Mesh.
 * Runs package sync checks, build checks, unit tests, and optionally
 * OAW conformance and partner bridge checks.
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
const SYNC_PACKAGES_SCRIPT = path.join(ROOT, 'scripts/sync-packages.mjs');
const BUILD_NETWORK_SCRIPT = path.join(SKILL_DIR, 'scripts/build_network.mjs');
const CHECK_SITE_SCRIPT = path.join(ROOT, 'reference/agentic-web/conformance/check_site.mjs');
const CHECK_PARTNER_SCRIPT = path.join(SKILL_DIR, 'scripts/check_partner.mjs');

let exitCode = 0;
let passCount = 0;
let failCount = 0;

function stripAnsi(text) {
  return String(text || '').replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '');
}

function runNode(args, options = {}) {
  const result = spawnSync(process.execPath, args, {
    stdio: options.capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    cwd: options.cwd || ROOT,
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1', ...(options.env || {}) }
  });
  if (result.error) {
    throw new Error(`Failed to start node ${args[0] || ''}: ${result.error.message}`);
  }
  return result;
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
 * P0: Verify vendored packages are in sync without copying files.
 */
function checkPackageSync() {
  console.log('\n=== Package Vendor Sync Check ===\n');
  console.log('Running scripts/sync-packages.mjs --check...');
  const result = runNode([SYNC_PACKAGES_SCRIPT, '--check'], { capture: true });
  const output = stripAnsi(`${result.stdout || ''}\n${result.stderr || ''}`).trim();
  if (output) {
    console.log(output.split(/\r?\n/).map(line => `  ${line}`).join('\n'));
  }
  if (result.status === 0) {
    console.log('  ✓ PASS: vendored packages are in sync\n');
    passCount++;
    return true;
  }
  console.log(`  ✗ FAIL: sync-packages --check exited with status ${result.status}\n`);
  failCount++;
  return false;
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
 * Local-mode hub config still points at loopback partner URLs, so build_network
 * emits one "Before hosting:" note per partner. These are expected locally;
 * anything else (WARNING:, non-loopback URLs, notes on peer sites) is a failure.
 */
function isAllowedLocalBeforeHostingLine(originName, line) {
  if (originName !== 'hub') return false;
  const match = line.match(/^\s*Before hosting:\s+(http:\/\/[^\s]+)\s+works only on this machine\./);
  if (!match) return false;
  try {
    const url = new URL(match[1]);
    if (url.protocol !== 'http:') return false;
    if (url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') return false;
    const network = url.pathname.replace(/^\/+|\/+$/g, '');
    return ['agronomy_peer', 'coop_peer', 'outbreak_peer'].includes(network);
  } catch {
    return false;
  }
}

/**
 * P7.3.2: Run build_network.mjs --check on all 4 origins.
 */
function verifyNetworkBuilds() {
  console.log('\n=== P7.3.2: Network Build Checks ===\n');
  
  const origins = [
    { name: 'hub', hocon: 'fieldsense_hub.hocon' },
    { name: 'agronomy-peer', hocon: 'agronomy_peer.hocon' },
    { name: 'coop-peer', hocon: 'coop_peer.hocon' },
    { name: 'outbreak-peer', hocon: 'outbreak_peer.hocon' }
  ];
  
  let allPass = true;
  
  for (const origin of origins) {
    console.log(`Checking ${origin.name}...`);
    const result = runNode([
      BUILD_NETWORK_SCRIPT,
      origin.hocon,
      '--manifest', 'agent-manifest.json',
      '--check'
    ], { cwd: path.join(SITES_DIR, origin.name), capture: true });

    const combined = stripAnsi(`${result.stdout || ''}\n${result.stderr || ''}`);
    const lines = combined.split(/\r?\n/);
    if (combined.trim()) {
      console.log(lines.map(line => `    ${line}`).join('\n'));
    }

    const problems = [];
    if (result.status !== 0) {
      problems.push(`build_network --check exited with status ${result.status}`);
    }
    const warnings = lines.filter(line => line.includes('WARNING:'));
    if (warnings.length) {
      problems.push(`${warnings.length} WARNING: line(s) found`);
    }
    const beforeHosting = lines.filter(line => line.includes('Before hosting:'));
    const unexpectedNotes = beforeHosting.filter(
      line => !isAllowedLocalBeforeHostingLine(origin.name, line)
    );
    if (unexpectedNotes.length) {
      problems.push(`${unexpectedNotes.length} unexpected "Before hosting:" line(s) found`);
    }
    const allowedNotes = beforeHosting.length - unexpectedNotes.length;

    if (problems.length === 0) {
      const noteSummary = allowedNotes
        ? ` (${allowedNotes} expected local-mode hub note(s))`
        : '';
      console.log(`  ✓ PASS: ${origin.name} network build${noteSummary}\n`);
      passCount++;
    } else {
      console.log(`  ✗ FAIL: ${origin.name} network build: ${problems.join('; ')}\n`);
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
    const result = runNode(['--test', testFile]);
    
    if (result.status === 0) {
      console.log(`  ✓ PASS: ${testFile}\n`);
      passCount++;
    } else {
      console.log(`  ✗ FAIL: ${testFile} (exit ${result.status})\n`);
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
    const result = runNode([
      CHECK_SITE_SCRIPT,
      origin.url,
      '--local-site'
    ]);
    
    if (result.status === 0) {
      console.log(`  ✓ PASS: ${origin.name} conformance\n`);
      passCount++;
    } else {
      console.log(`  ✗ FAIL: ${origin.name} conformance (exit ${result.status})\n`);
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
    const result = runNode([
      CHECK_PARTNER_SCRIPT,
      partner.url,
      '--origin', partner.origin
    ]);
    
    if (result.status === 0) {
      console.log(`  ✓ PASS: ${partner.name}\n`);
      passCount++;
    } else {
      console.log(`  ✗ FAIL: ${partner.name} (exit ${result.status})\n`);
      failCount++;
      allPass = false;
    }
  }
  
  return allPass;
}

// Main execution
console.log('FieldSense Mesh Verification');
console.log('=============================');

// 0. Check vendored packages are in sync (read-only)
checkPackageSync();

// 1. Runtime integrity check (P7.3.1)
await verifyRuntimeIntegrity();

// 2. Network builds (P7.3.2)
verifyNetworkBuilds();

// 3. Unit tests (P7.3.3)
runAllTests();

// 4. Conformance + partner checks (only with --conformance flag)
if (process.argv.includes('--conformance')) {
  console.log('\nNote: Ensure dev servers are running: node scripts/dev-servers.mjs\n');
  runConformanceChecks();
  runPartnerChecks();
} else {
  console.log('\n--- OAW Conformance Checks ---');
  console.log('Note: Start servers first with: node scripts/dev-servers.mjs');
  console.log('Then run: node scripts/verify-all.mjs --conformance\n');
}

exitCode = failCount > 0 ? 1 : 0;

// Summary
console.log('\n=============================');
console.log(`Results: ${passCount} PASS, ${failCount} FAIL`);
console.log(exitCode === 0 ? 'Overall: PASS' : 'Overall: FAIL');
console.log('=============================\n');

process.exit(exitCode);
