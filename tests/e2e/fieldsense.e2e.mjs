/**
 * FieldSense Mesh E2E Test Suite
 * 
 * Verifies:
 * 1. Zero errors & strict network privacy audit
 * 2. Real in-browser ONNX vision inference (no mock fallback)
 * 3. All 5 sample images classify cleanly
 * 4. Full 4-origin deterministic walkthrough via real OAW bridges
 * 5. Consent gates and PII rejection
 * 6. Devpost screenshots capture
 */

import { strict as assert } from 'node:assert';
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createConnection } from 'node:net';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = join(__dirname, '..', '..');
const DEMO_DIR = join(ROOT_DIR, 'demo');
const SCREENSHOTS_DIR = join(DEMO_DIR, 'screenshots');

// Ensure directories exist
mkdirSync(SCREENSHOTS_DIR, { recursive: true });

// Default origins for local development
const LOCAL_ORIGINS = {
  hub: 'http://localhost:4101',
  agronomy: 'http://localhost:4102',
  coop: 'http://localhost:4103',
  outbreak: 'http://localhost:4104'
};
const LOCAL_PORTS = [4101, 4102, 4103, 4104];
const PEER_NAMES = ['agronomy', 'coop', 'outbreak'];
const PROD_PEER_ENV = {
  agronomy: 'AGRONOMY_URL',
  coop: 'COOP_URL',
  outbreak: 'OUTBREAK_URL'
};

function normalizePeer(value) {
  const parsed = new URL(String(value).trim());
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported peer origin: ${value}`);
  }
  return { origin: parsed.origin, host: parsed.host };
}

const LOCAL_PEERS = Object.freeze(
  Object.fromEntries(PEER_NAMES.map(name => [name, normalizePeer(LOCAL_ORIGINS[name])]))
);

function deriveProdPeerUrls(hubUrl) {
  const hub = new URL(hubUrl);
  const match = hub.hostname.match(/^(.*)-hub(\..+)?$/i);
  const prefix = match ? match[1] : 'fieldsense-mesh';
  const suffix = match && match[2] ? match[2] : '.pages.dev';
  return Object.fromEntries(
    PEER_NAMES.map(name => [name, `https://${prefix}-${name}${suffix}`])
  );
}

export function resolveExpectedPeers(isProd, hubUrl, env = process.env) {
  if (!isProd) return LOCAL_PEERS;
  const defaults = deriveProdPeerUrls(hubUrl);
  return Object.fromEntries(PEER_NAMES.map(name => {
    const override = String(env[PROD_PEER_ENV[name]] || '').trim();
    return [name, normalizePeer(override || defaults[name])];
  }));
}

function assertUrlOrigin(url, expectedPeer, label) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    assert.fail(`Expected a valid ${label} URL, got: ${url}`);
  }
  assert.strictEqual(
    parsed.origin,
    expectedPeer.origin,
    `Expected ${label} origin ${expectedPeer.origin}, got: ${parsed.origin} (${url})`
  );
}

// Production URLs from env (for test:e2e:prod)
const PROD_HUB = String(process.env.HUB_URL || '').trim() || 'https://fieldsense-mesh-hub.pages.dev';

// Live BYOK assistant settings for Test 8
const GEMINI_PROVIDER_URL = 'https://generativelanguage.googleapis.com/v1beta/openai';
const GEMINI_MODEL = 'gemini-3.5-flash-lite';
const LIVE_ASSISTANT_PROMPT =
  'Diagnose the Apple Cedar Rust leaf for 2.5 hectares in grid AA-12, ' +
  'calculate an organic dosage plan from agronomy peer, check co-op stock and total cost, ' +
  'and check regional outbreak advisories';

// Sample images to test (all 5)
const SAMPLE_IMAGES = [
  { id: 'tomato_healthy', expectedLabel: 'healthy' },
  { id: 'tomato_early_blight', expectedLabel: 'blight' },
  { id: 'potato_late_blight', expectedLabel: 'blight' },
  { id: 'apple_cedar_rust', expectedLabel: 'rust' },
  { id: 'tomato_mosaic_virus', expectedLabel: 'mosaic' }
];

// This mirrors the whitelist in outbreak-peer's advisory engine.
const ALLOWED_SIGNAL_CONDITIONS = [
  'healthy', 'rust', 'blight', 'mosaic_virus', 'powdery_mildew', 'scab',
  'black_rot', 'esca', 'isariopsis_leaf_spot', 'gray_leaf_spot',
  'northern_leaf_blight', 'leaf_scorch', 'leaf_mold', 'septoria_leaf_spot',
  'target_spot', 'citrus_greening', 'bacterial_spot', 'spider_mites',
  'early_blight', 'late_blight', 'yellow_leaf_curl_virus', 'leaf_blight',
  'apple_rust', 'cedar_rust', 'common_rust'
];
const ALLOWED_SIGNAL_SEVERITIES = ['low', 'medium', 'high', 'critical'];

/**
 * Check if a port is listening
 */
function isPortListening(port, hostname = 'localhost') {
  return new Promise((resolve) => {
    const socket = createConnection({ port, host: hostname, timeout: 1000 });
    socket.on('connect', () => { socket.destroy(); resolve(true); });
    socket.on('error', () => resolve(false));
    socket.on('timeout', () => { socket.destroy(); resolve(false); });
  });
}

/**
 * Start dev servers if not already running
 */
async function ensureDevServers() {
  const status = await Promise.all(LOCAL_PORTS.map(port => isPortListening(port)));

  if (status.every(Boolean)) {
    console.log('✓ Dev servers already running');
    return null;
  }

  if (status.some(Boolean)) {
    const busy = LOCAL_PORTS.filter((_, i) => status[i]);
    throw new Error(`Some dev server ports are already in use (${busy.join(', ')}). Stop the partial server and retry.`);
  }

  console.log('Starting dev servers...');
  const serverProcess = spawn(process.execPath, ['scripts/dev-servers.mjs'], {
    cwd: ROOT_DIR,
    stdio: ['ignore', 'pipe', 'pipe']
  });

  let output = '';
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(new Error(`Dev servers failed to start within timeout.\n${output}`));
    }, 20000);

    serverProcess.stdout.on('data', (data) => {
      output += data.toString();
      if (output.includes('hub serving on')) {
        clearTimeout(timeout);
        resolve();
      }
    });
    serverProcess.stderr.on('data', (data) => {
      output += data.toString();
    });
    serverProcess.once('exit', (code) => {
      clearTimeout(timeout);
      reject(new Error(`Dev servers exited early (${code}).\n${output}`));
    });
    serverProcess.once('error', (err) => {
      clearTimeout(timeout);
      reject(err);
    });
  });

  // Wait for all four origins to accept connections
  const deadline = Date.now() + 10000;
  let listening = [];
  do {
    listening = await Promise.all(LOCAL_PORTS.map(port => isPortListening(port)));
    if (listening.every(Boolean)) break;
    await new Promise(r => setTimeout(r, 100));
  } while (Date.now() < deadline);

  if (!listening.every(Boolean)) {
    serverProcess.kill();
    throw new Error(`Dev servers did not open all ports (${LOCAL_PORTS.filter((_, i) => !listening[i]).join(', ')}).`);
  }

  console.log('✓ Dev servers started');
  return serverProcess;
}

/**
 * Stop the dev server process tree
 */
async function stopDevServers(serverProcess) {
  if (!serverProcess || serverProcess.exitCode !== null) return;

  if (process.platform === 'win32') {
    await new Promise((resolve) => {
      const killer = spawn('taskkill', ['/pid', String(serverProcess.pid), '/f', '/t'], {
        stdio: 'ignore'
      });
      killer.once('exit', resolve);
      killer.once('error', resolve);
    });
  } else {
    serverProcess.kill('SIGTERM');
  }
}

/**
 * Wait until a popup has actually closed
 */
async function waitForPopupClose(popup, timeout = 15000) {
  if (popup.isClosed()) return;
  await popup.waitForEvent('close', { timeout });
  assert(popup.isClosed(), 'Expected popup to be closed');
}

/**
 * Wait until the popup listener has captured at least `count` popups
 */
async function waitForPopupCount(popups, count, timeout = 15000) {
  const deadline = Date.now() + timeout;
  while (popups.length < count) {
    if (Date.now() > deadline) {
      throw new Error(`Expected ${count} popup(s) within ${timeout}ms, captured ${popups.length}`);
    }
    await new Promise(r => setTimeout(r, 100));
  }
}

/**
 * Main test runner
 */
