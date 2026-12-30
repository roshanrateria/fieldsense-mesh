#!/usr/bin/env node
/**
 * Deploy FieldSense Mesh to Cloudflare Pages and verify the live deployment.
 *
 * Usage:
 *   node scripts/deploy-cloudflare.mjs --dry-run
 *   node scripts/deploy-cloudflare.mjs
 *   node scripts/deploy-cloudflare.mjs --prefix my-mesh --dry-run
 *   node scripts/deploy-cloudflare.mjs --hub my-hub --agronomy my-agronomy \
 *     --coop my-coop --outbreak my-outbreak
 *
 * Options:
 *   --prefix <name>     Project name prefix (default: fieldsense-mesh)
 *   --hub <name>        Explicit hub Pages project name
 *   --agronomy <name>   Explicit agronomy Pages project name
 *   --coop <name>       Explicit co-op Pages project name
 *   --outbreak <name>   Explicit outbreak Pages project name
 *   --dry-run           Pre-flight and simulate production config on a temp copy.
 *                       Does not call wrangler or modify repository files.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const SITES_DIR = path.join(ROOT, 'sites');
const SKILL_DIR = path.join(ROOT, 'reference/agentic-web/skills/agentify-website');
const BUILD_SCRIPT = path.join(SKILL_DIR, 'scripts/build_network.mjs');
const CHECK_SITE_SCRIPT = path.join(ROOT, 'reference/agentic-web/conformance/check_site.mjs');
const CHECK_PARTNER_SCRIPT = path.join(SKILL_DIR, 'scripts/check_partner.mjs');
const CONFIGURE_SCRIPT = path.join(ROOT, 'scripts/configure-origins.mjs');
const SYNC_PACKAGES_SCRIPT = path.join(ROOT, 'scripts/sync-packages.mjs');

const DEFAULT_PREFIX = 'fieldsense-mesh';
const MAX_SITE_FILE_BYTES = 25 * 1024 * 1024;
const LIVE_DISCOVERY_ATTEMPTS = 12;
const LIVE_DISCOVERY_DELAY_MS = 2500;

const SITE_DEFS = [
  { key: 'hub', label: 'Hub', dir: 'hub', hocon: 'fieldsense_hub.hocon', network: 'fieldsense_hub' },
  { key: 'agronomy', label: 'Agronomy Peer', dir: 'agronomy-peer', hocon: 'agronomy_peer.hocon', network: 'agronomy_peer' },
  { key: 'coop', label: 'Co-op Peer', dir: 'coop-peer', hocon: 'coop_peer.hocon', network: 'coop_peer' },
  { key: 'outbreak', label: 'Outbreak Peer', dir: 'outbreak-peer', hocon: 'outbreak_peer.hocon', network: 'outbreak_peer' }
];

function usage() {
  return [
    'Usage: node scripts/deploy-cloudflare.mjs [options]',
    '',
    'Options:',
    `  --prefix <name>     Project name prefix (default: ${DEFAULT_PREFIX})`,
    '  --hub <name>        Explicit hub Pages project name',
    '  --agronomy <name>   Explicit agronomy Pages project name',
    '  --coop <name>       Explicit co-op Pages project name',
    '  --outbreak <name>   Explicit outbreak Pages project name',
    '  --dry-run           Run pre-flight and prod simulation on a temporary copy only',
    '  --help, -h          Show this help'
  ].join('\n');
}

function validateProjectName(name, label) {
  const value = String(name || '');
  if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(value)) {
    throw new Error(
      `Invalid project name for ${label}: "${value}". Use lowercase letters, digits, and hyphens; ` +
      'start and end with a letter or digit.'
    );
  }
  return value;
}

function parseArgs(argv) {
  const options = {
    prefix: DEFAULT_PREFIX,
    hub: null,
    agronomy: null,
    coop: null,
    outbreak: null,
    dryRun: false,
    help: false
  };
  const valueFlags = new Set(['--prefix', '--hub', '--agronomy', '--coop', '--outbreak']);

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--dry-run') {
      options.dryRun = true;
    } else if (arg === '--help' || arg === '-h') {
      options.help = true;
    } else if (valueFlags.has(arg)) {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) {
        throw new Error(`Missing value for ${arg}`);
      }
      options[arg.slice(2)] = value;
      i++;
    } else if (arg.startsWith('--') && arg.includes('=')) {
      const eq = arg.indexOf('=');
      const flag = arg.slice(0, eq);
      const value = arg.slice(eq + 1);
      if (!valueFlags.has(flag)) throw new Error(`Unknown argument: ${arg}`);
      if (!value) throw new Error(`Missing value for ${flag}`);
      options[flag.slice(2)] = value;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (options.help) return options;

  const prefix = validateProjectName(options.prefix, 'prefix');
  const projects = {};
  for (const def of SITE_DEFS) {
    const explicit = options[def.key];
    projects[def.key] = validateProjectName(
      explicit !== null ? explicit : `${prefix}-${def.key}`,
      `--${def.key}`
    );
  }
  const urls = {};
  for (const def of SITE_DEFS) {
    urls[def.key] = `https://${projects[def.key]}.pages.dev`;
  }
  return { ...options, projects, urls };
}

function runNode(label, args, options = {}) {
  const result = spawnSync(process.execPath, args, {
    cwd: options.cwd || ROOT,
    stdio: options.capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    encoding: 'utf8',
    env: { ...process.env, ...(options.env || {}) }
  });
  if (result.error) {
    throw new Error(`${label} could not start: ${result.error.message}`);
  }
  return result;
}

function runNodeChecked(label, args, options = {}) {
  const result = runNode(label, args, options);
  if (result.status !== 0) {
    throw new Error(`${label} failed (exit ${result.status})`);
  }
  return result;
}

function quoteCmdArg(arg) {
  const value = String(arg);
  if (!/[\s"]/.test(value)) return value;
  return `"${value.replace(/"/g, '\\"')}"`;
}

function runNpx(args, { capture = false } = {}) {
  const isWin = process.platform === 'win32';
  const command = isWin ? (process.env.ComSpec || 'cmd.exe') : 'npx';
  const spawnArgs = isWin
    ? ['/d', '/s', '/c', ['npx', ...args].map(quoteCmdArg).join(' ')]
    : args;
  return spawnSync(command, spawnArgs, {
    cwd: ROOT,
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    encoding: 'utf8'
  });
}

function stripAnsi(text) {
  return String(text || '').replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '');
}

function walkFiles(dir) {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...walkFiles(fullPath));
    } else if (entry.isFile()) {
      files.push(fullPath);
    }
  }
  return files;
}

function relativePath(file, base = ROOT) {
  return path.relative(base, file).split(path.sep).join('/');
}

function preflight() {
  console.log('\n=== Pre-flight checks ===\n');

  console.log('Checking vendored package sync...');
  runNodeChecked('sync-packages --check', [SYNC_PACKAGES_SCRIPT, '--check']);

  console.log('\nScanning sites/ for source maps and oversized files...');
  if (!fs.existsSync(SITES_DIR)) {
    throw new Error(`Sites directory not found: ${SITES_DIR}`);
  }
  const files = walkFiles(SITES_DIR);
  const sourceMaps = [];
  const oversized = [];
  for (const file of files) {
    const rel = relativePath(file);
    if (file.toLowerCase().endsWith('.map')) {
      sourceMaps.push(rel);
      continue;
    }
    const stats = fs.statSync(file);
    if (stats.size > MAX_SITE_FILE_BYTES) {
      oversized.push(`${rel} (${(stats.size / (1024 * 1024)).toFixed(2)} MiB)`);
    }
  }

  const headerProblems = [];
  const siteDirs = fs.readdirSync(SITES_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
  for (const siteName of siteDirs) {
    const headersPath = path.join(SITES_DIR, siteName, '_headers');
    const relHeaders = relativePath(headersPath);
    if (!fs.existsSync(headersPath)) {
      headerProblems.push(`missing sites/${siteName}/_headers`);
      continue;
    }
    const content = fs.readFileSync(headersPath, 'utf8');
    if (!/^\s*Access-Control-Allow-Origin:\s*\*\s*$/im.test(content)) {
      headerProblems.push(`sites/${siteName}/_headers missing "Access-Control-Allow-Origin: *"`);
    }
    if (/^\s*(?:Cross-Origin-Opener-Policy|Cross-Origin-Embedder-Policy)\s*:/im.test(content)) {
      headerProblems.push(`sites/${siteName}/_headers contains COOP/COEP header`);
    }
  }

  const problems = [];
  if (sourceMaps.length) {
    problems.push(`source map file(s) found in sites/: ${sourceMaps.join(', ')}`);
  }
  if (oversized.length) {
    problems.push(`file(s) exceed 25 MiB in sites/: ${oversized.join(', ')}`);
  }
  problems.push(...headerProblems);

  if (problems.length) {
    throw new Error(`Pre-flight checks failed:\n  - ${problems.join('\n  - ')}`);
  }
  console.log(`✓ ${files.length} site files checked, no .map files, no files over 25 MiB`);
  console.log(`✓ ${siteDirs.length} _headers files allow all origins and set no COOP/COEP headers`);
  console.log('✓ Pre-flight checks passed');
}

function runConfigureProd(sitesDir, urls, isTemp) {
  console.log(`\nConfiguring production origins${isTemp ? ' on temporary copy' : ''}...`);
  const args = [
    CONFIGURE_SCRIPT,
    '--mode', 'prod',
    '--hub', urls.hub,
    '--agronomy', urls.agronomy,
    '--coop', urls.coop,
    '--outbreak', urls.outbreak
  ];
  if (isTemp) args.push('--sites-dir', sitesDir);
  runNodeChecked('configure-origins --mode prod', args);
}

function runNetworkChecks(sitesDir) {
  console.log(`\nChecking all 4 network builds in ${sitesDir === SITES_DIR ? 'sites/' : 'temporary prod copy'}...`);
  const failures = [];
  for (const def of SITE_DEFS) {
    const siteDir = path.join(sitesDir, def.dir);
    console.log(`  build_network --check: ${def.label}`);
    const result = runNode(`build_network --check (${def.label})`, [
      BUILD_SCRIPT,
      def.hocon,
      '--manifest', 'agent-manifest.json',
      '--check'
    ], { cwd: siteDir, capture: true, env: { NO_COLOR: '1' } });
    const combined = stripAnsi(`${result.stdout || ''}\n${result.stderr || ''}`).trim();
    if (combined) console.log(combined.split(/\r?\n/).map((line) => `    ${line}`).join('\n'));
    if (result.status !== 0) {
      failures.push(`${def.key}: build_network --check exited with ${result.status}`);
      continue;
    }
    const lines = combined.split(/\r?\n/);
    const warnings = lines.filter((line) => line.includes('WARNING:'));
    const beforeHosting = lines.filter((line) => line.includes('Before hosting:'));
    if (warnings.length) {
      failures.push(`${def.key}: ${warnings.length} WARNING line(s): ${warnings.join(' | ')}`);
    }
    if (beforeHosting.length) {
      failures.push(`${def.key}: ${beforeHosting.length} "Before hosting:" line(s): ${beforeHosting.join(' | ')}`);
    }
  }
  if (failures.length) {
    throw new Error(`Network build checks failed:\n  - ${failures.join('\n  - ')}`);
  }
  console.log('✓ All 4 network builds pass with zero WARNING: and zero "Before hosting:" lines');
}

function collectScrubFiles(sitesDir) {
  const files = [];
  for (const def of SITE_DEFS) {
    const siteDir = path.join(sitesDir, def.dir);
    if (!fs.existsSync(siteDir)) continue;
    for (const entry of fs.readdirSync(siteDir, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const name = entry.name;
      if (name.endsWith('.hocon') ||
          name.endsWith('.network.json') ||
          name === 'agent-manifest.json' ||
          name === 'links.json') {
        files.push(path.join(siteDir, name));
      }
    }
    const bridgeFile = path.join(siteDir, 'bridge', 'bridge-actions.js');
    if (fs.existsSync(bridgeFile)) files.push(bridgeFile);
    if (def.key === 'hub') {
      const hubScript = path.join(siteDir, 'script.js');
      if (fs.existsSync(hubScript)) files.push(hubScript);
    }
  }
  return [...new Set(files)];
}

function assertNoLocalOrigins(sitesDir, label) {
  console.log(`\nChecking deployed config files contain no localhost/127.0.0.* (${label})...`);
  const files = collectScrubFiles(sitesDir);
  const violations = [];
  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    const lines = content.split(/\r?\n/);
    lines.forEach((line, index) => {
      if (/localhost/i.test(line) || /127\.0\.0\./.test(line)) {
        violations.push(`${relativePath(file, sitesDir)}:${index + 1}: ${line.trim()}`);
      }
    });
  }
  if (violations.length) {
    throw new Error(
      `Found local origin reference(s) in production config files (${label}):\n  - ` +
      violations.join('\n  - ')
    );
  }
  console.log(`✓ ${files.length} config/output files contain zero localhost and zero 127.0.0.* references`);
}

function configureAndValidate(sitesDir, urls, { isTemp = false, label = 'prod copy' } = {}) {
  runConfigureProd(sitesDir, urls, isTemp);
  runNetworkChecks(sitesDir);
  assertNoLocalOrigins(sitesDir, label);
}

function parseExistingProjectNames(output) {
  const names = new Set();
  const clean = stripAnsi(output);
  const trimmed = clean.trim();
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const data = JSON.parse(trimmed);
      const items = Array.isArray(data)
        ? data
        : Array.isArray(data?.projects) ? data.projects : [];
      for (const item of items) {
        const name = item?.name || item?.project_name || item?.projectName;
        if (typeof name === 'string' && name) names.add(name);
      }
      if (names.size) return names;
    } catch {
      // Not JSON; fall through to table parsing.
    }
  }
  for (const line of clean.split(/\r?\n/)) {
    if (!/[│|]/.test(line)) continue;
    const cells = line.split(/[│|]/).map((cell) => cell.trim()).filter(Boolean);
    if (!cells.length) continue;
    const first = cells[0];
    if (first === 'Project Name' || /^[─━┌┐└┘├┤┬┴┼-]+$/.test(first)) continue;
    if (/^[a-z0-9][a-z0-9-]*$/i.test(first)) names.add(first);
  }
  if (!names.size) {
    for (const line of clean.split(/\r?\n/)) {
      const match = line.trim().match(/^([a-z0-9][a-z0-9-]*)\s{2,}/);
      if (match) names.add(match[1]);
    }
  }
  return names;
}

function listExistingProjects() {
  console.log('\nListing existing Cloudflare Pages projects...');
  const result = runNpx(['wrangler', 'pages', 'project', 'list'], { capture: true });
  if (result.error) {
    throw new Error(`wrangler pages project list could not start: ${result.error.message}`);
  }
  if (result.status !== 0) {
    const detail = stripAnsi(`${result.stdout || ''}\n${result.stderr || ''}`).trim();
    if (detail) console.error(detail);
    throw new Error(`wrangler pages project list failed (exit ${result.status})`);
  }
  return parseExistingProjectNames(`${result.stdout || ''}\n${result.stderr || ''}`);
}

function ensureProjects(projects) {
  const existing = listExistingProjects();
  for (const def of SITE_DEFS) {
    const name = projects[def.key];
    if (existing.has(name)) {
      console.log(`✓ Project exists: ${name}`);
      continue;
    }
    console.log(`Creating missing project: ${name}...`);
    const result = runNpx(['wrangler', 'pages', 'project', 'create', name, '--production-branch', 'main']);
    if (result.error) {
      throw new Error(`wrangler pages project create ${name} could not start: ${result.error.message}`);
    }
    if (result.status !== 0) {
      throw new Error(`wrangler pages project create ${name} failed (exit ${result.status})`);
    }
  }
}

function deploySites(projects) {
  console.log('\n=== Deploying to Cloudflare Pages ===\n');
  for (const def of SITE_DEFS) {
    const name = projects[def.key];
    console.log(`\nDeploying ${def.label} -> ${name}`);
    const result = runNpx([
      'wrangler', 'pages', 'deploy', `sites/${def.dir}`,
      '--project-name', name,
      '--branch', 'main'
    ]);
    if (result.error) {
      throw new Error(`wrangler pages deploy ${def.dir} could not start: ${result.error.message}`);
    }
    if (result.status !== 0) {
      throw new Error(`wrangler pages deploy ${def.dir} failed (exit ${result.status})`);
    }
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function verifyLiveDiscoveryOrigin(def, origin) {
  const url = `${origin}/.well-known/nsdeploy.json`;
  let lastFailure = '';
  for (let attempt = 1; attempt <= LIVE_DISCOVERY_ATTEMPTS; attempt++) {
    try {
      const response = await fetch(url, {
        cache: 'no-store',
        redirect: 'follow',
        signal: AbortSignal.timeout(15000)
      });
      const contentType = (response.headers.get('content-type') || '').trim();
      if (response.status === 200 && /^application\/json(?:\s*;|$)/i.test(contentType)) {
        await response.text().catch(() => '');
        console.log(`  ✓ ${def.label}: ${url} -> 200 ${contentType}`);
        return;
      }
      await response.text().catch(() => '');
      lastFailure = `HTTP ${response.status}, content-type ${contentType || '(missing)'}`;
    } catch (err) {
      lastFailure = err?.message || String(err);
    }
    if (attempt < LIVE_DISCOVERY_ATTEMPTS) {
      console.log(`  … ${def.label}: waiting for deployment (${lastFailure}); retry ${attempt}/${LIVE_DISCOVERY_ATTEMPTS}`);
      await sleep(LIVE_DISCOVERY_DELAY_MS);
    }
  }
  throw new Error(`${def.label}: ${url} failed discovery check: ${lastFailure}`);
}

async function verifyLiveDiscovery(urls) {
  console.log('\n=== Post-deploy: live discovery files ===\n');
  const results = await Promise.allSettled(
    SITE_DEFS.map((def) => verifyLiveDiscoveryOrigin(def, urls[def.key]))
  );
  const failures = [];
  results.forEach((result, i) => {
    if (result.status === 'rejected') {
      failures.push(`${SITE_DEFS[i].label}: ${result.reason?.message || result.reason}`);
    }
  });
  if (failures.length) {
    throw new Error(`Live discovery checks failed:\n  - ${failures.join('\n  - ')}`);
  }
  console.log('✓ All 4 live .well-known/nsdeploy.json endpoints return HTTP 200 application/json');
}

function runLiveConformanceChecks(urls) {
  console.log('\n=== Post-deploy: live OAW conformance checks ===\n');
  const failures = [];
  for (const def of SITE_DEFS) {
    const url = `${urls[def.key]}/`;
    console.log(`Checking live ${def.label}: ${url}`);
    const result = runNode(`check_site ${def.label}`, [CHECK_SITE_SCRIPT, url]);
    if (result.status !== 0) {
      failures.push(`${def.label} check_site failed (exit ${result.status}) for ${url}`);
    }
  }
  if (failures.length) {
    throw new Error(`Live conformance checks failed:\n  - ${failures.join('\n  - ')}`);
  }
  console.log('✓ All 4 live sites passed OAW conformance');
}

function runLivePartnerChecks(urls) {
  console.log('\n=== Post-deploy: live partner bridge checks ===\n');
  const partners = SITE_DEFS.filter((def) => def.key !== 'hub');
  const failures = [];
  for (const def of partners) {
    const peerUrl = `${urls[def.key]}/${def.network}`;
    console.log(`Checking live partner ${def.label}: ${peerUrl} from ${urls.hub}`);
    const result = runNode(`check_partner ${def.label}`, [
      CHECK_PARTNER_SCRIPT,
      peerUrl,
      '--origin', urls.hub
    ]);
    if (result.status !== 0) {
      failures.push(`${def.label} check_partner failed (exit ${result.status}) for ${peerUrl}`);
    }
  }
  if (failures.length) {
    throw new Error(`Live partner checks failed:\n  - ${failures.join('\n  - ')}`);
  }
  console.log('✓ All 3 live partner bridges passed from the live Hub origin');
}

function printPlan(options) {
  console.log('\n=== Deployment plan ===\n');
  for (const def of SITE_DEFS) {
    console.log(`  ${def.label.padEnd(15)} project: ${options.projects[def.key]}`);
    console.log(`  ${''.padEnd(15)} origin:  ${options.urls[def.key]}`);
  }
  console.log('\nPlanned commands:');
  for (const def of SITE_DEFS) {
    const name = options.projects[def.key];
    console.log(`  npx wrangler pages project create ${name} --production-branch main  (only if missing)`);
  }
  console.log(
    `  node scripts/configure-origins.mjs --mode prod --hub ${options.urls.hub} ` +
    `--agronomy ${options.urls.agronomy} --coop ${options.urls.coop} --outbreak ${options.urls.outbreak}`
  );
  for (const def of SITE_DEFS) {
    console.log(`  (cd sites/${def.dir} && node ${relativePath(BUILD_SCRIPT)} ${def.hocon} --manifest agent-manifest.json --check)`);
  }
  for (const def of SITE_DEFS) {
    console.log(`  npx wrangler pages deploy sites/${def.dir} --project-name ${options.projects[def.key]} --branch main`);
  }
  for (const def of SITE_DEFS) {
    console.log(`  node ./reference/agentic-web/conformance/check_site.mjs ${options.urls[def.key]}/`);
  }
  for (const def of SITE_DEFS.filter((d) => d.key !== 'hub')) {
    console.log(
      `  node ./reference/agentic-web/skills/agentify-website/scripts/check_partner.mjs ` +
      `${options.urls[def.key]}/${def.network} --origin ${options.urls.hub}`
    );
  }
}

function removeTempDir(dir) {
  if (!dir) return;
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch (err) {
    console.warn(`⚠ Could not remove temporary directory ${dir}: ${err.message}`);
  }
}

async function runDryRun(options) {
  printPlan(options);
  console.log('\n=== DRY RUN ===\n');
  console.log('No wrangler commands will be executed; repository configuration will not be changed.');

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'fieldsense-cf-dry-run-'));
  const tempSites = path.join(tempRoot, 'sites');
  try {
    fs.cpSync(SITES_DIR, tempSites, { recursive: true });
    console.log(`\nCopied sites/ to temporary path: ${tempSites}`);
    configureAndValidate(tempSites, options.urls, { isTemp: true, label: 'dry-run prod simulation' });
    console.log('\n=== Dry run passed ===\n');
    console.log('✓ Production config simulation rebuilt all 4 networks cleanly');
    console.log('✓ Zero WARNING: / "Before hosting:" lines in prod simulation');
    console.log('✓ Zero localhost / 127.0.0.* in deployed config/output files');
    console.log('✓ Repository sites/ files were not modified and wrangler was not invoked\n');
  } finally {
    removeTempDir(tempRoot);
  }
}

async function runActual(options) {
  let tempRoot = null;
  let backupSites = null;
  let snapshotCreated = false;
  let operationFailed = false;

  printPlan(options);
  console.log('\n=== Production deployment ===\n');

  try {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'fieldsense-cf-deploy-'));
    backupSites = path.join(tempRoot, 'sites-snapshot');
    console.log(`Snapshotting local sites/ to ${backupSites}...`);
    fs.cpSync(SITES_DIR, backupSites, { recursive: true });
    snapshotCreated = true;

    ensureProjects(options.projects);
    configureAndValidate(SITES_DIR, options.urls, { isTemp: false, label: 'production' });
    deploySites(options.projects);
    await verifyLiveDiscovery(options.urls);
    runLiveConformanceChecks(options.urls);
    runLivePartnerChecks(options.urls);

    console.log('\n=== Deployment complete ===\n');
    for (const def of SITE_DEFS) {
      console.log(`  ${def.label.padEnd(15)} ${options.urls[def.key]}`);
    }
    console.log('');
  } catch (err) {
    operationFailed = true;
    throw err;
  } finally {
    if (snapshotCreated) {
      console.log('\nRestoring local sites/ snapshot...');
      try {
        fs.rmSync(SITES_DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
        fs.cpSync(backupSites, SITES_DIR, { recursive: true });
        console.log('✓ Local sites/ restored');
      } catch (restoreErr) {
        console.error(`✗ Failed to restore local sites/ snapshot: ${restoreErr.message}`);
        if (!operationFailed) throw restoreErr;
        process.exitCode = 1;
      }
    }
    removeTempDir(tempRoot);
  }
}

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`✗ ${err.message}\n`);
    console.error(usage());
    process.exitCode = 1;
    return;
  }
  if (options.help) {
    console.log(usage());
    return;
  }

  try {
    preflight();
    if (options.dryRun) {
      await runDryRun(options);
    } else {
      await runActual(options);
    }
  } catch (err) {
    console.error(`\n✗ Deployment failed: ${err.message}`);
    process.exitCode = 1;
  }
}

await main();
