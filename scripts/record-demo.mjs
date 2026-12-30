#!/usr/bin/env node
/**
 * FieldSense Mesh Demo Video Recorder
 * 
 * Records a smooth, paced 1920x1080 video of the full demo flow
 * for Devpost submission (90-105 seconds, under 2-minute limit).
 * 
 * Usage:
 *   npm run record:demo                           # Records from localhost:4101
 *   node scripts/record-demo.mjs --url https://... # Records from custom URL
 * 
 * Output:
 *   demo/video/fieldsense-demo-raw.webm
 *   demo/screenshots/*.png (clean 1080p screenshots)
 */

import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createConnection } from 'node:net';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = join(__dirname, '..');
const DEMO_DIR = join(ROOT_DIR, 'demo');
const VIDEO_DIR = join(DEMO_DIR, 'video');
const SCREENSHOTS_DIR = join(DEMO_DIR, 'screenshots');

// Ensure directories exist
mkdirSync(VIDEO_DIR, { recursive: true });
mkdirSync(SCREENSHOTS_DIR, { recursive: true });

// Parse --url argument
function parseArgs() {
  const args = process.argv.slice(2);
  let hubUrl = 'http://localhost:4101';
  
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--url' && args[i + 1]) {
      hubUrl = args[i + 1];
      i++;
    }
  }
  
  return { hubUrl };
}

// Default local peer origins for cross-origin verification
const PEER_ORIGINS = {
  agronomy: 'http://localhost:4102',
  coop: 'http://localhost:4103',
  outbreak: 'http://localhost:4104'
};
const LOCAL_PORTS = [4101, 4102, 4103, 4104];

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
 * Start dev servers if not running
 */
async function ensureDevServers() {
  const status = await Promise.all(LOCAL_PORTS.map(port => isPortListening(port)));
  
  if (status.every(Boolean)) {
    console.log('✓ Dev servers already running\n');
    return null;
  }
  
  if (status.some(Boolean)) {
    const busy = LOCAL_PORTS.filter((_, i) => status[i]);
    throw new Error(`Some dev server ports are already in use (${busy.join(', ')}). Stop the partial server and retry.`);
  }
  
  console.log('Starting dev servers...\n');
  
  const serverProcess = spawn(process.execPath, ['scripts/dev-servers.mjs'], {
    cwd: ROOT_DIR,
    stdio: ['ignore', 'inherit', 'inherit']
  });
  
  // Wait for all four origins to accept connections
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    await new Promise(r => setTimeout(r, 250));
    const listening = await Promise.all(LOCAL_PORTS.map(port => isPortListening(port)));
    if (listening.every(Boolean)) {
      console.log('✓ Dev servers started\n');
      return serverProcess;
    }
  }
  
  serverProcess.kill();
  throw new Error('Dev servers failed to start');
}

/**
 * Smooth scroll helper
 */
async function smoothScrollTo(page, selector, pauseMs = 500) {
  await page.$eval(selector, el => {
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });
  await page.waitForTimeout(pauseMs);
}

/**
 * Instant scroll helper for deterministic screenshots
 */
async function jumpScrollTo(page, selector) {
  await page.$eval(selector, el => {
    el.scrollIntoView({ behavior: 'instant', block: 'center' });
  });
  await page.waitForTimeout(400);
}

/**
 * Pause with visual feedback
 */
async function pause(seconds, label = '') {
  console.log(`  ⏸ ${label} (${seconds}s)`);
  await new Promise(r => setTimeout(r, seconds * 1000));
}

/**
 * Wait until a popup has closed
 */