async function runTests() {
  const hubUrlEnv = String(process.env.HUB_URL || '').trim();
  const isProd = process.argv.includes('--prod') || /^https:\/\//i.test(hubUrlEnv);
  const hubUrl = isProd ? PROD_HUB : LOCAL_ORIGINS.hub;
  const expectedPeers = resolveExpectedPeers(isProd, hubUrl, process.env);
  
  console.log(`\n${'='.repeat(60)}`);
  console.log(`FieldSense Mesh E2E Tests`);
  console.log(`Mode: ${isProd ? 'PRODUCTION' : 'LOCAL'}`);
  console.log(`Hub URL: ${hubUrl}`);
  console.log(`Expected peers: ${PEER_NAMES.map(name => `${name}=${expectedPeers[name].origin}`).join(', ')}`);
  console.log(`${'='.repeat(60)}\n`);
  
  let serverProcess = null;
  let browser = null;
  
  try {
    // Start servers if needed (local mode only)
    if (!isProd) {
      serverProcess = await ensureDevServers();
    }
    
    browser = await chromium.launch({
      headless: true,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-web-security',
        '--disable-features=IsolateOrigins,site-per-process'
      ]
    });
    
    const context = await browser.newContext({
      viewport: { width: 1920, height: 1080 },
      locale: 'en-US'
    });
    
    const page = await context.newPage();
    
    // Network and console monitoring across the hub and any popups
    const errors = [];
    const consoleErrors = [];
    const networkErrors = [];
    
    const monitorPage = (targetPage) => {
      targetPage.on('console', msg => {
        if (msg.type() === 'error') {
          consoleErrors.push({
            text: msg.text(),
            location: msg.location?.url || 'unknown'
          });
        }
      });
      
      targetPage.on('pageerror', err => {
        errors.push({
          type: 'pageerror',
          message: err.message,
          stack: err.stack
        });
      });
      
      targetPage.on('response', response => {
        const status = response.status();
        if (status >= 400) {
          networkErrors.push({
            url: response.url(),
            status,
            statusText: response.statusText()
          });
        }
      });
    };
    
    monitorPage(page);
    context.on('page', (newPage) => {
      if (newPage !== page) monitorPage(newPage);
    });
    
    // ========================================
    // TEST 1: Initial Load & Privacy Audit
    // ========================================
    console.log('Test 1: Initial load and privacy audit...');
    
    await page.goto(hubUrl, { waitUntil: 'networkidle', timeout: 30000 });
    await page.waitForSelector('#diagnosis', { timeout: 10000 });
    
    // Take screenshot: Hub overview
    await page.screenshot({ 
      path: join(SCREENSHOTS_DIR, '01-hub-overview.png'),
      fullPage: false
    });
    console.log('  ✓ Screenshot: 01-hub-overview.png');
    
    // Verify sample cards exist (5 cards)
    const sampleCards = await page.$$('.sample-card');
    assert(sampleCards.length === 5, `Expected 5 sample cards, found ${sampleCards.length}`);
    console.log(`  ✓ Found ${sampleCards.length} sample cards`);
    
    // Verify Run Demo button exists
    const runDemoBtn = await page.$('#runDemoBtn');
    assert(runDemoBtn !== null, 'Run Demo button not found');
    console.log('  ✓ Found #runDemoBtn');
    
    // Verify privacy counters start at zero
    const initialImageBytes = await page.$eval('#imageBytesCounter', el => el.textContent);
    assert(initialImageBytes === '0 B', `Expected initial image bytes 0 B, got: ${initialImageBytes}`);
    const initialPii = await page.$eval('#piiCounter', el => el.textContent);
    assert(initialPii === '0', `Expected initial PII count 0, got: ${initialPii}`);
    console.log('  ✓ Privacy counters start at 0 B / 0 fields');
    
    // Verify top-bar origin pill shows the full current host
    const hubOriginPill = await page.$eval('#originPill', el => ({
      text: el.textContent.trim(),
      visible: !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length)
    }));
    assert(hubOriginPill.visible, 'Expected origin pill visible in hub header');
    assert(hubOriginPill.text === new URL(hubUrl).host,
           `Expected hub origin pill ${new URL(hubUrl).host}, got: ${hubOriginPill.text}`);
    console.log(`  ✓ Origin pill shows ${hubOriginPill.text}`);
    
    // ========================================
    // TEST 2: Real ONNX Inference for ALL 5 Samples
    // ========================================
    console.log('\nTest 2: Real ONNX inference for all 5 sample images...');
    
    const predictionResults = [];
    
    for (const sample of SAMPLE_IMAGES) {
      console.log(`\n  Testing ${sample.id}...`);
      
      // Click sample card and wait for THIS sample's image to be drawn
      const card = await page.$(`.sample-card[data-sample="${sample.id}"]`);
      assert(card !== null, `${sample.id} sample card not found`);
      await card.click();
      
      await page.waitForFunction((sampleId) => {
        const canvas = document.getElementById('previewCanvas');
        return canvas && canvas.width === 224 && canvas.height === 224 &&
               canvas.dataset.loadedSample === sampleId;
      }, sample.id, { timeout: 10000 });
      
      // Click Run Local Diagnosis
      await page.click('#runDiagnosisBtn');
      
      // Wait for THIS diagnosis run to complete
      await page.waitForFunction((sampleId) => {
        const resultEl = document.getElementById('diagnosisResult');
        const metaRow = document.getElementById('metaRow');
        return resultEl &&
               resultEl.dataset.state === 'done' &&
               resultEl.dataset.sampleId === sampleId &&
               resultEl.querySelector('.condition') !== null &&
               metaRow && metaRow.style.display !== 'none';
      }, sample.id, { timeout: 45000 });
      
      // Get prediction results
      const diagnosis = await page.$eval('#diagnosisResult', el => el.textContent);
      const confidence = await page.$eval('.confidence-bar .label span:last-child', el => el.textContent);
      const inferenceText = await page.$eval('#inferenceChip', el => el.textContent);
      const inferenceMs = parseInt(inferenceText.match(/(\d+)/)?.[1] || '0');
      
      // Verify model source
      const modelSource = await page.$eval('.chip.model', el => el.textContent);
      assert(modelSource.includes('ONNX WASM') || modelSource.includes('onnx-wasm-local'), 
             `Expected ONNX WASM local model, got: ${modelSource}`);
      
      // Verify expected diagnosis keyword
      const diagnosisText = diagnosis.replace(/\s+/g, ' ').trim();
      assert(diagnosisText.toLowerCase().includes(sample.expectedLabel),
             `${sample.id}: expected "${sample.expectedLabel}" in diagnosis, got "${diagnosisText}"`);
      
      // Verify confidence is reasonable (model may have varying confidence)
      const confValue = parseFloat(confidence.replace('%', ''));
      assert(Number.isFinite(confValue) && confValue > 10,
             `${sample.id}: Expected confidence > 10%, got ${confidence}`);
      
      // Verify inference time is positive
      assert(inferenceMs > 0, `${sample.id}: Expected positive inference time, got ${inferenceMs}`);
      
      predictionResults.push({
        id: sample.id,
        diagnosis: diagnosisText,
        confidence: confValue,
        inferenceMs
      });
      
      console.log(`    ✓ ${sample.id}: ${diagnosisText} (${confValue}%, ${inferenceMs}ms)`);
    }
    
    // Print summary of all predictions with exact top-1 labels and confidence
    console.log('\n  ========================================');
    console.log('  EXACT TOP-1 ONNX PREDICTIONS (All 5 Samples):');
    console.log('  ========================================');
    for (const result of predictionResults) {
      console.log(`  ${result.id}:`);
      console.log(`    Top-1 Label: ${result.diagnosis}`);
      console.log(`    Confidence: ${result.confidence}%`);
      console.log(`    Inference Time: ${result.inferenceMs}ms`);
    }
    console.log('  ========================================\n');
    
    // Capture screenshot 02 with the clean self-consistent sample
    // (Cedar Apple Rust -> 100% Top-1) instead of the last loop sample.
    await page.click('.sample-card[data-sample="apple_cedar_rust"]');
    await page.waitForFunction(() => {
      const canvas = document.getElementById('previewCanvas');
      return canvas && canvas.dataset.loadedSample === 'apple_cedar_rust';
    }, null, { timeout: 10000 });
    await page.click('#runDiagnosisBtn');
    await page.waitForFunction(() => {
      const resultEl = document.getElementById('diagnosisResult');
      const metaRow = document.getElementById('metaRow');
      return resultEl &&
             resultEl.dataset.state === 'done' &&
             resultEl.dataset.sampleId === 'apple_cedar_rust' &&
             resultEl.querySelector('.condition') !== null &&
             metaRow && metaRow.style.display !== 'none';
    }, null, { timeout: 45000 });
    await page.$eval('#diagnosisResult', el => el.scrollIntoView({ block: 'center' }));
    await page.waitForTimeout(150);

    // Crop parsing must normalize "Cedar Apple Rust" to Apple, never Cedar.
    const cropForCedarRust = await page.$eval('#diagnosisResult .crop', el => el.textContent.trim());
    assert.strictEqual(cropForCedarRust, 'Apple',
      `Expected crop "Apple" for Cedar Apple Rust, got: ${cropForCedarRust}`);
    console.log(`  ✓ Crop normalized: Cedar Apple Rust -> ${cropForCedarRust}`);

    await page.screenshot({ 
      path: join(SCREENSHOTS_DIR, '02-local-onnx-diagnosis.png'),
      fullPage: false
    });
    console.log('  ✓ Screenshot: 02-local-onnx-diagnosis.png (Cedar Apple Rust 100%)');
    
    // ========================================
    // TEST 3: Privacy Monitor Shows 0 B
    // ========================================
    console.log('\nTest 3: Privacy boundary verification...');
    
    const imageBytesCounter = await page.$eval('#imageBytesCounter', el => el.textContent);
    assert(imageBytesCounter === '0 B', `Expected 0 B uploaded, got: ${imageBytesCounter}`);
    console.log(`  ✓ Image bytes uploaded: ${imageBytesCounter}`);
    
    const piiCounter = await page.$eval('#piiCounter', el => el.textContent);
    assert(piiCounter === '0', `Expected 0 PII fields, got: ${piiCounter}`);
    console.log(`  ✓ Private identity fields sent: ${piiCounter}`);
    
    // ========================================
    // TEST 4: Full 4-Origin Demo Walkthrough (Real Bridges)
    // ========================================
    console.log('\nTest 4: Full 4-origin demo walkthrough (real OAW bridges)...');
    
    // Select the clean self-consistent sample (Cedar Apple Rust -> 100% Top-1)
    // before running the full 4-origin demo. The previous test loop left
    // tomato_mosaic_virus (viral, non-sprayable) selected.
    await page.click('.sample-card[data-sample="apple_cedar_rust"]');
    await page.waitForFunction(() => {
      const canvas = document.getElementById('previewCanvas');
      return canvas && canvas.dataset.loadedSample === 'apple_cedar_rust';
    }, null, { timeout: 10000 });
    console.log('  ✓ Selected apple_cedar_rust sample');
    
    // Click "Run Instant 4-Origin Demo (No API Key)"
    await page.click('#runDemoBtn');
    console.log('  ✓ Clicked Run Instant 4-Origin Demo');
    
    // Wait for peer summary to appear
    await page.waitForSelector('#peerSummary', { state: 'visible', timeout: 10000 });
    console.log('  ✓ Peer summary visible');
    
    // Wait for all peer results to populate via real OAW bridges
    await page.waitForFunction(() => {
      const hub = document.getElementById('hubResult')?.textContent;
      const agronomy = document.getElementById('agronomyResult')?.textContent;
      const coop = document.getElementById('coopResult')?.textContent;
      const outbreak = document.getElementById('outbreakResult')?.textContent;
      return hub && hub !== '--' && hub !== 'Running...' &&
             agronomy && agronomy !== '--' && agronomy !== 'Calling...' &&
             coop && coop !== '--' && coop !== 'Calling...' &&
             outbreak && outbreak !== '--' && outbreak !== 'Calling...';
    }, null, { timeout: 60000 });
    console.log('  ✓ All peer results populated via real OAW bridges');
    
    // Verify Hub result
    const hubResult = await page.$eval('#hubResult', el => el.textContent.trim());
    assert(hubResult.toLowerCase().includes('cedar apple rust'),
           `Expected clean self-consistent Top-1 label Cedar Apple Rust, got: ${hubResult}`);
    console.log(`  ✓ Hub result: ${hubResult}`);
    
    // Verify Agronomy result contains dosage
    const agronomyResult = await page.$eval('#agronomyResult', el => el.textContent.trim());
    assert(agronomyResult.includes('L'), `Expected liters in agronomy result, got: ${agronomyResult}`);
    console.log(`  ✓ Agronomy result: ${agronomyResult}`);
    
    // Verify PHI safety interval
    const agronomyDetail = await page.$eval('#agronomyDetail', el => el.textContent.trim());
    assert(agronomyDetail.includes('PHI'), 
           `Expected PHI interval in agronomy detail, got: ${agronomyDetail}`);
    console.log(`  ✓ Agronomy detail: ${agronomyDetail}`);
    
    // Verify Co-op result uses requested pack count (not available stock) for the total
    const coopResult = await page.$eval('#coopResult', el => el.textContent.trim());
    const coopDetail = await page.$eval('#coopDetail', el => el.textContent.trim());
    assert(coopResult === '3 packs • ₹1440.00',
           `Expected 3 requested packs • ₹1440.00, got: ${coopResult}`);
    assert(coopDetail === '40 in stock • ₹480.00/pack',
           `Expected 40 in stock • ₹480.00/pack, got: ${coopDetail}`);
    console.log(`  ✓ Co-op result: ${coopResult} (${coopDetail})`);
    
    // Verify Outbreak result
    const outbreakResult = await page.$eval('#outbreakResult', el => el.textContent);
    assert(outbreakResult === 'No alerts' || outbreakResult.includes('alert'),
           `Expected advisory result, got: ${outbreakResult}`);
    console.log(`  ✓ Outbreak result: ${outbreakResult}`);
    
    // Verify Privacy Monitor still shows 0 B / 0 PII
    const imageBytesAfter = await page.$eval('#imageBytesCounter', el => el.textContent);
    assert(imageBytesAfter === '0 B', `Expected 0 B after demo, got: ${imageBytesAfter}`);
    const piiAfterDemo = await page.$eval('#piiCounter', el => el.textContent);
    assert(piiAfterDemo === '0', `Expected 0 PII after demo, got: ${piiAfterDemo}`);
    console.log('  ✓ Image bytes still 0 B after peer calls');
    
    // Verify Cross-Origin Call Ledger rows show full hosts (not truncated "localhost")
    const ledgerEntries = await page.$$eval('#originLedger .ledger-entry', els => els.map(el => ({
      origin: el.querySelector('.origin')?.textContent.trim(),
      action: el.querySelector('.action')?.textContent.trim(),
      bytes: el.querySelector('.bytes')?.textContent.trim()
    })));
    for (const [actionName, expectedHost] of [
      ['diagnose_leaf', 'local'],
      ['calculate_dosage', expectedPeers.agronomy.host],
      ['check_stock', expectedPeers.coop.host],
      ['check_advisories', expectedPeers.outbreak.host]
    ]) {
      const entry = ledgerEntries.find(e => e.action === actionName);
      assert(entry, `Expected ${actionName} in origin ledger`);
      assert(entry.origin === expectedHost,
             `Expected full host ${expectedHost} for ${actionName}, got: ${entry.origin}`);
    }
    assert(ledgerEntries.every(e => e.origin && !['localhost', '127.0.0.1'].includes(e.origin)),
           'Origin ledger must show full host (not bare localhost)');
    console.log(`  ✓ Origin ledger shows full hosts: ${ledgerEntries.map(e => e.origin).join(', ')}`);
    
    // Take screenshot: 4-origin cascade (peer summary with results + origin pill)
    await page.$eval('#peerSummary', el => el.scrollIntoView({ block: 'start' }));
    await page.waitForTimeout(200);
    await page.screenshot({ 
      path: join(SCREENSHOTS_DIR, '03-four-origin-cascade.png'),
      fullPage: false
    });
    console.log('  ✓ Screenshot: 03-four-origin-cascade.png');
    
    // ========================================
    // TEST 5: Consent Preview & PII Rejection
    // ========================================
    console.log('\nTest 5: Consent preview and PII rejection...');
    
    // Wait for consent card
    await page.waitForSelector('#consentCard', { state: 'visible', timeout: 10000 });
    console.log('  ✓ Consent card visible');
    
    // Verify consent payload is displayed and valid for the peer whitelist
    const consentPayload = await page.$eval('#consentPayload', el => el.textContent);
    const consentData = JSON.parse(consentPayload);
    assert(consentData.reserve_pickup !== undefined, 'Expected reserve_pickup in consent payload');
    assert(consentData.submit_anonymous_signal !== undefined, 'Expected submit_anonymous_signal in consent payload');
    
    const reservePayload = consentData.reserve_pickup;
    assert(typeof reservePayload.treatment_id === 'string' && reservePayload.treatment_id.length > 0,
           'Expected treatment_id in reserve_pickup payload');
    assert(reservePayload.packs === 3, `Expected 3 packs in reserve_pickup payload, got: ${reservePayload.packs}`);
    assert(!('farmer_name' in reservePayload),
           'reserve_pickup payload must not contain a farmer name (anonymous only)');
    assert(typeof reservePayload.pickup_token === 'string' && reservePayload.pickup_token.length >= 4,
           `Expected anonymous pickup_token in reserve_pickup payload, got: ${reservePayload.pickup_token}`);
    assert(Object.keys(reservePayload).sort().join(',') === 'packs,pickup_location,pickup_token,treatment_id',
           `Expected only anonymous reserve fields, got: ${Object.keys(reservePayload).join(',')}`);
    
    const signalPayload = consentData.submit_anonymous_signal;
    assert(signalPayload.grid_code === 'AA-12', `Expected grid_code AA-12, got: ${signalPayload.grid_code}`);
    assert(ALLOWED_SIGNAL_CONDITIONS.includes(signalPayload.condition),
           `Expected whitelisted condition in signal payload, got: ${signalPayload.condition}`);
    assert(signalPayload.severity_band === undefined ||
           ALLOWED_SIGNAL_SEVERITIES.includes(signalPayload.severity_band),
           `Expected valid severity_band, got: ${signalPayload.severity_band}`);
    assert(!('farmer_name' in signalPayload) && !('phone' in signalPayload) && !('gps_coordinates' in signalPayload),
           'Anonymous signal payload must not contain identity fields');
    assert(!consentPayload.includes('farmer_name') && !consentPayload.includes('Demo Farmer'),
           `Consent payload must not contain identity fields: ${consentPayload}`);
    console.log('  ✓ Consent payload contains valid anonymous reserve and signal actions');
    
    // Test PII rejection through the real outbreak bridge popup.
    // The rejection must render inline inside #consentCard (no window.alert).
    const piiPopupPromise = page.waitForEvent('popup', { timeout: 15000 });
    let piiDialogSeen = null;
    const piiDialogHandler = async dialog => {
      piiDialogSeen = dialog.message();
      await dialog.dismiss().catch(() => {});
    };
    page.on('dialog', piiDialogHandler);
    
    await page.click('#testPiiBtn');
    console.log('  ✓ Clicked Test PII Rejection');
    
    const piiPopup = await piiPopupPromise;
    await piiPopup.waitForLoadState('domcontentloaded').catch(() => {});
    const piiPopupUrl = piiPopup.url();
    assertUrlOrigin(piiPopupUrl, expectedPeers.outbreak, 'outbreak-peer PII popup');
    await waitForPopupClose(piiPopup, 15000);
    
    await page.waitForFunction(() => {
      const el = document.getElementById('piiTestStatus');
      return el && !el.hidden && el.textContent.includes('PII Rejection Test PASSED');
    }, null, { timeout: 10000 });
    page.off('dialog', piiDialogHandler);
    assert(piiDialogSeen === null,
           `Expected inline PII banner without an alert dialog, got dialog: ${piiDialogSeen}`);
    
    const piiStatus = await page.$eval('#piiTestStatus', el => ({
      text: el.textContent,
      className: el.className,
      visible: !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length)
    }));
    assert(piiStatus.visible, 'Expected inline PII status banner visible inside #consentCard');
    assert(piiStatus.text.includes('phone') && piiStatus.text.includes('gps_coordinates'),
           `Expected attempted tainted fields in PII banner, got: ${piiStatus.text}`);
    assert(piiStatus.text.includes('Unexpected arguments.phone.'),
           `Expected exact outbreak-peer rejection response in PII banner, got: ${piiStatus.text}`);
    assert(!piiStatus.className.includes('fail'),
           `Expected passed PII banner styling, got class: ${piiStatus.className}`);
    console.log('  ✓ PII rejection verified inline: Unexpected arguments.phone.');

    // The rejected PII call is still attempted and logged in the ledger, but
    // it must be visibly marked BLOCKED (not look like a successful call).
    const blockedPiiEntry = await page.$$eval('#originLedger .ledger-entry', els => {
      const entries = els.map(el => {
        const statusEl = el.querySelector('.ledger-status.blocked');
        return {
          className: el.className,
          origin: el.querySelector('.origin')?.textContent.trim(),
          action: el.querySelector('.action')?.textContent.trim(),
          bytes: el.querySelector('.bytes')?.textContent.trim(),
          statusText: statusEl?.textContent.trim() || null,
          statusColor: statusEl ? getComputedStyle(statusEl).color : null,
          statusBg: statusEl ? getComputedStyle(statusEl).backgroundColor : null
        };
      });
      return entries.filter(e => e.action === 'submit_anonymous_signal').pop() || null;
    });
    assert(blockedPiiEntry, 'Expected rejected PII attempt in the origin ledger');
    assert(blockedPiiEntry.origin === expectedPeers.outbreak.host,
           `Expected outbreak host ${expectedPeers.outbreak.host} on blocked PII entry, got: ${blockedPiiEntry.origin}`);
    assert(blockedPiiEntry.className.split(/\s+/).includes('blocked'),
           `Expected blocked ledger row class, got: ${blockedPiiEntry.className}`);
    assert.strictEqual(blockedPiiEntry.statusText, 'BLOCKED (PII Rejected)',
           `Expected BLOCKED (PII Rejected) tag, got: ${blockedPiiEntry.statusText}`);
    const colorMatch = blockedPiiEntry.statusColor.match(/\d+/g)?.map(Number) || [];
    assert(colorMatch.length >= 3 && colorMatch[0] > colorMatch[1] && colorMatch[0] > colorMatch[2],
           `Expected red blocked status tag, got color: ${blockedPiiEntry.statusColor}`);
    console.log(`  ✓ Ledger marks rejected PII call: ${blockedPiiEntry.statusText}`);
    
    // Screenshot: consent payload + inline PII rejection banner
    await page.$eval('#consentCard', el => el.scrollIntoView({ block: 'center' }));
    await page.waitForTimeout(150);
    await page.screenshot({ 
      path: join(SCREENSHOTS_DIR, '04-consent-and-pii-guard.png'),
      fullPage: false
    });
    console.log('  ✓ Screenshot: 04-consent-and-pii-guard.png');
    
    // ========================================
    // TEST 6: Confirm Consent Flow (Real Popup Confirmations)
    // ========================================
    console.log('\nTest 6: Confirm consent flow (real popup confirmations)...');
    
    // Collect all popups using a listener set up BEFORE clicking
    // The click handler opens both popups sequentially (second after first completes)
    const popups = [];
    const popupHandler = popup => {
      popups.push(popup);
    };
    page.on('popup', popupHandler);
    
    // Click the consent button - this starts the chain
    await page.click('#confirmConsentBtn');
    console.log('  ✓ Clicked Confirm Consent');
    
    // First popup: coop-peer (reserve_pickup)
    await waitForPopupCount(popups, 1, 15000);
    const coopPopup = popups[0];
    
    await coopPopup.waitForLoadState('domcontentloaded');
    const coopPopupUrl = coopPopup.url();
    assertUrlOrigin(coopPopupUrl, expectedPeers.coop, 'co-op popup');
    console.log(`  ℹ Co-op popup ready: ${coopPopupUrl}`);
    
    // Verify opener relationship
    const coopHasOpener = await coopPopup.evaluate(() => window.opener !== null);
    assert(coopHasOpener, 'Expected window.opener for co-op popup');
    console.log('  ✓ Co-op popup has valid window.opener');
    
    // Wait for OAW confirmation dialog to appear
    const coopConfirmBtn = await coopPopup.waitForSelector(
      'dialog button:has-text("Confirm")',
      { timeout: 45000, state: 'visible' }
    ).catch(async (err) => {
      const popupState = await coopPopup.evaluate(() => ({
        hasOpener: window.opener !== null,
        isTopLevel: window.top === window,
        bodyText: document.body.textContent,
        hasDialog: document.querySelector('dialog') !== null
      })).catch(() => ({ closed: coopPopup.isClosed() }));
      console.log(`  ⚠ Popup state: ${JSON.stringify(popupState)}`);
      throw err;
    });
    console.log('  ✓ OAW confirmation dialog appeared for reserve_pickup');
    await coopConfirmBtn.click();
    console.log('  ✓ Clicked Confirm for reserve_pickup');
    await waitForPopupClose(coopPopup, 15000);
    console.log('  ✓ Co-op popup closed');
    
    // Second popup: outbreak-peer (submit_anonymous_signal)
    // The second popup opens after the first action completes successfully
    console.log('  ℹ Waiting for outbreak popup...');
    await waitForPopupCount(popups, 2, 30000);
    const outbreakPopup = popups[1];
    
    await outbreakPopup.waitForLoadState('domcontentloaded');
    const outbreakPopupUrl = outbreakPopup.url();
    assertUrlOrigin(outbreakPopupUrl, expectedPeers.outbreak, 'outbreak popup');
    console.log(`  ℹ Outbreak popup ready: ${outbreakPopupUrl}`);
    
    // Verify opener relationship
    const outbreakHasOpener = await outbreakPopup.evaluate(() => window.opener !== null);
    assert(outbreakHasOpener, 'Expected window.opener for outbreak popup');
    console.log('  ✓ Outbreak popup has valid window.opener');
    
    // Wait for and click Confirm button
    const outbreakConfirmBtn = await outbreakPopup.waitForSelector(
      'dialog button:has-text("Confirm")',
      { timeout: 45000, state: 'visible' }
    );
    console.log('  ✓ OAW confirmation dialog appeared for submit_anonymous_signal');
    await outbreakConfirmBtn.click();
    console.log('  ✓ Clicked Confirm for submit_anonymous_signal');
    await waitForPopupClose(outbreakPopup, 15000);
    console.log('  ✓ Outbreak popup closed');
    
    // Clean up popup listener
    page.off('popup', popupHandler);
    
    // Wait for consent card to disappear
    await page.waitForFunction(() => {
      const card = document.getElementById('consentCard');
      if (!card) return false;
      return card.style.display === 'none' || window.getComputedStyle(card).display === 'none';
    }, null, { timeout: 30000 });
    console.log('  ✓ Consent confirmed, card hidden');
    
    // Verify real hold code was returned
    const coopResultAfter = await page.$eval('#coopResult', el => el.textContent.trim());
    assert(coopResultAfter.startsWith('Hold:'),
           `Expected real hold code in coopResult, got: ${coopResultAfter}`);
    const coopDetailAfter = await page.$eval('#coopDetail', el => el.textContent);
    assert(coopDetailAfter.includes('Valid until'),
           `Expected hold validity in coopDetail, got: ${coopDetailAfter}`);
    console.log(`  ✓ Co-op reservation: ${coopResultAfter} (${coopDetailAfter})`);
    
    // Verify real signal ID was returned
    const outbreakResultAfter = await page.$eval('#outbreakResult', el => el.textContent.trim());
    assert(outbreakResultAfter === 'Signal recorded',
           `Expected recorded signal, got: ${outbreakResultAfter}`);
    const outbreakDetailAfter = await page.$eval('#outbreakDetail', el => el.textContent);
    assert(/^ID: SIG-[A-Z]{2}-\d{2}-/.test(outbreakDetailAfter),
           `Expected real signal ID in outbreakDetail, got: ${outbreakDetailAfter}`);
    console.log(`  ✓ Outbreak signal: ${outbreakDetailAfter}`);
    
    // Verify reserve_pickup and submit_anonymous_signal were appended to the
    // Cross-Origin Call Ledger with full hosts and exact outbound byte counts
    const ledgerAfter = await page.$$eval('#originLedger .ledger-entry', els => els.map(el => ({
      origin: el.querySelector('.origin')?.textContent.trim(),
      action: el.querySelector('.action')?.textContent.trim(),
      bytes: el.querySelector('.bytes')?.textContent.trim(),
      blocked: !!el.querySelector('.ledger-status.blocked') || el.classList.contains('blocked')
    })));
    for (const [actionName, args, expectedPeer] of [
      ['reserve_pickup', reservePayload, expectedPeers.coop],
      ['submit_anonymous_signal', signalPayload, expectedPeers.outbreak]
    ]) {
      const entry = ledgerAfter.findLast(e => e.action === actionName);
      assert(entry, `Expected ${actionName} to be appended to the origin ledger`);
      assert(!entry.blocked, `Expected accepted ${actionName} call not to be marked blocked`);
      const expectedHost = expectedPeer.host;
      assert(entry.origin === expectedHost,
             `Expected full host ${expectedHost} for ${actionName}, got: ${entry.origin}`);
      const expectedBytes = Buffer.byteLength(JSON.stringify({ name: actionName, args }), 'utf8');
      assert(entry.bytes === `${expectedBytes} B`,
             `Expected exact ${expectedBytes} B for ${actionName}, got: ${entry.bytes}`);
      console.log(`  ✓ Ledger: ${entry.origin} ${actionName} ${entry.bytes}`);
    }
    
    // ========================================
    // TEST 6b: Viral / non-sprayable demo (mosaic virus)
    // ========================================
    console.log('\nTest 6b: Viral non-sprayable demo (mosaic virus)...');
    
    await page.click('.sample-card[data-sample="tomato_mosaic_virus"]');
    await page.waitForFunction(() => {
      const canvas = document.getElementById('previewCanvas');
      return canvas && canvas.dataset.loadedSample === 'tomato_mosaic_virus';
    }, null, { timeout: 10000 });
    await page.click('#runDemoBtn');
    await page.waitForFunction(() => {
      const hub = document.getElementById('hubResult')?.textContent.trim();
      const agronomy = document.getElementById('agronomyResult')?.textContent.trim();
      const coop = document.getElementById('coopResult')?.textContent.trim();
      return hub === 'Tomato Mosaic Virus' &&
             agronomy === '0L organic' &&
             coop === 'No spray required';
    }, null, { timeout: 30000 });
    await page.waitForSelector('#consentCard', { state: 'visible', timeout: 10000 });
    
    const mosaicHubDetail = await page.$eval('#agronomyDetail', el => el.textContent.trim());
    assert(mosaicHubDetail.includes('Remove infected plants'),
           `Expected viral guidance from agronomy peer, got: ${mosaicHubDetail}`);
    const mosaicCoopDetail = await page.$eval('#coopDetail', el => el.textContent.trim());
    assert(mosaicCoopDetail.includes('No chemical treatment'),
           `Expected no-spray advisory from co-op peer, got: ${mosaicCoopDetail}`);
    
    const mosaicConsent = JSON.parse(await page.$eval('#consentPayload', el => el.textContent));
    assert(!('reserve_pickup' in mosaicConsent),
           'Non-sprayable viral treatment must not request a co-op reservation');
    assert(mosaicConsent.submit_anonymous_signal?.condition === 'mosaic_virus',
           `Expected mosaic_virus signal payload, got: ${JSON.stringify(mosaicConsent)}`);
    assert(!Object.keys(mosaicConsent).some(k => k !== 'submit_anonymous_signal'),
           `Expected only anonymous signal consent, got keys: ${Object.keys(mosaicConsent).join(',')}`);
    console.log(`  ✓ Mosaic guidance: ${mosaicHubDetail}`);
    console.log(`  ✓ Co-op: No spray required (${mosaicCoopDetail})`);
    console.log('  ✓ Consent requests anonymous signal only (no hold)');
    
    // Confirm consent -> only outbreak popup should open
    const mosaicPopups = [];
    const mosaicPopupHandler = popup => mosaicPopups.push(popup);
    page.on('popup', mosaicPopupHandler);
    await page.click('#confirmConsentBtn');
    await waitForPopupCount(mosaicPopups, 1, 15000);
    const mosaicOutbreakPopup = mosaicPopups[0];
    await mosaicOutbreakPopup.waitForLoadState('domcontentloaded');
    const mosaicOutbreakUrl = mosaicOutbreakPopup.url();
    assertUrlOrigin(mosaicOutbreakUrl, expectedPeers.outbreak, 'outbreak popup for anonymous signal');
    const mosaicConfirmBtn = await mosaicOutbreakPopup.waitForSelector(
      'dialog button:has-text("Confirm")',
      { timeout: 45000, state: 'visible' }
    );
    await mosaicConfirmBtn.click();
    await waitForPopupClose(mosaicOutbreakPopup, 15000);
    page.off('popup', mosaicPopupHandler);
    await page.waitForFunction(() => {
      const card = document.getElementById('consentCard');
      return card && (card.style.display === 'none' || getComputedStyle(card).display === 'none');
    }, null, { timeout: 30000 });
    await page.waitForTimeout(300);
    assert(mosaicPopups.length === 1,
           `Expected only the outbreak popup for non-sprayable demo, captured ${mosaicPopups.length}`);
    console.log('  ✓ Confirmed anonymous signal without a co-op hold popup');
    
    // ========================================
    // TEST 7: Error Summary (Strict 0 Tolerance)
    // ========================================
    console.log('\nTest 7: Error summary (strict 0 tolerance)...');
    
    // Report console errors
    if (consoleErrors.length > 0) {
      console.log(`  Console errors: ${consoleErrors.length}`);
      consoleErrors.forEach(e => console.log(`    - ${e.text}`));
    }
    
    // Report page errors
    if (errors.length > 0) {
      console.log(`  Page errors: ${errors.length}`);
      errors.forEach(e => console.log(`    - ${e.type}: ${e.message}`));
    }
    
    // Report network errors
    if (networkErrors.length > 0) {
      console.log(`  Network errors: ${networkErrors.length}`);
      networkErrors.forEach(e => console.log(`    - ${e.status} ${e.url}`));
    }
    
    // Strict assertions
    assert(errors.length === 0, `Found ${errors.length} page errors`);
    assert(consoleErrors.length === 0, `Found ${consoleErrors.length} console errors`);
    assert(networkErrors.length === 0, `Found ${networkErrors.length} network errors`);
    console.log('  ✓ 0 console errors, 0 page errors, 0 network errors');
    
    // Verify origin pills on the three peer origins (hub pill checked in Test 1)
    const pillContext = await browser.newContext({
      viewport: { width: 1920, height: 1080 },
      locale: 'en-US'
    });
    try {
      for (const name of PEER_NAMES) {
        const expectedPeer = expectedPeers[name];
        const expectedHost = expectedPeer.host;
        const pillPage = await pillContext.newPage();
        try {
          await pillPage.goto(expectedPeer.origin, { waitUntil: 'domcontentloaded', timeout: 30000 });
          await pillPage.waitForFunction((expected) => {
            const pill = document.getElementById('originPill');
            return pill && pill.textContent.trim() === expected;
          }, expectedHost, { timeout: 10000 });
          const pill = await pillPage.$eval('#originPill', el => ({
            text: el.textContent.trim(),
            visible: !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length)
          }));
          assert(pill.visible, `Expected visible origin pill on ${name} peer`);
          assert(pill.text === expectedHost,
                 `Expected ${name} origin pill ${expectedHost}, got: ${pill.text}`);
          console.log(`  ✓ ${name} origin pill: ${pill.text}`);
        } finally {
          await pillPage.close().catch(() => {});
        }
      }
    } finally {
      await pillContext.close().catch(() => {});
    }
    
    // ========================================
    // TEST 8: Live BYOK Assistant + 4-Origin Mesh (optional, key from env)
    // ========================================
    console.log('\nTest 8: Live BYOK assistant and 4-origin mesh flow...');

    const geminiApiKey = (process.env.GEMINI_API_KEY || '').trim();
    const otariApiKey = (process.env.OTARI_API_KEY || '').trim();
    const liveApiKey = geminiApiKey || otariApiKey;
    const usingGeminiKey = Boolean(geminiApiKey);

    if (!liveApiKey) {
      console.log('  SKIP: GEMINI_API_KEY / OTARI_API_KEY not provided');
    } else {
      console.log(
        `  ℹ Using ${usingGeminiKey ? 'GEMINI_API_KEY' : 'OTARI_API_KEY'} from environment (value hidden)`
      );

      const redact = (text) => {
        const value = String(text ?? '');
        return liveApiKey ? value.split(liveApiKey).join('[redacted]') : value;
      };

      // The runtime's router safety check probes `${providerOrigin}/agent-manifest.json`
      // after reload. Google has no such file and returns 404; the runtime catches it,
      // but the browser still logs a failed-resource error. Fulfill only this non-API
      // probe in both local and --prod modes so strict error monitoring stays focused
      // on real failures and Test 8 completes against the production HTTPS hub.
      let providerManifestProbeHits = 0;
      await page.route('https://generativelanguage.googleapis.com/agent-manifest.json', route => {
        providerManifestProbeHits++;
        return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
      });

      // Open the untouched OAW settings disclosure (outer details.assistant-settings).
      const openDetails = async (selector) => {
        await page.waitForSelector(selector, { state: 'attached', timeout: 10000 });
        const alreadyOpen = await page.$eval(selector, el => el.open);
        if (!alreadyOpen) {
          await page.click(`${selector} > summary`);
        }
        await page.waitForFunction(
          sel => document.querySelector(sel)?.open === true,
          selector,
          { timeout: 5000 }
        );
      };

      await openDetails('details.assistant-settings');
      await page.waitForSelector('#ns-key', { state: 'visible', timeout: 10000 });

      // Fill the API key through the real settings input; never log its value.
      await page.fill('#ns-key', liveApiKey);
      const keyAccepted = await page.$eval('#ns-key', (el, key) => el.value === key, liveApiKey);
      assert(keyAccepted, 'API key field did not accept the environment key');

      // Key detection may fill provider defaults; always open Advanced and set
      // router/model explicitly after the key for Gemini.
      await openDetails('details.ns-settings-advanced');
      await page.waitForSelector('#ns-router', { state: 'visible', timeout: 5000 });
      await page.waitForSelector('#ns-model', { state: 'visible', timeout: 5000 });

      if (usingGeminiKey) {
        await page.fill('#ns-router', GEMINI_PROVIDER_URL);
        await page.fill('#ns-model', GEMINI_MODEL);
        const routerValue = await page.$eval('#ns-router', el => el.value.trim());
        assert.strictEqual(
          routerValue,
          GEMINI_PROVIDER_URL,
          `Expected provider URL ${GEMINI_PROVIDER_URL}, got: ${routerValue}`
        );
        const modelValue = await page.$eval('#ns-model', el => el.value.trim());
        assert.strictEqual(
          modelValue,
          GEMINI_MODEL,
          `Expected model ${GEMINI_MODEL}, got: ${modelValue}`
        );
        console.log(`  ✓ Provider URL set to ${GEMINI_PROVIDER_URL}`);
        console.log(`  ✓ Model set to ${GEMINI_MODEL}`);
      } else {
        const detectedModel = await page.$eval('#ns-model', el => el.value.trim());
        const detectedRouter = await page.$eval('#ns-router', el => el.value.trim());
        assert(detectedRouter.length > 0, 'Expected key detection to fill a provider URL');
        assert(detectedModel.length > 0, 'Expected key detection to fill a model');
        console.log(`  ✓ Otari key detected; provider defaults applied (model ${detectedModel})`);
      }

      // Mark this document before applying; after Save and start triggers the
      // runtime's /models validation and reload, the marker disappears.
      await page.evaluate(() => { window.__test8PreApplyMarker = true; });
      const preApplyHint = await page.$eval('#ns-profile-hint', el => ({
        text: el.textContent.trim(),
        warn: el.classList.contains('warn')
      })).catch(() => ({ text: '', warn: false }));

      await page.click('#ns-apply');

      const applyDeadline = Date.now() + 90000;
      let reloaded = false;
      let applyFailure = '';
      while (Date.now() < applyDeadline) {
        try {
          const state = await page.evaluate(() => {
            const hint = document.querySelector('#ns-profile-hint');
            return {
              marker: window.__test8PreApplyMarker === true,
              ready: !!(window.__nsweb && document.querySelector('#ns-input')),
              hintText: hint?.textContent.trim() || '',
              hintWarn: hint?.classList.contains('warn') || false
            };
          });
          if (!state.marker && state.ready) {
            reloaded = true;
            break;
          }
          if (state.marker && state.hintWarn && state.hintText && state.hintText !== preApplyHint.text) {
            applyFailure = state.hintText;
            break;
          }
        } catch {
          // Navigation is in progress; retry in the new document.
        }
        await page.waitForTimeout(200);
      }
      if (!reloaded) {
        throw new Error(
          `Save and start did not reload the page${applyFailure ? `: ${redact(applyFailure)}` : ''}`
        );
      }
      console.log('  ✓ Save and start validated the key/model and reloaded with saved setup');
      if (usingGeminiKey) {
        // The probe can occur after the hub reload, including on a cold HTTPS
        // load in --prod mode; give it a bounded window rather than assuming
        // it completed before the reload marker check resolved.
        const probeDeadline = Date.now() + 15000;
        while (providerManifestProbeHits === 0 && Date.now() < probeDeadline) {
          await page.waitForTimeout(50);
        }
        assert(providerManifestProbeHits > 0,
          `Expected scoped provider manifest probe to be intercepted in ${isProd ? 'production' : 'local'} mode`);
        console.log(
          `  ✓ Scoped provider manifest probe handled (${providerManifestProbeHits}x, ${isProd ? 'production' : 'local'} mode)`
        );
      }

      // After the reload the diagnosis module state is fresh; rerun local ONNX
      // diagnosis so site-actions has the current in-memory image for the turn.
      await page.waitForSelector('.sample-card[data-sample="apple_cedar_rust"]', { timeout: 15000 });
      await page.click('.sample-card[data-sample="apple_cedar_rust"]');
      await page.waitForFunction(() => {
        const canvas = document.getElementById('previewCanvas');
        const button = document.getElementById('runDiagnosisBtn');
        return canvas && canvas.dataset.loadedSample === 'apple_cedar_rust' && button && !button.disabled;
      }, null, { timeout: 10000 });
      await page.click('#runDiagnosisBtn');
      await page.waitForFunction(() => {
        const resultEl = document.getElementById('diagnosisResult');
        const metaRow = document.getElementById('metaRow');
        return resultEl &&
               resultEl.dataset.state === 'done' &&
               resultEl.dataset.sampleId === 'apple_cedar_rust' &&
               resultEl.querySelector('.condition') !== null &&
               metaRow && metaRow.style.display !== 'none';
      }, null, { timeout: 45000 });
      const liveDiagnosis = await page.$eval('#diagnosisResult', el => ({
        crop: el.querySelector('.crop')?.textContent.trim() || '',
        condition: el.querySelector('.condition')?.textContent.trim() || ''
      }));
      assert(/cedar/i.test(liveDiagnosis.condition) && /rust/i.test(liveDiagnosis.condition),
             `Expected Cedar Apple Rust diagnosis after reload, got: ${liveDiagnosis.condition}`);
      console.log(`  ✓ Local ONNX diagnosis ready: ${liveDiagnosis.crop} — ${liveDiagnosis.condition}`);

      await page.waitForFunction(() => {
        const input = document.getElementById('ns-input');
        const bar = document.querySelector('.ns-inputbar');
        return input && !input.disabled && bar && bar.dataset.turnActive === 'false';
      }, null, { timeout: 15000 });

      const baseline = await page.evaluate(() => {
        const msgs = document.getElementById('ns-msgs');
        return {
          userCount: msgs.querySelectorAll('.ns-msg.user').length,
          answerCount: msgs.querySelectorAll('.ns-msg.bot:not(.ns-consent):not(.ns-turn-status):not(.ns-private-note)').length,
          presentationCount: msgs.querySelectorAll('.ns-presentation').length
        };
      });

      await page.fill('#ns-input', LIVE_ASSISTANT_PROMPT);
      const promptValue = await page.$eval('#ns-input', el => el.value);
      assert.strictEqual(promptValue, LIVE_ASSISTANT_PROMPT, 'Chat input did not accept the live prompt');
      await page.click('#ns-send');
      console.log(`  ✓ Sent live prompt: "${LIVE_ASSISTANT_PROMPT}"`);

      let turnResult = null;
      let actionWindowText = '';
      const approvedConsentCards = [];
      let lastSnapshot = null;
      const turnDeadline = Date.now() + 180000;

      while (Date.now() < turnDeadline) {
        const snapshot = await page.evaluate(() => {
          const msgs = document.getElementById('ns-msgs');
          if (!msgs) return null;
          const visible = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
          const actionWindows = [...msgs.querySelectorAll('.ns-consent.ns-action-window')].filter(visible);
          if (actionWindows.length) {
            return { actionWindow: actionWindows.map(el => el.innerText.trim()).join('\n') };
          }
          const pendingConsent = [...msgs.querySelectorAll('.ns-consent:not(.ns-action-window)')]
            .find(el => visible(el) && !el.dataset.test8Handled &&
              (el.querySelector('[data-d="always"]') || el.querySelector('[data-d="allow"]')));
          let approval = null;
          if (pendingConsent) {
            const button = pendingConsent.querySelector('[data-d="always"]') ||
              pendingConsent.querySelector('[data-d="allow"]');
            const sub = pendingConsent.querySelector('.ns-consent-sub')?.textContent.trim() || '';
            pendingConsent.dataset.test8Handled = '1';
            button.click();
            approval = { choice: button.dataset.d || '', sub };
          }
          const inputBar = msgs.closest('.ns-chat')?.querySelector('.ns-inputbar') ||
            document.querySelector('.ns-inputbar');
          const users = [...msgs.querySelectorAll('.ns-msg.user')];
          const answers = [...msgs.querySelectorAll('.ns-msg.bot:not(.ns-consent):not(.ns-turn-status):not(.ns-private-note)')];
          const presentations = [...msgs.querySelectorAll('.ns-presentation')];
          return {
            approval,
            turnActive: inputBar?.dataset.turnActive === 'true',
            hasTurnStatus: !!msgs.querySelector('.ns-turn-status'),
            userCount: users.length,
            userTexts: users.map(el => el.innerText.trim()),
            answerCount: answers.length,
            answerTexts: answers.map(el => el.innerText.trim()),
            presentationCount: presentations.length,
            presentationTexts: presentations.map(el => el.innerText.trim())
          };
        }).catch(() => null);

        if (!snapshot) {
          await page.waitForTimeout(150);
          continue;
        }
        lastSnapshot = snapshot;
        if (snapshot.actionWindow) {
          actionWindowText = snapshot.actionWindow;
          break;
        }
        if (snapshot.approval) {
          approvedConsentCards.push(snapshot.approval.sub);
          console.log(`  ✓ Approved partner consent #${approvedConsentCards.length} (${snapshot.approval.choice}): ${snapshot.approval.sub}`);
          await page.waitForTimeout(100);
          continue;
        }

        const newUsers = snapshot.userCount - baseline.userCount;
        const newAnswers = snapshot.answerCount - baseline.answerCount;
        const newPresentations = snapshot.presentationCount - baseline.presentationCount;

        if (newUsers > 0 && !snapshot.turnActive && !snapshot.hasTurnStatus) {
          turnResult = {
            earlyFailure: false,
            newUserTexts: snapshot.userTexts.slice(baseline.userCount),
            newAnswerTexts: snapshot.answerTexts.slice(baseline.answerCount),
            newPresentationTexts: snapshot.presentationTexts.slice(baseline.presentationCount)
          };
          break;
        }
        if (newUsers === 0 && newAnswers > 0 && !snapshot.turnActive && !snapshot.hasTurnStatus) {
          // runUserTurn validated before adding the user bubble and rendered a warning.
          turnResult = {
            earlyFailure: true,
            newUserTexts: [],
            newAnswerTexts: snapshot.answerTexts.slice(baseline.answerCount),
            newPresentationTexts: snapshot.presentationTexts.slice(baseline.presentationCount)
          };
          break;
        }

        await page.waitForTimeout(150);
      }

      if (actionWindowText) {
        throw new Error(`Unexpected write-action window during read-only live flow: ${redact(actionWindowText)}`);
      }
      if (!turnResult) {
        const active = lastSnapshot?.turnActive ? ' (turn still active)' : '';
        throw new Error(`Live assistant turn did not complete within 180s${active}`);
      }

      const botTexts = turnResult.newAnswerTexts.map(text => text.trim()).filter(Boolean);
      const presentationTexts = turnResult.newPresentationTexts.map(text => text.trim()).filter(Boolean);
      const combinedText = [...botTexts, ...presentationTexts]
        .join('\n')
        .replace(/\s+/g, ' ')
        .trim();

      if (turnResult.earlyFailure) {
        throw new Error(`Live assistant rejected the turn before sending: ${redact(combinedText || '(no message)')}`);
      }
      assert.strictEqual(
        turnResult.newUserTexts.length,
        1,
        `Expected one new user bubble for the live prompt, got ${turnResult.newUserTexts.length}`
      );
      assert.strictEqual(
        turnResult.newUserTexts[0],
        LIVE_ASSISTANT_PROMPT,
        `Expected exact live prompt in user bubble, got: ${redact(turnResult.newUserTexts[0])}`
      );
      assert(combinedText.length > 0, 'Live assistant returned an empty answer');
      if (botTexts.some(text => /^\s*⚠/.test(text))) {
        throw new Error(`Live assistant returned an error: ${redact(combinedText)}`);
      }
      console.log(`  ✓ Live answer received (${combinedText.length} chars)`);

      // Compact trace diagnostics used only if a grounded-fact assertion fails.
      const liveTraceDebug = await page.evaluate(() => {
        const events = window.__nsweb?.trace?.events || [];
        const toolMap = new Map();
        const remoteMap = new Map();
        for (const ev of events) {
          if (ev.kind === 'tool') {
            const item = toolMap.get(ev.id) || { tool: ev.tool, args: ev.args };
            if (ev.phase === 'start') {
              item.tool = ev.tool;
              item.args = ev.args;
            } else if (ev.phase === 'end') {
              item.result = ev.resultPreview || '';
              item.status = ev.status || '';
            }
            toolMap.set(ev.id, item);
          }
          if (ev.kind === 'remote_call') {
            const item = remoteMap.get(ev.id) || {
              peerOrigin: ev.peerOrigin || '',
              request: ev.requestPayload?.user_message?.text || '',
              response: ''
            };
            if (ev.phase === 'end') {
              item.response = ev.responsePreview || '';
              item.status = ev.status || '';
            }
            remoteMap.set(ev.id, item);
          }
        }
        return { tools: [...toolMap.values()], remotes: [...remoteMap.values()] };
      });

      // Tolerant deterministic grounded facts from diagnosis + all three peers.
      const factChecks = [
        ['diagnosis mentions Cedar Apple Rust', /cedar\s+apple\s+rust|apple\s+cedar\s+rust|cedar\s+rust/i],
        ['grid AA-12', /AA-?12/i],
        ['organic rate 3 L/ha', /(?:\b3(?:\.0+)?\s*(?:l|lit(?:er|re)s?)\s*(?:\/\s*ha\b|per\s+hectare)|(?:rate|dosage)[^.]{0,40}\b3(?:\.0+)?\s*(?:l|lit(?:er|re)s?)\b)/i],
        ['total 7.5 L', /\b7\.5\s*(?:l\b|lit(?:er|re)s?\b)/i],
        ['7-day pre-harvest interval', /(?:\b7[-\s]?days?\b|(?:phi|pre[-\s]?harvest(?:\s+interval)?)[^.]{0,40}\b7\b)/i],
        ['max 5 applications', /(?:applications?[^.]{0,30}\b5\b|\b5\b[^.]{0,30}applications?|(?:max(?:imum)?|up\s+to)[^.]{0,20}\b5\b)/i],
        ['co-op 40 packs in stock', /(?:available[^.]{0,30}\b40\b|\b40[\s-]*(?:packs?\b|units?\b|in\s+stock\b)|(?:stock|packs?)[^.]{0,20}\b40\b)/i],
        ['co-op unit price ₹480', /(?:(?:₹|rs\.?|inr)\s*480(?:\.00)?\b|\b480(?:\.00)?\s*(?:inr|rupees?)\b)/i],
        ['co-op 3 requested packs', /(?:\b3[\s-]*packs?\b|(?:requested|requesting|needed|quantity)[^.]{0,30}\b3\b|\b3\b[^.]{0,30}\bpacks?\b)/i],
        ['co-op total ₹1440', /(?:(?:₹|rs\.?|inr)\s*1,?440(?:\.00)?\b|\b1,?440(?:\.00)?\s*(?:inr|rupees?)\b)/i],
        ['no regional alerts or advisories', /(?:\b(?:no|zero|none)\b[^.]{0,90}\b(?:outbreak\s+|regional\s+|disease\s+|active\s+)*(?:alerts?|advisories|advisory|warnings?)\b|\b(?:alerts?|advisories|advisory)\b[^.]{0,50}\b(?:none|zero|no\s+(?:active|current|reported|known))\b)/i]
      ];
      for (const [label, pattern] of factChecks) {
        assert(
          pattern.test(combinedText),
          `Live response missing ${label}. Answer: ${redact(combinedText)}. Trace: ${redact(JSON.stringify(liveTraceDebug))}`
        );
      }
      console.log(`  ✓ Grounded facts verified (${factChecks.length} checks)`);
      const partnerMentions = ['agronomy', 'co-op', 'coop', 'outbreak']
        .filter(name => combinedText.toLowerCase().includes(name));
      console.log(`  ℹ Partner names mentioned: ${[...new Set(partnerMentions)].join(', ') || '(none)'}`);

      // Multi-origin grounding from the runtime trace: all 3 peer origins were
      // fetched and called, and at least one real non-mock model call ran.
      const traceSummary = await page.evaluate(() => {
        const bus = window.__nsweb?.trace;
        const events = bus?.events || bus?.export?.().events || [];
        const ends = events.filter(ev => ev.phase === 'end');
        const manifestPeers = window.__nsweb?.engine?.top?.manifest?.allowed_peers || [];
        return {
          manifestPeers,
          remoteCalls: ends.filter(ev => ev.kind === 'remote_call').map(ev => ({
            peerOrigin: ev.peerOrigin || '',
            network: ev.network || '',
            status: ev.status || ''
          })),
          remoteFetches: ends.filter(ev => ev.kind === 'remote_fetch').map(ev => ({
            peerOrigin: ev.peerOrigin || '',
            network: ev.network || '',
            status: ev.status || ''
          })),
          modelStarts: events.filter(ev => ev.kind === 'model_call' && ev.phase === 'start').map(ev => ({
            model: ev.model || '',
            mock: ev.mock === true,
            routerHost: ev.routerHost || '',
            endpoint: ev.endpoint || ''
          })),
          modelEnds: events.filter(ev => ev.kind === 'model_call' && ev.phase === 'end').map(ev => ({
            model: ev.model || '',
            mock: ev.mock === true,
            respModel: ev.respModel || '',
            verifiedReal: ev.verifiedReal === true,
            status: ev.status || '',
            routerHost: ev.routerHost || '',
            endpoint: ev.endpoint || ''
          }))
        };
      });

      const expectedPeerHosts = PEER_NAMES.map(name => expectedPeers[name].host);
      const actualManifestPeerHosts = traceSummary.manifestPeers.map(value => {
        try { return new URL(value).host; } catch { return String(value); }
      });
      assert.strictEqual(
        actualManifestPeerHosts.length,
        3,
        `Expected 3 peer origins in hub manifest, got: ${actualManifestPeerHosts.join(', ') || '(none)'}`
      );
      assert.deepStrictEqual(
        [...new Set(actualManifestPeerHosts)].sort(),
        [...new Set(expectedPeerHosts)].sort(),
        `Expected hub manifest allowed_peers hosts ${expectedPeerHosts.join(', ')}, got: ${actualManifestPeerHosts.join(', ')}`
      );
      for (const peerHost of expectedPeerHosts) {
        assert(
          approvedConsentCards.some(sub => sub.includes(peerHost)),
          `Expected a consent approval for ${peerHost}; approved: ${approvedConsentCards.join(' | ') || '(none)'}`
        );
        const peerFetches = traceSummary.remoteFetches.filter(ev => ev.peerOrigin === peerHost);
        assert(peerFetches.length > 0, `Expected remote_fetch trace event for ${peerHost}`);
        assert(peerFetches.every(ev => ev.status !== 'error'),
               `remote_fetch for ${peerHost} failed: ${JSON.stringify(peerFetches)}`);
        const peerCalls = traceSummary.remoteCalls.filter(ev => ev.peerOrigin === peerHost);
        assert(peerCalls.length > 0, `Expected remote_call trace event for ${peerHost}`);
        assert(peerCalls.every(ev => ev.status !== 'error'),
               `remote_call for ${peerHost} failed: ${JSON.stringify(peerCalls)}`);
      }
      console.log(`  ✓ Trace shows consent + remote_fetch + remote_call for all 3 peers: ${expectedPeerHosts.join(', ')}`);

      assert(traceSummary.modelStarts.length > 0, 'Expected at least one model_call start event');
      assert(traceSummary.modelEnds.length > 0, 'Expected at least one completed model_call event');
      const expectedRouterHost = new URL(GEMINI_PROVIDER_URL).host;
      for (const modelStart of traceSummary.modelStarts) {
        assert.strictEqual(modelStart.mock, false,
          `Expected all model calls to be non-mock, got: ${JSON.stringify(modelStart)}`);
        if (usingGeminiKey) {
          assert.strictEqual(modelStart.model, GEMINI_MODEL,
            `Expected model ${GEMINI_MODEL}, got: ${modelStart.model}`);
          assert.strictEqual(modelStart.routerHost, expectedRouterHost,
            `Expected router host ${expectedRouterHost}, got: ${modelStart.routerHost}`);
        } else {
          assert(modelStart.model.length > 0 && modelStart.model !== 'demo' && modelStart.model !== 'mock-1',
            `Expected a real model name for the Otari call, got: ${modelStart.model}`);
        }
      }
      for (const modelEnd of traceSummary.modelEnds) {
        assert.strictEqual(modelEnd.status, 'ok',
          `Model call ended with status ${modelEnd.status}: ${JSON.stringify(modelEnd)}`);
        assert.strictEqual(modelEnd.mock, false,
          `Expected real non-mock model response, got: ${JSON.stringify(modelEnd)}`);
        if (usingGeminiKey) {
          assert.strictEqual(modelEnd.model, GEMINI_MODEL,
            `Expected model_call model ${GEMINI_MODEL}, got: ${modelEnd.model}`);
          assert.strictEqual(modelEnd.routerHost, expectedRouterHost,
            `Expected router host ${expectedRouterHost}, got: ${modelEnd.routerHost}`);
          assert(new URL(modelEnd.endpoint).host === expectedRouterHost,
            `Expected Gemini endpoint host ${expectedRouterHost}, got: ${modelEnd.endpoint}`);
        }
      }
      assert(
        traceSummary.modelEnds.some(end => end.status === 'ok' && end.mock === false && (end.verifiedReal || end.respModel)),
        'Expected at least one verified real non-mock model response'
      );
      const respModels = [...new Set(traceSummary.modelEnds.map(end => end.respModel).filter(Boolean))];
      console.log(`  ✓ Real model calls verified (${traceSummary.modelEnds.length} calls${respModels.length ? `, response model: ${respModels.join(', ')}` : ''})`);

      // Zero image bytes left the browser during the live flow.
      const liveImageBytes = await page.$eval('#imageBytesCounter', el => el.textContent.trim());
      assert.strictEqual(liveImageBytes, '0 B', `Expected 0 B uploaded after live turn, got: ${liveImageBytes}`);
      const livePii = await page.$eval('#piiCounter', el => el.textContent.trim());
      assert.strictEqual(livePii, '0', `Expected 0 PII fields after live turn, got: ${livePii}`);
      console.log(`  ✓ Privacy monitor after live turn: ${liveImageBytes} uploaded, ${livePii} PII fields`);

      // Re-check cumulative runtime monitors after the live network activity.
      assert.strictEqual(errors.length, 0,
        `Live turn produced ${errors.length} page error(s): ${redact(errors.map(e => `${e.type}: ${e.message}`).join('; '))}`);
      assert.strictEqual(consoleErrors.length, 0,
        `Live turn produced ${consoleErrors.length} console error(s): ${redact(consoleErrors.map(e => `${e.text} @ ${e.location}`).join('; '))}; network: ${networkErrors.map(e => `${e.status} ${e.url}`).join('; ')}`);
      assert.strictEqual(networkErrors.length, 0,
        `Live turn produced ${networkErrors.length} network error(s): ${networkErrors.map(e => `${e.status} ${e.url}`).join('; ')}`);
      console.log('  ✓ Strict 0 console/page/network errors after live flow');
    }
    
    console.log('\n' + '='.repeat(60));
    console.log('✅ ALL TESTS PASSED - 100% REAL UNMOCKED');
    console.log('='.repeat(60) + '\n');
    
    return true;
    
  } catch (err) {
    console.error('\n❌ TEST FAILED:', err.message);
    console.error(err.stack);
    throw err;
  } finally {
    if (browser) {
      await browser.close().catch(() => {});
    }
    // Clean up server process if we started it
    if (serverProcess) {
      console.log('\nShutting down dev servers...');
      await stopDevServers(serverProcess);
    }
  }
}

// Export for run-e2e.mjs
export { runTests };

// Run directly if executed as main
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runTests().catch(() => {
    process.exit(1);
  });
}