async function waitForPopupClose(popup, timeout = 15000) {
  if (popup.isClosed()) return;
  await popup.waitForEvent('close', { timeout });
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
 * Main recording function
 */
async function recordDemo() {
  const { hubUrl } = parseArgs();
  
  console.log('\n' + '='.repeat(60));
  console.log('FieldSense Mesh Demo Recorder');
  console.log('='.repeat(60));
  console.log(`Target URL: ${hubUrl}`);
  console.log(`Output: ${VIDEO_DIR}`);
  console.log('='.repeat(60) + '\n');
  
  let serverProcess = null;
  let browser = null;
  
  try {
    // Start dev servers if needed (local mode only)
    if (hubUrl.includes('localhost')) {
      serverProcess = await ensureDevServers();
    }
    
    // Launch browser with video recording
    browser = await chromium.launch({
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox']
    });
    
    const context = await browser.newContext({
      viewport: { width: 1920, height: 1080 },
      locale: 'en-US',
      recordVideo: {
        dir: VIDEO_DIR,
        size: { width: 1920, height: 1080 }
      }
    });
    
    const page = await context.newPage();
    const video = page.video();
    
    // ========================================
    // SCENE 1: Hub Landing (0:00 - 0:10)
    // ========================================
    console.log('\n📹 Scene 1: Hub Landing');
    
    await page.goto(hubUrl, { waitUntil: 'networkidle', timeout: 30000 });
    await pause(2, 'Page load');
    
    // Show the header (with full origin pill) and intro
    await smoothScrollTo(page, '.intro', 1500);
    await pause(0.5, 'Intro section');
    
    // Show the five one-click sample cards
    await smoothScrollTo(page, '.sample-grid', 2500);
    const sampleCards = await page.$$('.sample-card');
    console.log(`  ✓ Found ${sampleCards.length} sample cards`);
    await pause(2, 'Sample cards showcase');
    
    // ========================================
    // SCENE 2: Local ONNX Diagnosis (0:10 - 0:25)
    // ========================================
    console.log('\n📹 Scene 2: Local ONNX Diagnosis');
    
    // Scroll to diagnosis workspace and pick the clean, self-consistent
    // Cedar Apple Rust sample (Top-1: "Cedar Apple Rust", 100%).
    await smoothScrollTo(page, '#diagnosis', 1000);
    const cleanCard = await page.$('.sample-card[data-sample="apple_cedar_rust"]');
    await cleanCard.click();
    console.log('  ✓ Clicked apple_cedar_rust sample');
    await pause(2, 'Sample selected');
    
    // Wait for THIS sample's image to finish drawing
    await page.waitForFunction(() => {
      const canvas = document.getElementById('previewCanvas');
      return canvas && canvas.dataset.loadedSample === 'apple_cedar_rust';
    }, null, { timeout: 10000 });
    
    // Click Run Local Diagnosis
    await page.click('#runDiagnosisBtn');
    console.log('  ✓ Clicked Run Local Diagnosis');
    await pause(2, 'Model loading / inference');
    
    // Wait for THIS diagnosis run to complete
    await page.waitForFunction(() => {
      const resultEl = document.getElementById('diagnosisResult');
      const metaRow = document.getElementById('metaRow');
      return resultEl &&
             resultEl.dataset.state === 'done' &&
             resultEl.dataset.sampleId === 'apple_cedar_rust' &&
             resultEl.querySelector('.condition') !== null &&
             metaRow && metaRow.style.display !== 'none';
    }, null, { timeout: 45000 });
    
    const condition = await page.$eval('#diagnosisResult .condition', el => el.textContent.trim());
    const confidence = await page.$eval('.confidence-bar .label span:last-child', el => el.textContent.trim());
    const cropName = await page.$eval('#diagnosisResult .crop', el => el.textContent.trim());
    if (cropName !== 'Apple') {
      throw new Error(`Expected crop "Apple" for Cedar Apple Rust, got: ${cropName}`);
    }
    console.log(`  ✓ ONNX inference complete: ${condition} ${confidence} (crop: ${cropName})`);
    
    // Showcase preview, diagnosis, and confidence bars
    await smoothScrollTo(page, '#resultGrid', 2500);
    await pause(2, 'Diagnosis + Top-3 confidence bars');
    
    // Show model source badge + inference time
    const modelSource = await page.$eval('.chip.model', el => el.textContent);
    const inferenceText = await page.$eval('#inferenceChip', el => el.textContent);
    console.log(`  ✓ Model: ${modelSource}`);
    console.log(`  ✓ ${inferenceText}`);
    await pause(1.5, 'Model source + inference time');
    
    // Show privacy monitor - 0 B uploaded
    await smoothScrollTo(page, '#monitor', 2000);
    const imageBytes = await page.$eval('#imageBytesCounter', el => el.textContent);
    console.log(`  ✓ Image bytes uploaded: ${imageBytes}`);
    await pause(1.5, 'Zero bytes proof');
    
    // ========================================
    // SCENE 3: 4-Origin Demo Walkthrough (0:25 - 0:42)
    // ========================================
    console.log('\n📹 Scene 3: 4-Origin Demo (Cedar Apple Rust)');
    
    // Scroll back to action buttons
    await smoothScrollTo(page, '.action-row', 1000);
    
    // Click Run Instant 4-Origin Demo
    await page.click('#runDemoBtn');
    console.log('  ✓ Clicked Run Instant 4-Origin Demo');
    await pause(1, 'Demo started');
    
    // Wait for peer summary and all deterministic results
    await page.waitForSelector('#peerSummary', { state: 'visible', timeout: 10000 });
    await page.waitForFunction(() => {
      const hub = document.getElementById('hubResult')?.textContent.trim();
      const agronomy = document.getElementById('agronomyResult')?.textContent.trim();
      const coop = document.getElementById('coopResult')?.textContent.trim();
      const outbreak = document.getElementById('outbreakResult')?.textContent.trim();
      const consent = document.getElementById('consentCard');
      return hub === 'Cedar Apple Rust' &&
             agronomy === '7.5L organic' &&
             coop === '3 packs • ₹1440.00' &&
             outbreak === 'No alerts' &&
             consent && consent.style.display === 'block';
    }, null, { timeout: 30000 });
    
    console.log('  ✓ All peer results populated');
    
    // Showcase each peer card (including requested-pack pricing and stock)
    await smoothScrollTo(page, '.peer-summary', 3000);
    const hubResult = await page.$eval('#hubResult', el => el.textContent.trim());
    const agronomyResult = await page.$eval('#agronomyResult', el => el.textContent.trim());
    const agronomyDetail = await page.$eval('#agronomyDetail', el => el.textContent.trim());
    const coopResult = await page.$eval('#coopResult', el => el.textContent.trim());
    const coopDetail = await page.$eval('#coopDetail', el => el.textContent.trim());
    const outbreakResult = await page.$eval('#outbreakResult', el => el.textContent.trim());
    console.log(`  ✓ Hub: ${hubResult}`);
    console.log(`  ✓ Agronomy: ${agronomyResult} - ${agronomyDetail}`);
    console.log(`  ✓ Co-op: ${coopResult} (${coopDetail})`);
    console.log(`  ✓ Outbreak: ${outbreakResult}`);
    await pause(4, '4-origin peer summary');
    
    // Show the origin-hop ledger with full hosts
    await smoothScrollTo(page, '#originLedger', 2500);
    await pause(2.5, 'Origin-hop ledger (read calls)');
    
    // Show consent preview (no personal identity fields)
    await smoothScrollTo(page, '#consentCard', 2000);
    await pause(1.5, 'Consent payload preview');
    
    // ========================================
    // SCENE 4: PII Rejection & Consent (0:42 - 1:03)
    // ========================================
    console.log('\n📹 Scene 4: PII Rejection & Consent');
    
    // Test PII Rejection - rejection renders as an inline banner in #consentCard
    console.log('  ✓ Testing PII rejection...');
    let piiDialog = null;
    const onDialog = async dialog => {
      piiDialog = dialog.message();
      await dialog.dismiss().catch(() => {});
    };
    page.on('dialog', onDialog);
    
    const piiPopupPromise = page.waitForEvent('popup', { timeout: 15000 });
    await page.click('#testPiiBtn');
    const piiPopup = await piiPopupPromise;
    await piiPopup.waitForLoadState('domcontentloaded').catch(() => {});
    await waitForPopupClose(piiPopup, 15000);
    await page.waitForFunction(() => {
      const el = document.getElementById('piiTestStatus');
      return el && !el.hidden &&
             el.textContent.includes('PII Rejection Test PASSED') &&
             el.textContent.includes('Unexpected arguments.phone.');
    }, null, { timeout: 10000 });
    page.off('dialog', onDialog);
    if (piiDialog) {
      throw new Error(`Expected inline PII banner without an alert dialog, got: ${piiDialog}`);
    }
    const piiMessage = await page.$eval('#piiTestStatus', el => el.textContent.trim());
    console.log(`  ✓ Inline PII rejection banner: ${piiMessage.split('\n')[0]}`);

    // Showcase the ledger marking the rejected PII call as BLOCKED.
    const blockedPiiStatus = await page.$$eval('#originLedger .ledger-entry', els => {
      const match = els
        .filter(el => el.querySelector('.action')?.textContent.trim() === 'submit_anonymous_signal')
        .map(el => el.querySelector('.ledger-status.blocked')?.textContent.trim() || null)
        .filter(Boolean)
        .pop();
      return match || null;
    });
    if (blockedPiiStatus !== 'BLOCKED (PII Rejected)') {
      throw new Error(`Expected blocked PII ledger row, got: ${blockedPiiStatus}`);
    }
    await smoothScrollTo(page, '#originLedger', 1800);
    await pause(3, 'Ledger marks rejected PII call BLOCKED');

    // Frame the inline banner proof inside the consent card
    await smoothScrollTo(page, '#consentCard', 2000);
    await pause(3.5, 'Inline PII rejection proof');
    
    // Confirm consent. Both write actions require confirmation in their
    // owning-origin popup, so collect popups and approve each one.
    const popups = [];
    const onPopup = popup => popups.push(popup);
    page.on('popup', onPopup);
    
    await page.click('#confirmConsentBtn');
    console.log('  ✓ Clicked Confirm & Proceed');
    
    // First popup: co-op reserve_pickup
    await waitForPopupCount(popups, 1, 15000);
    const coopPopup = popups[0];
    await coopPopup.waitForLoadState('domcontentloaded').catch(() => {});
    const coopConfirm = await coopPopup.waitForSelector(
      'dialog button:has-text("Confirm")',
      { timeout: 45000, state: 'visible' }
    );
    console.log('  ✓ Co-op confirmation dialog appeared');
    await coopConfirm.click();
    console.log('  ✓ Confirmed reserve_pickup');
    await waitForPopupClose(coopPopup, 15000);
    
    // Second popup: outbreak submit_anonymous_signal
    await waitForPopupCount(popups, 2, 30000);
    const outbreakPopup = popups[1];
    await outbreakPopup.waitForLoadState('domcontentloaded').catch(() => {});
    const outbreakConfirm = await outbreakPopup.waitForSelector(
      'dialog button:has-text("Confirm")',
      { timeout: 45000, state: 'visible' }
    );
    console.log('  ✓ Outbreak confirmation dialog appeared');
    await outbreakConfirm.click();
    console.log('  ✓ Confirmed submit_anonymous_signal');
    await waitForPopupClose(outbreakPopup, 15000);
    
    page.off('popup', onPopup);
    
    // Wait for consent card to hide after successful confirmation
    await page.waitForFunction(() => {
      const card = document.getElementById('consentCard');
      return card && (card.style.display === 'none' || getComputedStyle(card).display === 'none');
    }, null, { timeout: 30000 });
    
    console.log('  ✓ Consent confirmed');
    await pause(1, 'Reservation confirmed');
    
    // Show updated peer summary with hold code and real signal ID
    await smoothScrollTo(page, '.peer-summary', 2500);
    const coopResultAfter = await page.$eval('#coopResult', el => el.textContent.trim());
    const coopDetailAfter = await page.$eval('#coopDetail', el => el.textContent.trim());
    const outbreakDetailAfter = await page.$eval('#outbreakDetail', el => el.textContent.trim());
    console.log(`  ✓ Co-op: ${coopResultAfter} (${coopDetailAfter})`);
    console.log(`  ✓ Outbreak: ${outbreakDetailAfter}`);
    await pause(2, 'Hold code + signal ID');
    
    // Show ledger with reserve_pickup + submit_anonymous_signal appended
    await smoothScrollTo(page, '#originLedger', 2500);
    const ledgerActions = await page.$$eval('#originLedger .ledger-entry', els =>
      els.map(el => `${el.querySelector('.origin')?.textContent.trim()} ${el.querySelector('.action')?.textContent.trim()} ${el.querySelector('.bytes')?.textContent.trim()}`)
    );
    console.log(`  ✓ Ledger: ${ledgerActions.join(' | ')}`);
    await pause(3, 'Ledger with write actions + exact byte counts');
    
    // ========================================
    // SCENE 5: Viral Guidance (mosaic virus) & Agronomy Peer
    // ========================================
    console.log('\n📹 Scene 5: Viral Guidance & Agronomy Peer');
    
    // Click the tomato_mosaic_virus sample
    await smoothScrollTo(page, '.sample-grid', 1500);
    const mosaicCard = await page.$('.sample-card[data-sample="tomato_mosaic_virus"]');
    await mosaicCard.click();
    console.log('  ✓ Clicked tomato_mosaic_virus');
    await pause(1, 'Mosaic virus sample');
    
    // Wait for THIS sample's image to finish drawing
    await page.waitForFunction(() => {
      const canvas = document.getElementById('previewCanvas');
      return canvas && canvas.dataset.loadedSample === 'tomato_mosaic_virus';
    }, null, { timeout: 10000 });
    
    // Run the 4-origin demo on mosaic virus: zero-fungicide viral guidance,
    // "No spray required" at co-op, and an anonymous-signal-only consent card.
    await smoothScrollTo(page, '.action-row', 600);
    await page.click('#runDemoBtn');
    await pause(1, 'Mosaic 4-origin demo started');
    await page.waitForFunction(() => {
      const hub = document.getElementById('hubResult')?.textContent.trim();
      const agronomy = document.getElementById('agronomyResult')?.textContent.trim();
      const coop = document.getElementById('coopResult')?.textContent.trim();
      const outbreak = document.getElementById('outbreakResult')?.textContent.trim();
      const consent = document.getElementById('consentCard');
      return hub === 'Tomato Mosaic Virus' &&
             agronomy === '0L organic' &&
             coop === 'No spray required' &&
             outbreak === 'No alerts' &&
             consent && consent.style.display === 'block';
    }, null, { timeout: 30000 });
    console.log('  ✓ Mosaic virus 4-origin demo complete');
    
    const mosaicAgronomyDetail = await page.$eval('#agronomyDetail', el => el.textContent.trim());
    const mosaicCoopDetail = await page.$eval('#coopDetail', el => el.textContent.trim());
    console.log(`  ✓ Viral guidance: 0L organic - ${mosaicAgronomyDetail}`);
    console.log(`  ✓ Co-op advisory: ${mosaicCoopDetail}`);
    
    // Hold on the peer summary showing zero-fungicide viral guidance
    await smoothScrollTo(page, '.peer-summary', 3000);
    await pause(4.5, 'Zero-fungicide viral guidance + No spray required');
    
    // Show consent preview contains only the anonymous signal (no hold)
    await smoothScrollTo(page, '#consentCard', 2000);
    await pause(2.5, 'Anonymous-signal-only consent preview');
    
    // Navigate the recorded page to the independent agronomy peer origin
    console.log('  ✓ Opening agronomy peer origin...');
    await page.goto(PEER_ORIGINS.agronomy, { waitUntil: 'networkidle', timeout: 30000 });
    await page.waitForSelector('.assistant-settings', { timeout: 10000 }).catch(() => {});
    await page.$eval('.assistant-settings', el => { el.open = false; }).catch(() => {});
    await pause(4, 'Agronomy peer - independent origin');
    
    // ========================================
    // SCENE 6: Clean pan over Live OAW Agent Panel + Otari badge
    // ========================================
    console.log('\n📹 Scene 6: Live OAW Agent Panel + Mozilla Otari BYOK');
    
    // Return to the hub and collapse the auto-opened API key drawer so the
    // closing pan stays clean and focused on the panel + Mozilla Otari badge.
    await page.goto(hubUrl, { waitUntil: 'networkidle', timeout: 30000 });
    await page.waitForSelector('.sample-card', { timeout: 10000 });
    await page.waitForSelector('.assistant-settings.ns-settings', { timeout: 10000 }).catch(() => {});
    await page.$eval('.assistant-settings', el => { el.open = false; }).catch(() => {});
    await pause(0.4, 'Collapsed API key drawer');
    
    await smoothScrollTo(page, '#assistant-heading', 1800);
    await pause(1.5, 'Live OAW Agent Panel');
    await smoothScrollTo(page, '.assistant-note', 2500);
    await pause(3.5, 'Mozilla Otari BYOK badge');
    
    // ========================================
    // Finalize video recording before clean screenshots
    // ========================================
    await context.close();
    await browser.close();
    browser = null;
    
    const videoPath = await video.path();
    const targetPath = join(VIDEO_DIR, 'fieldsense-demo-raw.webm');
    
    if (!videoPath || !existsSync(videoPath)) {
      throw new Error('Playwright did not produce a demo video');
    }
    
    rmSync(targetPath, { force: true });
    renameSync(videoPath, targetPath);
    
    // Remove per-popup recordings; only keep the main page video
    for (const name of readdirSync(VIDEO_DIR)) {
      if (name.endsWith('.webm') && name !== 'fieldsense-demo-raw.webm') {
        rmSync(join(VIDEO_DIR, name), { force: true });
      }
    }
    console.log(`\n🎬 Video saved: ${targetPath}`);
    
    // ========================================
    // Final screenshot captures (fresh browser, clean state)
    // ========================================
    console.log('\n📸 Capturing clean screenshots...');
    
    browser = await chromium.launch({
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox']
    });
    const shotContext = await browser.newContext({
      viewport: { width: 1920, height: 1080 },
      locale: 'en-US'
    });
    const shotPage = await shotContext.newPage();
    
    // Reset to hub and capture clean shots
    await shotPage.goto(hubUrl, { waitUntil: 'networkidle', timeout: 30000 });
    await shotPage.waitForSelector('.sample-grid');
    
    // Screenshot 1: Hub overview
    await shotPage.screenshot({ 
      path: join(SCREENSHOTS_DIR, '01-hub-overview.png'),
      fullPage: false
    });
    console.log('  ✓ 01-hub-overview.png');
    
    // Click clean Cedar Apple Rust sample, run diagnosis
    await shotPage.click('.sample-card[data-sample="apple_cedar_rust"]');
    await shotPage.waitForFunction(() => {
      const canvas = document.getElementById('previewCanvas');
      return canvas && canvas.dataset.loadedSample === 'apple_cedar_rust';
    }, null, { timeout: 10000 });
    await shotPage.click('#runDiagnosisBtn');
    await shotPage.waitForFunction(() => {
      const resultEl = document.getElementById('diagnosisResult');
      const metaRow = document.getElementById('metaRow');
      return resultEl &&
             resultEl.dataset.state === 'done' &&
             resultEl.dataset.sampleId === 'apple_cedar_rust' &&
             resultEl.querySelector('.condition') !== null &&
             metaRow && metaRow.style.display !== 'none';
    }, null, { timeout: 45000 });
    
    // Screenshot 2: Local ONNX diagnosis (Cedar Apple Rust 100% Top-1)
    await jumpScrollTo(shotPage, '#resultGrid');
    await shotPage.screenshot({ 
      path: join(SCREENSHOTS_DIR, '02-local-onnx-diagnosis.png'),
      fullPage: false
    });
    console.log('  ✓ 02-local-onnx-diagnosis.png (Cedar Apple Rust 100%)');
    
    // Run full demo for screenshots 3 & 4
    await shotPage.click('#runDemoBtn');
    await shotPage.waitForFunction(() => {
      const hub = document.getElementById('hubResult')?.textContent.trim();
      const agronomy = document.getElementById('agronomyResult')?.textContent.trim();
      const coop = document.getElementById('coopResult')?.textContent.trim();
      const outbreak = document.getElementById('outbreakResult')?.textContent.trim();
      const consent = document.getElementById('consentCard');
      return hub === 'Cedar Apple Rust' &&
             agronomy === '7.5L organic' &&
             coop === '3 packs • ₹1440.00' &&
             outbreak === 'No alerts' &&
             consent && consent.style.display === 'block';
    }, null, { timeout: 60000 });
    await shotPage.waitForSelector('#consentCard', { state: 'visible', timeout: 10000 });
    
    // Screenshot 3: 4-origin cascade
    await jumpScrollTo(shotPage, '.peer-summary');
    await shotPage.screenshot({ 
      path: join(SCREENSHOTS_DIR, '03-four-origin-cascade.png'),
      fullPage: false
    });
    console.log('  ✓ 03-four-origin-cascade.png');
    
    // Screenshot 4: Consent and inline PII guard
    const shotPiiPopupPromise = shotPage.waitForEvent('popup', { timeout: 15000 });
    await shotPage.click('#testPiiBtn');
    const shotPiiPopup = await shotPiiPopupPromise;
    await shotPiiPopup.waitForLoadState('domcontentloaded').catch(() => {});
    await waitForPopupClose(shotPiiPopup, 15000);
    await shotPage.waitForFunction(() => {
      const el = document.getElementById('piiTestStatus');
      return el && !el.hidden && el.textContent.includes('PII Rejection Test PASSED');
    }, null, { timeout: 10000 });
    await jumpScrollTo(shotPage, '#consentCard');
    await shotPage.screenshot({ 
      path: join(SCREENSHOTS_DIR, '04-consent-and-pii-guard.png'),
      fullPage: false
    });
    console.log('  ✓ 04-consent-and-pii-guard.png');
    
    await shotContext.close();
    await browser.close();
    browser = null;
    
    // ========================================
    // Print ffmpeg command
    // ========================================
    console.log('\n' + '='.repeat(60));
    console.log('To convert to H.264 MP4 for Devpost voiceover editing:');
    console.log('='.repeat(60));
    console.log(`
ffmpeg -i demo/video/fieldsense-demo-raw.webm \\
  -c:v libx264 -preset medium -crf 23 \\
  -c:a aac -b:a 128k \\
  -movflags +faststart \\
  demo/video/fieldsense-demo.mp4
`);
    console.log('='.repeat(60));
    console.log('✅ Demo recording complete!');
    console.log('='.repeat(60) + '\n');
    
  } catch (err) {
    console.error('\n❌ Recording failed:', err.message);
    console.error(err.stack);
    throw err;
  } finally {
    if (browser) {
      await browser.close().catch(() => {});
    }
    // Clean up server process
    if (serverProcess) {
      console.log('\nShutting down dev servers...');
      if (process.platform === 'win32') {
        await new Promise((resolve) => {
          const killer = spawn('taskkill', ['/pid', serverProcess.pid.toString(), '/f', '/t'], {
            stdio: 'ignore'
          });
          killer.once('exit', resolve);
          killer.once('error', resolve);
        });
      } else {
        serverProcess.kill('SIGTERM');
      }
    }
  }
}

// Run
recordDemo().catch(err => {
  process.exit(1);
});
