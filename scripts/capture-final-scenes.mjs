#!/usr/bin/env node
/**
 * FieldSense Mesh Final Scene Recorder
 *
 * Records five clean, zero-dead-air 1920x1080 WebM clips for the final demo
 * video using Playwright recordVideo. A full-viewport magenta marker overlay
 * covers every document while the recorder waits on network, ONNX warm-up,
 * demo bridges, live LLM thinking, and popup confirmations. FFmpeg frame
 * analysis then trims the raw recording down to the visible runs only.
 *
 * Usage:
 *   node scripts/capture-final-scenes.mjs
 *   node scripts/capture-final-scenes.mjs --hub-url https://fieldsense-mesh-hub.pages.dev
 *   node scripts/capture-final-scenes.mjs --only scene01,scene05
 *
 * Outputs:
 *   demo/video/scenes/scene01_intro.webm
 *   demo/video/scenes/scene02_onnx_and_mesh.webm
 *   demo/video/scenes/scene03_pii_and_write_consent.webm
 *   demo/video/scenes/scene04_viral_and_live_ai.webm
 *   demo/video/scenes/scene05_community_and_outro.webm
 *   demo/screenshots/00-cover-architecture.png
 */

import { chromium } from 'playwright';
import { spawn, spawnSync } from 'node:child_process';
import { lookup } from 'node:dns/promises';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync
} from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createConnection } from 'node:net';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = join(__dirname, '..');
const PRESENTATION_DIR = join(ROOT_DIR, 'presentation');
const DEMO_DIR = join(ROOT_DIR, 'demo');
const VIDEO_DIR = join(DEMO_DIR, 'video');
const SCENES_DIR = join(VIDEO_DIR, 'scenes');
const SCREENSHOTS_DIR = join(DEMO_DIR, 'screenshots');
const TMP_DIR = join(VIDEO_DIR, '.capture-tmp');

const DEFAULT_HUB_URL = 'https://fieldsense-mesh-hub.pages.dev';
const PRESENTATION_ORIGIN = 'http://127.0.0.1:4173';
const FPS = 25;
const MIN_SEGMENT_SECONDS = 0.5;

// Live BYOK assistant settings (mirrors the E2E suite)
const GEMINI_PROVIDER_URL = 'https://generativelanguage.googleapis.com/v1beta/openai';
const GEMINI_MODEL = 'gemini-3.5-flash-lite';
const LIVE_ASSISTANT_PROMPT =
  'Diagnose the Apple Cedar Rust leaf for 2.5 hectares in grid AA-12, ' +
  'calculate an organic dosage plan from agronomy peer, then use that plan\'s treatment ID ' +
  'to check co-op stock and total cost, and check regional outbreak advisories';
const GEMINI_MANIFEST_URL = 'https://generativelanguage.googleapis.com/agent-manifest.json';

const SCENE_FILES = {
  scene01: 'scene01_intro.webm',
  scene02: 'scene02_onnx_and_mesh.webm',
  scene03: 'scene03_pii_and_write_consent.webm',
  scene04: 'scene04_viral_and_live_ai.webm',
  scene05: 'scene05_community_and_outro.webm'
};
const ALL_SCENE_IDS = Object.keys(SCENE_FILES);
const PEER_NAMES = ['agronomy', 'coop', 'outbreak'];
const PROD_PEER_ENV = {
  agronomy: 'AGRONOMY_URL',
  coop: 'COOP_URL',
  outbreak: 'OUTBREAK_URL'
};

// ============================================================
// Key-safe environment loading
// ============================================================

/**
 * Fill missing environment variables from a .env file without logging values.
 * Existing environment variables always take precedence.
 */
function loadDotEnv(filePath) {
  if (!existsSync(filePath)) return;
  let content;
  try {
    content = readFileSync(filePath, 'utf8');
  } catch {
    return;
  }
  if (content.charCodeAt(0) === 0xfeff) content = content.slice(1);
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) continue;
    const key = match[1];
    const rawValue = match[2].trim();
    let value = '';
    if (rawValue.startsWith('"')) {
      let closed = false;
      for (let i = 1; i < rawValue.length; i++) {
        const ch = rawValue[i];
        if (ch === '\\' && i + 1 < rawValue.length) {
          const next = rawValue[++i];
          if (next === 'n') value += '\n';
          else if (next === 'r') value += '\r';
          else if (next === 't') value += '\t';
          else value += next;
        } else if (ch === '"') {
          closed = true;
          break;
        } else {
          value += ch;
        }
      }
      if (!closed) continue;
    } else if (rawValue.startsWith("'")) {
      const end = rawValue.indexOf("'", 1);
      if (end === -1) continue;
      value = rawValue.slice(1, end);
    } else {
      const comment = rawValue.search(/\s#/);
      value = (comment === -1 ? rawValue : rawValue.slice(0, comment)).trim();
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

// ============================================================
// CLI & URL helpers
// ============================================================

function normalizeHubUrl(value) {
  let parsed;
  try {
    parsed = new URL(String(value || '').trim());
  } catch {
    throw new Error(`Invalid --hub-url value: ${value}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported --hub-url protocol: ${parsed.protocol}`);
  }
  parsed.hash = '';
  parsed.search = '';
  return parsed.toString().replace(/\/+$/, '');
}

function printUsage() {
  console.log(`
FieldSense Mesh final scene recorder

Usage:
  node scripts/capture-final-scenes.mjs [--hub-url <url>] [--only <scenes>]

Options:
  --hub-url <url>   Live hub URL (default: ${DEFAULT_HUB_URL})
  --only <scenes>   Comma-separated subset of: ${ALL_SCENE_IDS.join(', ')}
  --help            Show this help

Outputs:
  demo/video/scenes/*.webm
  demo/screenshots/00-cover-architecture.png
`);
}

function parseArgs(argv) {
  const options = { hubUrl: DEFAULT_HUB_URL, only: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      printUsage();
      process.exit(0);
    } else if (arg === '--hub-url') {
      if (!argv[i + 1]) throw new Error('--hub-url requires a value');
      options.hubUrl = normalizeHubUrl(argv[++i]);
    } else if (arg.startsWith('--hub-url=')) {
      options.hubUrl = normalizeHubUrl(arg.slice('--hub-url='.length));
    } else if (arg === '--only') {
      if (!argv[i + 1]) throw new Error('--only requires a comma-separated scene list');
      options.only = parseOnlyList(argv[++i]);
    } else if (arg.startsWith('--only=')) {
      options.only = parseOnlyList(arg.slice('--only='.length));
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return options;
}

function parseOnlyList(value) {
  const ids = String(value).split(',').map(part => part.trim()).filter(Boolean);
  if (!ids.length) throw new Error('--only list is empty');
  for (const id of ids) {
    if (!ALL_SCENE_IDS.includes(id)) {
      throw new Error(`Unknown scene "${id}" in --only (expected one of: ${ALL_SCENE_IDS.join(', ')})`);
    }
  }
  return [...new Set(ids)];
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function peerHost(url) {
  return new URL(url).host;
}

/**
 * Resolve peer origins from the hub URL, honoring AGRONOMY_URL / COOP_URL /
 * OUTBREAK_URL overrides for production and keeping localhost strictly local.
 */
function resolvePeers(hubUrl, env = process.env) {
  const hub = new URL(hubUrl);
  const isLocal = hub.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(hub.hostname);
  if (isLocal) {
    return Object.fromEntries(
      PEER_NAMES.map(name => [name, `http://${hub.hostname}:${{ agronomy: 4102, coop: 4103, outbreak: 4104 }[name]}`])
    );
  }
  const match = hub.hostname.match(/^(.*)-hub(\..+)?$/i);
  const prefix = match ? match[1] : 'fieldsense-mesh';
  const suffix = match && match[2] ? match[2] : '.pages.dev';
  return Object.fromEntries(
    PEER_NAMES.map(name => {
      const override = String(env[PROD_PEER_ENV[name]] || '').trim();
      const raw = override || `https://${prefix}-${name}${suffix}`;
      return [name, new URL(raw).origin];
    })
  );
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Resolve remote hostnames to IPv4 addresses for Chromium's
 * --host-resolver-rules. IPv6/DNS blips on this network otherwise cause
 * intermittent ERR_NAME_NOT_RESOLVED / ERR_CONNECTION_TIMED_OUT navigations.
 * Hostnames stay intact for TLS SNI and HTTP Host headers; local hosts and
 * literal IPs are never mapped.
 */
async function buildHostResolverRules(urls) {
  const hosts = new Set();
  for (const value of urls) {
    try {
      const parsed = new URL(value);
      const host = parsed.hostname;
      if (!host || ['localhost', '127.0.0.1', '::1'].includes(host.toLowerCase())) continue;
      if (/^[0-9.]+$/.test(host) || host.includes(':')) continue;
      hosts.add(host);
    } catch {
      // Ignore malformed URLs; navigation will report them later.
    }
  }
  const rules = [];
  for (const host of hosts) {
    try {
      const { address } = await lookup(host, { family: 4 });
      if (address) rules.push(`MAP ${host} ${address}`);
    } catch (err) {
      console.warn(`  ! IPv4 lookup failed for ${host} (${err.code || err.message}); using system DNS`);
    }
  }
  return rules.join(', ');
}

const TRANSIENT_NAV_ERROR = /net::ERR_(?:NAME_NOT_RESOLVED|NAME_RESOLUTION_FAILED|CONNECTION_(?:CLOSED|RESET|REFUSED|TIMED_OUT|ABORTED|FAILED)|TIMED_OUT|INTERNET_DISCONNECTED|NETWORK_CHANGED|HTTP2_PROTOCOL_ERROR|EMPTY_RESPONSE|SOCKET_NOT_CONNECTED)|interrupted by another navigation|chrome-error:\/\/chromewebdata/i;

/**
 * Navigate with retries for transient DNS / connection blips so a brief
 * network hiccup does not abort an entire production recording run.
 */
async function gotoWithRetry(page, url, options = {}, label = 'navigation', attempts = 4) {
  const { timeout = 60000, ...rest } = options;
  let lastError = null;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await page.goto(url, { timeout, ...rest });
    } catch (err) {
      lastError = err;
      const message = String(err?.message || err);
      if (attempt >= attempts || !TRANSIENT_NAV_ERROR.test(message)) throw err;
      const line = message.split(/\r?\n/)[0];
      console.warn(`  … ${label}: transient navigation error (${line}); retry ${attempt + 1}/${attempts}`);
      // Let any chrome-error fallback navigation settle before retrying.
      await page.waitForLoadState('domcontentloaded', { timeout: 2000 }).catch(() => {});
      await sleep(2000 * attempt);
    }
  }
  throw lastError;
}

// ============================================================
// Presentation Vite server lifecycle
// ============================================================

function isPortListening(port, hostname = '127.0.0.1') {
  return new Promise(resolve => {
    const socket = createConnection({ port, host: hostname, timeout: 1000 });
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('error', () => resolve(false));
    socket.once('timeout', () => { socket.destroy(); resolve(false); });
  });
}

async function fetchText(url, timeoutMs = 2500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    const text = await res.text();
    return { ok: res.ok, status: res.status, text };
  } catch {
    return { ok: false, status: 0, text: '' };
  } finally {
    clearTimeout(timer);
  }
}

async function stopChildProcess(proc) {
  if (!proc || proc.exitCode !== null) return;
  if (process.platform === 'win32') {
    await new Promise(resolve => {
      const killer = spawn('taskkill', ['/pid', String(proc.pid), '/f', '/t'], { stdio: 'ignore' });
      killer.once('exit', resolve);
      killer.once('error', resolve);
    });
  } else {
    proc.kill('SIGTERM');
  }
}

async function ensurePresentationServer() {
  const url = `${PRESENTATION_ORIGIN}/`;
  if (await isPortListening(4173, '127.0.0.1')) {
    const probe = await fetchText(url, 3000);
    if (probe.ok && probe.text.includes('id="root"')) {
      console.log('✓ Reusing existing presentation server at http://127.0.0.1:4173');
      return null;
    }
    throw new Error('Port 4173 is already in use by another service. Stop it before recording presentation scenes.');
  }

  const viteBin = join(PRESENTATION_DIR, 'node_modules', 'vite', 'bin', 'vite.js');
  if (!existsSync(viteBin)) {
    throw new Error('presentation/node_modules/vite is missing. Run: npm --prefix presentation install');
  }

  console.log('Starting presentation Vite server on http://127.0.0.1:4173 ...');
  let output = '';
  const proc = spawn(
    process.execPath,
    [viteBin, '--host', '127.0.0.1', '--port', '4173', '--strictPort'],
    { cwd: PRESENTATION_DIR, stdio: ['ignore', 'pipe', 'pipe'] }
  );
  proc.stdout.on('data', chunk => { output += chunk.toString(); });
  proc.stderr.on('data', chunk => { output += chunk.toString(); });
  let exited = false;
  proc.once('exit', () => { exited = true; });

  const deadline = Date.now() + 25000;
  while (Date.now() < deadline) {
    if (exited) {
      throw new Error(`Presentation Vite server exited before becoming ready:\n${output}`);
    }
    const probe = await fetchText(url, 1500);
    if (probe.ok && probe.text.includes('id="root"')) {
      await sleep(250);
      console.log('✓ Presentation Vite server ready');
      return proc;
    }
    await sleep(250);
  }
  await stopChildProcess(proc);
  throw new Error(`Presentation Vite server did not become ready in time:\n${output}`);
}

// ============================================================
// FFmpeg / FFprobe helpers
// ============================================================

function runFfmpeg(args, { maxBuffer = 64 * 1024 * 1024 } = {}) {
  const res = spawnSync('ffmpeg', args, { encoding: 'utf8', maxBuffer });
  if (res.error) throw new Error(`ffmpeg failed to start: ${res.error.message}`);
  if (res.status !== 0) {
    const tail = String(res.stderr || '').trim().split(/\r?\n/).slice(-8).join('\n');
    throw new Error(`ffmpeg exited with code ${res.status}:\n${tail}`);
  }
  return res;
}

function probeMedia(file) {
  const res = spawnSync(
    'ffprobe',
    [
      '-v', 'error',
      '-show_entries', 'format=duration:stream=codec_type,codec_name,width,height,r_frame_rate',
      '-of', 'json',
      file
    ],
    { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }
  );
  if (res.error) throw new Error(`ffprobe failed to start: ${res.error.message}`);
  if (res.status !== 0) {
    throw new Error(`ffprobe exited with code ${res.status}: ${String(res.stderr || '').trim()}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(res.stdout);
  } catch (err) {
    throw new Error(`Unable to parse ffprobe output for ${file}: ${err.message}`);
  }
  const duration = Number.parseFloat(parsed.format?.duration || '0');
  return { duration: Number.isFinite(duration) ? duration : 0, streams: parsed.streams || [] };
}

/**
 * Decode the raw recording to 32x32 RGB frames at 25 fps and classify each
 * frame as the magenta cut marker or visible content. Keeps non-marker runs
 * that appear after the first marker frame and last at least 0.5 seconds.
 */
function detectSegments(rawPath, label) {
  const res = spawnSync(
    'ffmpeg',
    [
      '-v', 'error',
      '-i', rawPath,
      '-vf', `fps=${FPS},scale=32:32:flags=area,format=rgb24`,
      '-f', 'rawvideo',
      '-pix_fmt', 'rgb24',
      'pipe:1'
    ],
    { maxBuffer: 512 * 1024 * 1024 }
  );
  if (res.error) throw new Error(`ffmpeg frame analysis failed to start: ${res.error.message}`);
  if (res.status !== 0) {
    throw new Error(`ffmpeg frame analysis failed for ${label}: ${String(res.stderr || '').trim().split(/\r?\n/).slice(-5).join('\n')}`);
  }

  const buf = res.stdout;
  const pixelsPerFrame = 32 * 32;
  const frameSize = pixelsPerFrame * 3;
  const frameCount = Math.floor(buf.length / frameSize);
  if (frameCount === 0) throw new Error(`No decodable frames found in ${label} recording`);

  const isMarker = new Uint8Array(frameCount);
  let markerCount = 0;
  for (let f = 0; f < frameCount; f++) {
    const base = f * frameSize;
    let magenta = 0;
    for (let p = 0; p < pixelsPerFrame; p++) {
      const o = base + p * 3;
      if (buf[o] >= 225 && buf[o + 1] <= 35 && buf[o + 2] >= 225) magenta++;
    }
    if (magenta >= pixelsPerFrame * 0.95) {
      isMarker[f] = 1;
      markerCount++;
    }
  }

  let firstMarker = -1;
  for (let f = 0; f < frameCount; f++) {
    if (isMarker[f]) { firstMarker = f; break; }
  }
  if (firstMarker === -1) {
    throw new Error(`No magenta marker frames found in ${label} recording`);
  }

  const runs = [];
  let start = -1;
  for (let f = firstMarker + 1; f < frameCount; f++) {
    const isContent = isMarker[f] === 0;
    if (isContent && start === -1) start = f;
    if (!isContent && start !== -1) {
      runs.push({ start, end: f });
      start = -1;
    }
  }
  if (start !== -1) runs.push({ start, end: frameCount });

  const minFrames = Math.ceil(MIN_SEGMENT_SECONDS * FPS);
  const kept = runs.filter(run => (run.end - run.start) >= minFrames);
  const keptDesc = kept
    .map(run => `${(run.start / FPS).toFixed(2)}-${(run.end / FPS).toFixed(2)}s (${((run.end - run.start) / FPS).toFixed(2)}s)`)
    .join(', ');
  console.log(
    `  • ${label} analysis: raw ${(frameCount / FPS).toFixed(1)}s, ` +
    `${markerCount} marker frames, first marker @ ${(firstMarker / FPS).toFixed(2)}s, ` +
    `${runs.length} candidate run(s), kept ${kept.length}: ${keptDesc || '(none)'}`
  );
  if (!kept.length) {
    throw new Error(`No visible segment >= ${MIN_SEGMENT_SECONDS}s found in ${label} recording (candidates: ${runs.length})`);
  }
  return { segments: kept, frameCount, markerCount, firstMarker };
}

function trimAndConcat(rawPath, segments, outPath, label) {
  const n = segments.length;
  let filter;
  if (n === 1) {
    const seg = segments[0];
    filter = `[0:v]fps=${FPS},trim=start_frame=${seg.start}:end_frame=${seg.end},setpts=PTS-STARTPTS,format=yuv420p[vout]`;
  } else {
    const splitOutputs = segments.map((_, index) => `[sp${index}]`).join('');
    filter = `[0:v]fps=${FPS},split=${n}${splitOutputs};`;
    for (let i = 0; i < n; i++) {
      const seg = segments[i];
      filter += `[sp${i}]trim=start_frame=${seg.start}:end_frame=${seg.end},setpts=PTS-STARTPTS[v${i}];`;
    }
    filter += `${segments.map((_, index) => `[v${index}]`).join('')}concat=n=${n}:v=1:a=0,format=yuv420p[vout]`;
  }

  const tmpPath = `${outPath}.tmp.webm`;
  rmSync(tmpPath, { force: true });
  runFfmpeg([
    '-y', '-hide_banner', '-loglevel', 'error',
    '-i', rawPath,
    '-filter_complex', filter,
    '-map', '[vout]',
    '-an',
    '-r', String(FPS),
    '-c:v', 'libvpx-vp9',
    '-b:v', '0',
    '-crf', '28',
    '-deadline', 'good',
    '-cpu-used', '4',
    '-row-mt', '1',
    '-tile-columns', '2',
    '-pix_fmt', 'yuv420p',
    tmpPath
  ]);

  const media = probeMedia(tmpPath);
  const video = media.streams.find(stream => stream.codec_type === 'video');
  assert(video, `Trimmed output has no video stream: ${tmpPath}`);
  assert(video.width === 1920 && video.height === 1080, `${label}: expected 1920x1080 output, got ${video.width}x${video.height}`);
  const [num, den] = String(video.r_frame_rate || '0/1').split('/').map(Number);
  assert(den > 0 && Math.abs(num / den - FPS) < 0.01, `${label}: expected ${FPS} fps output, got ${video.r_frame_rate}`);

  rmSync(outPath, { force: true });
  renameSync(tmpPath, outPath);
  return {
    duration: media.duration,
    width: video.width,
    height: video.height,
    codec: video.codec_name,
    fps: video.r_frame_rate
  };
}

// ============================================================
// Playwright recording helpers + magenta marker overlay
// ============================================================

/**
 * Runs inside every new document before page scripts. The marker starts
 * visible (pure magenta #ff00ff) and covers the full viewport.
 */
function markerInitScript() {
  const STYLE_TEXT = '#__capture_marker{position:fixed !important;left:0 !important;top:0 !important;width:100vw !important;height:100vh !important;margin:0 !important;padding:0 !important;border:0 !important;z-index:2147483647 !important;pointer-events:none !important;background:#ff00ff !important;display:block !important;opacity:1 !important;visibility:visible !important;}';
  const attach = () => {
    if (!document.documentElement) return null;
    let el = document.getElementById('__capture_marker');
    if (!el) {
      el = document.createElement('div');
      el.id = '__capture_marker';
      el.setAttribute('aria-hidden', 'true');
      if (!document.getElementById('__capture_marker_style')) {
        const style = document.createElement('style');
        style.id = '__capture_marker_style';
        style.textContent = STYLE_TEXT;
        (document.head || document.documentElement).appendChild(style);
      }
      document.documentElement.appendChild(el);
    } else if (!el.isConnected) {
      document.documentElement.appendChild(el);
    }
    return el;
  };
  attach();
  document.addEventListener('DOMContentLoaded', attach, { once: true });
  window.__captureMarkerAttach = attach;
}

async function markerShow(page) {
  await page.evaluate(() => {
    let el = document.getElementById('__capture_marker');
    if (!el && typeof window.__captureMarkerAttach === 'function') el = window.__captureMarkerAttach();
    if (!el) {
      el = document.createElement('div');
      el.id = '__capture_marker';
      el.style.cssText = 'position:fixed;left:0;top:0;width:100vw;height:100vh;z-index:2147483647;pointer-events:none;background:#ff00ff;';
      document.documentElement.appendChild(el);
    }
    el.style.setProperty('display', 'block', 'important');
  }).catch(() => {});
  // Let the compositor commit at least two marker frames before cutting.
  await sleep(90);
}

async function markerHide(page) {
  await page.evaluate(() => {
    const el = document.getElementById('__capture_marker');
    if (el) el.style.setProperty('display', 'none', 'important');
  });
}

async function startRecordedSession(browser, options = {}) {
  const { label, storageState = undefined, configureContext = null, initScript = markerInitScript } = options;
  const rawDir = join(
    TMP_DIR,
    `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  );
  mkdirSync(rawDir, { recursive: true });

  const contextOptions = {
    viewport: { width: 1920, height: 1080 },
    locale: 'en-US',
    recordVideo: { dir: rawDir, size: { width: 1920, height: 1080 } }
  };
  if (storageState) contextOptions.storageState = storageState;

  const context = await browser.newContext(contextOptions);
  if (initScript) await context.addInitScript(initScript);

  const errors = [];
  const monitored = new WeakSet();
  const monitorPage = page => {
    if (monitored.has(page)) return;
    monitored.add(page);
    page.on('console', msg => {
      if (msg.type() === 'error') errors.push(`console error: ${msg.text()}`);
    });
    page.on('pageerror', err => {
      errors.push(`page error: ${err.message}`);
    });
    page.on('response', response => {
      if (response.status() >= 400) {
        errors.push(`HTTP ${response.status()}: ${response.url()}`);
      }
    });
  };
  context.on('page', monitorPage);

  if (configureContext) await configureContext(context);

  const page = await context.newPage();
  monitorPage(page);
  const video = page.video();

  let closed = false;
  const closeAndGetRaw = async () => {
    if (!closed) {
      closed = true;
      await context.close().catch(() => {});
    }
    const rawPath = await video.path();
    if (!rawPath || !existsSync(rawPath)) {
      throw new Error(`Playwright did not produce a video for ${label}`);
    }
    return rawPath;
  };
  const cleanupRaw = () => {
    rmSync(rawDir, { recursive: true, force: true });
  };

  return { context, page, errors, video, rawDir, closeAndGetRaw, cleanupRaw };
}

function assertNoBrowserErrors(errors, label) {
  if (errors.length > 0) {
    const listed = errors.slice(0, 12).map(item => `    - ${item}`).join('\n');
    throw new Error(`${label} recorded ${errors.length} browser error(s):\n${listed}`);
  }
}

async function finishScene(session, sceneId, label, stageError) {
  let rawPath = null;
  let closeError = null;
  try {
    rawPath = await session.closeAndGetRaw();
  } catch (err) {
    closeError = err;
  }
  try {
    if (stageError) throw stageError;
    if (closeError) throw closeError;
    const detection = detectSegments(rawPath, label);
    const outPath = join(SCENES_DIR, SCENE_FILES[sceneId]);
    const info = trimAndConcat(rawPath, detection.segments, outPath, label);
    console.log(`  ✓ ${SCENE_FILES[sceneId]}: ${info.duration.toFixed(2)}s, ${info.width}x${info.height} @ ${info.fps}, ${info.codec}`);
    return { sceneId, file: outPath, duration: info.duration, segments: detection.segments };
  } finally {
    session.cleanupRaw();
  }
}

// ============================================================
// Presentation helpers (slides 1, 2, 3)
// ============================================================

async function waitForPresentationSlide(page, slideNumber) {
  await page.waitForSelector(`.slide.slide-${slideNumber}`, { state: 'visible', timeout: 30000 });
  await page.evaluate(async () => {
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
  });
  await page.waitForTimeout(140);
  const layout = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    scrollHeight: document.documentElement.scrollHeight,
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    animationCount: document.getAnimations().length
  }));
  assert(
    layout.scrollWidth <= layout.innerWidth && layout.scrollHeight <= layout.innerHeight,
    `Slide ${slideNumber} overflows the viewport: ${JSON.stringify(layout)}`
  );
  assert(layout.animationCount >= 5, `Slide ${slideNumber} expected CSS animations, found ${layout.animationCount}`);
}

async function getSlideText(page) {
  return (await page.$eval('.slide', el => el.innerText)).replace(/\s+/g, ' ').trim();
}

async function assertSlide1(page) {
  const text = await getSlideText(page);
  for (const fact of [
    '8.8 MB MobileNetV2 ONNX',
    '~22 ms warm',
    '0 Image Bytes Uploaded',
    '$0 Backend / $0 Cloud GPU',
    'fieldsense-mesh-hub.pages.dev',
    'fieldsense-mesh-agronomy.pages.dev',
    'fieldsense-mesh-coop.pages.dev',
    'fieldsense-mesh-outbreak.pages.dev'
  ]) {
    assert(text.includes(fact), `Slide 1 is missing expected text: ${fact}`);
  }
  const cardCount = await page.$$eval('.origin-card', els => els.length);
  assert(cardCount === 4, `Slide 1 expected 4 origin cards, found ${cardCount}`);
}

async function assertSlide2(page) {
  const text = await getSlideText(page);
  for (const fact of [
    '15',
    'packages/oaw-local-ml-action',
    'createLocalMlAction',
    'website_*',
    'Vision',
    'Audio',
    'Tabular'
  ]) {
    assert(text.includes(fact), `Slide 2 is missing expected text: ${fact}`);
  }
  const lineCount = await page.$$eval('.code-line', els => els.length);
  assert(lineCount === 15, `Slide 2 expected 15 code lines, found ${lineCount}`);
}

async function assertSlide3(page) {
  const text = await getSlideText(page);
  for (const fact of [
    '4/4 HTTPS Origins',
    '22/22',
    'OAW Conformance PASS',
    '3/3 Verified',
    'Untouched Official Runtime',
    '0 B Image Bytes Uploaded',
    'https://fieldsense-mesh-hub.pages.dev'
  ]) {
    assert(text.includes(fact), `Slide 3 is missing expected text: ${fact}`);
  }
}

/**
 * While the marker covers the page: pause every CSS animation and reset it
 * to frame zero. Then hide the marker and play them all for deterministic
 * reveals from the first visible frame.
 */
async function resetPresentationAnimations(page) {
  const count = await page.evaluate(() => {
    const anims = document.getAnimations();
    for (const anim of anims) {
      try {
        anim.pause();
        anim.currentTime = 0;
      } catch {
        // Ignore animations that cannot be scrubbed.
      }
    }
    window.__captureAnims = anims;
    return anims.length;
  });
  await sleep(80);
  return count;
}

async function revealPresentationSlide(page) {
  const played = await page.evaluate(() => {
    const marker = document.getElementById('__capture_marker');
    if (marker) marker.style.setProperty('display', 'none', 'important');
    const anims = window.__captureAnims || document.getAnimations();
    let count = 0;
    for (const anim of anims) {
      try {
        anim.play();
        count++;
      } catch {
        // Ignore animations that cannot be played.
      }
    }
    return count;
  });
  await sleep(60);
  return played;
}

// ============================================================
// Hub helpers
// ============================================================

async function waitForHubReady(page) {
  await page.waitForSelector('.sample-card[data-sample="apple_cedar_rust"]', { state: 'visible', timeout: 90000 });
  await page.waitForSelector('#runDemoBtn', { state: 'attached', timeout: 15000 });
}

async function clickSample(page, sampleId, attempts = 3) {
  let lastError = null;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      await page.click(`.sample-card[data-sample="${sampleId}"]`);
      await page.waitForFunction(id => {
        const canvas = document.getElementById('previewCanvas');
        return canvas && canvas.dataset.loadedSample === id;
      }, sampleId, { timeout: 60000 });
      return;
    } catch (err) {
      lastError = err;
      if (attempt >= attempts) break;
      console.warn(`  … sample ${sampleId} image load timed out; retrying click ${attempt + 1}/${attempts}`);
      await sleep(1200 * attempt);
    }
  }
  throw lastError;
}

async function waitForDiagnosisDone(page, sampleId) {
  await page.waitForFunction(id => {
    const result = document.getElementById('diagnosisResult');
    const metaRow = document.getElementById('metaRow');
    return result &&
      result.dataset.state === 'done' &&
      result.dataset.sampleId === id &&
      result.querySelector('.condition') !== null &&
      metaRow && metaRow.style.display !== 'none';
  }, sampleId, { timeout: 180000 });
}

async function runDiagnosisInPage(page, sampleId) {
  await page.waitForFunction(() => {
    const btn = document.getElementById('runDiagnosisBtn');
    return btn && !btn.disabled;
  }, null, { timeout: 15000 });
  // Mark the previous result stale so waitForDiagnosisDone never resolves
  // against an earlier run for the same sample (warm reruns finish quickly).
  await page.evaluate(() => {
    const result = document.getElementById('diagnosisResult');
    if (result) {
      result.dataset.state = 'capture-pending';
      delete result.dataset.sampleId;
    }
    const chip = document.getElementById('inferenceChip');
    if (chip) chip.textContent = '';
  });
  await page.click('#runDiagnosisBtn');
  await waitForDiagnosisDone(page, sampleId);
}

async function waitForDemoResults(page, expected) {
  await page.waitForFunction(exp => {
    const hub = document.getElementById('hubResult')?.textContent.trim();
    const agronomy = document.getElementById('agronomyResult')?.textContent.trim();
    const coop = document.getElementById('coopResult')?.textContent.trim();
    const outbreak = document.getElementById('outbreakResult')?.textContent.trim();
    const consent = document.getElementById('consentCard');
    return hub === exp.hub &&
      agronomy === exp.agronomy &&
      coop === exp.coop &&
      outbreak === exp.outbreak &&
      consent && consent.style.display === 'block';
  }, expected, { timeout: 180000 });
  await page.waitForSelector('#consentCard', { state: 'visible', timeout: 10000 });
}

async function getElementTop(page, selector) {
  return page.$eval(selector, el => el.getBoundingClientRect().top + window.scrollY);
}

async function jumpTo(page, targetY) {
  await page.evaluate(top => {
    window.scrollTo({ top: Math.max(0, Math.round(top)), behavior: 'instant' });
  }, targetY);
  await sleep(140);
}

async function jumpToElementTop(page, selector, offset = 90) {
  const top = await getElementTop(page, selector);
  await jumpTo(page, top - offset);
}

/**
 * Deterministic eased camera scroll inside the page (used only for visible
 * camera moves, never while the marker is covering the page).
 */
async function smoothScrollTo(page, targetY, durationMs = 900) {
  await page.evaluate(async ({ targetY, durationMs }) => {
    const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    const destination = Math.min(maxScroll, Math.max(0, Math.round(targetY)));
    const startY = window.scrollY;
    const delta = destination - startY;
    if (Math.abs(delta) < 2 || durationMs <= 0) {
      window.scrollTo({ top: destination, behavior: 'instant' });
      return;
    }
    const ease = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
    await new Promise(resolve => {
      const started = performance.now();
      const step = now => {
        const progress = Math.min(1, (now - started) / durationMs);
        window.scrollTo({ top: startY + delta * ease(progress), behavior: 'instant' });
        if (progress < 1) requestAnimationFrame(step);
        else resolve();
      };
      requestAnimationFrame(step);
    });
  }, { targetY, durationMs });
  await sleep(160);
}

async function readLedger(page) {
  return page.$$eval('#originLedger .ledger-entry', els => els.map(el => {
    const blockedEl = el.querySelector('.ledger-status.blocked');
    return {
      origin: el.querySelector('.origin')?.textContent.trim() || '',
      action: el.querySelector('.action')?.textContent.trim() || '',
      bytes: el.querySelector('.bytes')?.textContent.trim() || '',
      blocked: Boolean(blockedEl) || el.classList.contains('blocked'),
      blockedText: blockedEl?.textContent.trim() || '',
      blockedColor: blockedEl ? getComputedStyle(blockedEl).color : ''
    };
  }));
}

function assertReadLedgerHosts(ledger, peers, label) {
  const expected = [
    ['diagnose_leaf', 'local', 0],
    ['calculate_dosage', peerHost(peers.agronomy), 1],
    ['check_stock', peerHost(peers.coop), 2],
    ['check_advisories', peerHost(peers.outbreak), 3]
  ];
  for (const [action, host] of expected) {
    const entry = ledger.find(item => item.action === action);
    assert(entry, `${label}: missing ledger row for ${action}`);
    assert(entry.origin === host, `${label}: expected ${action} origin ${host}, got ${entry.origin}`);
    assert(!entry.blocked, `${label}: ${action} ledger row should not be blocked`);
    assert(/^\d+ B$/.test(entry.bytes), `${label}: unexpected byte label for ${action}: ${entry.bytes}`);
  }
  const peerRows = ledger.filter(item => item.action !== 'diagnose_leaf');
  assert(peerRows.every(row => !['localhost', '127.0.0.1'].includes(row.origin)),
    `${label}: ledger peer rows must show full host names, got: ${peerRows.map(r => r.origin).join(', ')}`);
}

async function waitForPopupCount(popups, count, timeout = 20000) {
  const deadline = Date.now() + timeout;
  while (popups.length < count) {
    if (Date.now() > deadline) {
      throw new Error(`Expected ${count} popup(s) within ${timeout}ms, captured ${popups.length}`);
    }
    await sleep(100);
  }
}

async function waitForPopupClose(popup, timeout = 20000) {
  const deadline = Date.now() + timeout;
  while (!popup.isClosed()) {
    if (Date.now() > deadline) throw new Error(`Popup did not close within ${timeout}ms`);
    await sleep(50);
  }
}

async function openDetails(page, selector) {
  await page.waitForSelector(selector, { state: 'attached', timeout: 15000 });
  const alreadyOpen = await page.$eval(selector, el => el.open);
  if (!alreadyOpen) await page.click(`${selector} > summary`);
  await page.waitForFunction(sel => document.querySelector(sel)?.open === true, selector, { timeout: 5000 });
}

// ============================================================
// Scene 1: Architecture intro slide (~12s)
// ============================================================

async function recordScene01(browser) {
  console.log('\n🎬 Scene 01: Architecture intro slide');
  const session = await startRecordedSession(browser, { label: 'scene01' });
  const { page, errors } = session;
  let stageError = null;
  try {
    await page.goto(`${PRESENTATION_ORIGIN}/?slide=1`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await waitForPresentationSlide(page, 1);
    await assertSlide1(page);
    const animCount = await resetPresentationAnimations(page);
    const played = await revealPresentationSlide(page);
    console.log(`  • Slide 1 reveal started (${played}/${animCount} CSS animations)`);
    await sleep(12000);
    await markerShow(page);
    assertNoBrowserErrors(errors, 'scene01');
  } catch (err) {
    stageError = err;
  }
  return finishScene(session, 'scene01', 'scene01', stageError);
}

/**
 * Save the cover screenshot from a separate unrecorded page so it never
 * extends the recorded scene. Pausing the CSS animations near the end of
 * their reveal timeline gives a clean, fully revealed architecture diagram.
 */
async function captureCoverScreenshot(browser) {
  const context = await browser.newContext({
    viewport: { width: 1920, height: 1080 },
    locale: 'en-US'
  });
  const errors = [];
  try {
    const page = await context.newPage();
    page.on('console', msg => {
      if (msg.type() === 'error') errors.push(`console error: ${msg.text()}`);
    });
    page.on('pageerror', err => errors.push(`page error: ${err.message}`));
    page.on('response', response => {
      if (response.status() >= 400) errors.push(`HTTP ${response.status()}: ${response.url()}`);
    });
    await page.goto(`${PRESENTATION_ORIGIN}/?slide=1`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await waitForPresentationSlide(page, 1);
    await assertSlide1(page);
    await page.evaluate(() => {
      for (const anim of document.getAnimations()) {
        try {
          anim.pause();
          anim.currentTime = 6000;
        } catch {
          // Ignore animations that cannot be scrubbed.
        }
      }
    });
    await sleep(250);
    await page.screenshot({ path: join(SCREENSHOTS_DIR, '00-cover-architecture.png'), animations: 'allow' });
    assertNoBrowserErrors(errors, 'cover screenshot');
    console.log('  ✓ Saved demo/screenshots/00-cover-architecture.png');
  } finally {
    await context.close().catch(() => {});
  }
}

// ============================================================
// Scene 2: Local ONNX diagnosis + 4-origin mesh (~26s)
// ============================================================

async function recordScene02(browser, hubUrl, peers) {
  console.log('\n🎬 Scene 02: Local ONNX diagnosis + 4-origin mesh');
  const session = await startRecordedSession(browser, { label: 'scene02' });
  const { page, errors } = session;
  let stageError = null;
  try {
    await gotoWithRetry(page, hubUrl, { waitUntil: 'domcontentloaded', timeout: 60000 }, 'scene02 hub');
    await waitForHubReady(page);

    // Pre-warm the ONNX session in this document while the marker covers the page.
    console.log('  … prewarming ONNX sample + session under marker');
    await clickSample(page, 'apple_cedar_rust');
    await runDiagnosisInPage(page, 'apple_cedar_rust');
    const warmChip = await page.$eval('#inferenceChip', el => el.textContent.trim());
    console.log(`  • UI ONNX prewarmed (${warmChip})`);

    // Re-select the sample so the visible run shows the real click + warm run.
    await clickSample(page, 'apple_cedar_rust');
    await jumpTo(page, 0);
    await markerHide(page);
    await sleep(1050);

    await clickSample(page, 'apple_cedar_rust');
    await sleep(600);
    await runDiagnosisInPage(page, 'apple_cedar_rust');

    const diag = await page.evaluate(() => ({
      crop: document.querySelector('#diagnosisResult .crop')?.textContent.trim() || '',
      condition: document.querySelector('#diagnosisResult .condition')?.textContent.trim() || '',
      confidence: document.querySelector('.confidence-bar .label span:last-child')?.textContent.trim() || '',
      inference: document.getElementById('inferenceChip')?.textContent.trim() || '',
      imageBytes: document.getElementById('imageBytesCounter')?.textContent.trim() || '',
      pii: document.getElementById('piiCounter')?.textContent.trim() || '',
      model: document.querySelector('.chip.model')?.textContent.trim() || ''
    }));
    const confValue = Number.parseFloat(diag.confidence.replace('%', ''));
    const inferenceMs = Number.parseInt(diag.inference.match(/(\d+)/)?.[1] || '0', 10);
    console.log(`  ✓ Visible diagnosis: ${diag.crop} / ${diag.condition} ${diag.confidence} / ${diag.inference} / ${diag.imageBytes} uploaded`);
    assert(diag.crop === 'Apple', `Expected crop Apple, got: ${diag.crop}`);
    assert(diag.condition === 'Cedar Apple Rust', `Expected Cedar Apple Rust, got: ${diag.condition}`);
    assert(Number.isFinite(confValue) && confValue >= 99.5, `Expected ~100% confidence, got: ${diag.confidence}`);
    assert(/Inference:\s*\d+\s*ms/i.test(diag.inference), `Expected inference time chip, got: ${diag.inference}`);
    assert(inferenceMs > 0 && inferenceMs < 2000, `Expected warm inference under 2s, got: ${inferenceMs} ms`);
    assert(/ONNX/i.test(diag.model), `Expected local ONNX model chip, got: ${diag.model}`);
    assert(diag.imageBytes === '0 B', `Expected 0 B uploaded, got: ${diag.imageBytes}`);
    assert(diag.pii === '0', `Expected 0 PII fields, got: ${diag.pii}`);

    // Frame result grid + privacy monitor (0 B Image Bytes Uploaded).
    const resultTop = await getElementTop(page, '#resultGrid');
    await smoothScrollTo(page, resultTop - 92, 900);
    await sleep(5600);

    // Move up slightly so the demo button is clear of the sticky header, then click.
    await smoothScrollTo(page, 900, 450);
    await sleep(420);
    await page.click('#runDemoBtn');
    await sleep(1750); // show live loading state
    await markerShow(page);

    await waitForDemoResults(page, {
      hub: 'Cedar Apple Rust',
      agronomy: '7.5L organic',
      coop: '3 packs • ₹1440.00',
      outbreak: 'No alerts'
    });

    const facts = await page.evaluate(() => ({
      hubResult: document.getElementById('hubResult')?.textContent.trim() || '',
      hubDetail: document.getElementById('hubDetail')?.textContent.trim() || '',
      agronomyResult: document.getElementById('agronomyResult')?.textContent.trim() || '',
      agronomyDetail: document.getElementById('agronomyDetail')?.textContent.trim() || '',
      coopResult: document.getElementById('coopResult')?.textContent.trim() || '',
      coopDetail: document.getElementById('coopDetail')?.textContent.trim() || '',
      outbreakResult: document.getElementById('outbreakResult')?.textContent.trim() || '',
      outbreakDetail: document.getElementById('outbreakDetail')?.textContent.trim() || '',
      imageBytes: document.getElementById('imageBytesCounter')?.textContent.trim() || ''
    }));
    assert(facts.agronomyResult === '7.5L organic', `Expected 7.5L organic, got: ${facts.agronomyResult}`);
    assert(facts.agronomyDetail.includes('3 L/ha') && facts.agronomyDetail.includes('7d PHI'),
      `Expected 3 L/ha and 7d PHI, got: ${facts.agronomyDetail}`);
    assert(facts.coopResult === '3 packs • ₹1440.00', `Expected 3 packs • ₹1440.00, got: ${facts.coopResult}`);
    assert(facts.coopDetail.includes('40 in stock') && facts.coopDetail.includes('₹480.00/pack'),
      `Expected stock + unit price, got: ${facts.coopDetail}`);
    assert(facts.outbreakResult === 'No alerts', `Expected No alerts, got: ${facts.outbreakResult}`);
    assert(facts.outbreakDetail === 'Grid AA-12', `Expected Grid AA-12, got: ${facts.outbreakDetail}`);
    assert(facts.imageBytes === '0 B', `Expected 0 B after demo, got: ${facts.imageBytes}`);

    const ledger = await readLedger(page);
    assertReadLedgerHosts(ledger, peers, 'scene02');
    console.log(`  ✓ Demo results + ledger: ${facts.agronomyResult} | ${facts.coopResult} | ${facts.outbreakDetail} | ${ledger.map(r => `${r.origin} ${r.action}`).join(' / ')}`);

    // Frame the four peer cards + consent + ledger top, then slide down to the full ledger.
    await jumpToElementTop(page, '#peerSummary', 85);
    await sleep(150);
    await markerHide(page);
    await sleep(4400);

    const consentTop = await getElementTop(page, '#consentCard');
    await smoothScrollTo(page, consentTop - 85, 750);
    await sleep(4700);
    await markerShow(page);

    assertNoBrowserErrors(errors, 'scene02');
  } catch (err) {
    stageError = err;
  }
  return finishScene(session, 'scene02', 'scene02', stageError);
}

// ============================================================
// Scene 3: PII rejection + consent + real write popups (~18s)
// ============================================================

async function recordScene03(browser, hubUrl, peers) {
  console.log('\n🎬 Scene 03: PII rejection + consent + write popups');
  const session = await startRecordedSession(browser, { label: 'scene03' });
  const { page, errors } = session;
  const popups = [];
  let popupHandler = null;
  let stageError = null;
  try {
    await gotoWithRetry(page, hubUrl, { waitUntil: 'domcontentloaded', timeout: 60000 }, 'scene03 hub');
    await waitForHubReady(page);

    // Reach the consent-card state under the marker (cold ONNX + real demo).
    console.log('  … preparing 4-origin demo state under marker');
    await clickSample(page, 'apple_cedar_rust');
    await page.click('#runDemoBtn');
    await waitForDemoResults(page, {
      hub: 'Cedar Apple Rust',
      agronomy: '7.5L organic',
      coop: '3 packs • ₹1440.00',
      outbreak: 'No alerts'
    });

    const consentTop0 = await getElementTop(page, '#consentCard');
    await jumpTo(page, consentTop0 - 85);
    await markerHide(page);
    await sleep(2200);

    // Test PII Rejection: real outbreak popup bridge, rejected by schema.
    const piiPopupPromise = page.waitForEvent('popup', { timeout: 20000 });
    await page.click('#testPiiBtn');
    const piiPopup = await piiPopupPromise;
    await piiPopup.waitForLoadState('domcontentloaded').catch(() => {});
    const piiPopupUrl = piiPopup.url();
    assert(new URL(piiPopupUrl).origin === peers.outbreak,
      `Expected PII popup origin ${peers.outbreak}, got ${piiPopupUrl}`);
    await waitForPopupClose(piiPopup, 20000);
    await page.waitForFunction(() => {
      const el = document.getElementById('piiTestStatus');
      return el && !el.hidden && el.textContent.includes('PII Rejection Test PASSED');
    }, null, { timeout: 15000 });

    const pii = await page.evaluate(() => {
      const status = document.getElementById('piiTestStatus');
      return {
        text: status.textContent,
        className: status.className,
        visible: Boolean(status.offsetWidth || status.offsetHeight || status.getClientRects().length)
      };
    });
    assert(pii.visible, 'PII status banner is not visible');
    assert(pii.className.includes('pass') && !pii.className.includes('fail'),
      `Expected green pass banner styling, got class: ${pii.className}`);
    assert(pii.text.includes('PII Rejection Test PASSED'), 'Missing PII Rejection Test PASSED');
    assert(pii.text.includes('phone') && pii.text.includes('gps_coordinates'),
      `Missing tainted field names in PII banner: ${pii.text}`);
    assert(pii.text.includes('Unexpected arguments.phone.'),
      `Missing exact outbreak-peer rejection response: ${pii.text}`);

    const ledgerAfterPii = await readLedger(page);
    const blockedRow = ledgerAfterPii
      .filter(row => row.action === 'submit_anonymous_signal')
      .pop();
    assert(blockedRow, 'Expected rejected PII attempt in origin ledger');
    assert(blockedRow.blocked, 'Expected PII ledger row to be marked blocked');
    assert(blockedRow.blockedText === 'BLOCKED (PII Rejected)',
      `Expected BLOCKED (PII Rejected), got: ${blockedRow.blockedText}`);
    assert(blockedRow.origin === peerHost(peers.outbreak),
      `Expected outbreak host ${peerHost(peers.outbreak)} on blocked row, got: ${blockedRow.origin}`);
    const rgb = blockedRow.blockedColor.match(/\d+/g)?.map(Number) || [];
    assert(rgb.length >= 3 && rgb[0] > rgb[1] && rgb[0] > rgb[2],
      `Expected red blocked status color, got: ${blockedRow.blockedColor}`);
    console.log(`  ✓ PII banner + blocked row verified (${blockedRow.origin} ${blockedRow.blockedText})`);

    // Frame green pass banner + red blocked ledger row together.
    const consentTopAfterPii = await getElementTop(page, '#consentCard');
    await smoothScrollTo(page, consentTopAfterPii + 40, 550);
    await sleep(3600);

    // Confirm consent: both write popups open sequentially, handled as in E2E.
    popupHandler = popup => { popups.push(popup); };
    page.on('popup', popupHandler);
    await page.click('#confirmConsentBtn');
    await sleep(1300); // show the click before cutting the popup/network waits
    await markerShow(page);

    // First popup: co-op reserve_pickup
    await waitForPopupCount(popups, 1, 20000);
    const coopPopup = popups[0];
    await coopPopup.waitForLoadState('domcontentloaded').catch(() => {});
    const coopPopupUrl = coopPopup.url();
    assert(new URL(coopPopupUrl).origin === peers.coop,
      `Expected co-op popup origin ${peers.coop}, got ${coopPopupUrl}`);
    const coopHasOpener = await coopPopup.evaluate(() => window.opener !== null);
    assert(coopHasOpener, 'Expected window.opener for co-op popup');
    const coopConfirm = await coopPopup.waitForSelector('dialog button:has-text("Confirm")', {
      timeout: 45000,
      state: 'visible'
    });
    await coopConfirm.click();
    await waitForPopupClose(coopPopup, 20000);
    console.log('  ✓ Co-op reserve_pickup confirmed in owning-origin popup');

    // Second popup: outbreak submit_anonymous_signal
    await waitForPopupCount(popups, 2, 30000);
    const outbreakPopup = popups[1];
    await outbreakPopup.waitForLoadState('domcontentloaded').catch(() => {});
    const outbreakPopupUrl = outbreakPopup.url();
    assert(new URL(outbreakPopupUrl).origin === peers.outbreak,
      `Expected outbreak popup origin ${peers.outbreak}, got ${outbreakPopupUrl}`);
    const outbreakHasOpener = await outbreakPopup.evaluate(() => window.opener !== null);
    assert(outbreakHasOpener, 'Expected window.opener for outbreak popup');
    const outbreakConfirm = await outbreakPopup.waitForSelector('dialog button:has-text("Confirm")', {
      timeout: 45000,
      state: 'visible'
    });
    await outbreakConfirm.click();
    await waitForPopupClose(outbreakPopup, 20000);
    console.log('  ✓ Outbreak submit_anonymous_signal confirmed in owning-origin popup');

    page.off('popup', popupHandler);
    popupHandler = null;

    await page.waitForFunction(() => {
      const card = document.getElementById('consentCard');
      return card && (card.style.display === 'none' || getComputedStyle(card).display === 'none');
    }, null, { timeout: 30000 });

    const after = await page.evaluate(() => ({
      coopResult: document.getElementById('coopResult')?.textContent.trim() || '',
      coopDetail: document.getElementById('coopDetail')?.textContent.trim() || '',
      outbreakResult: document.getElementById('outbreakResult')?.textContent.trim() || '',
      outbreakDetail: document.getElementById('outbreakDetail')?.textContent.trim() || '',
      imageBytes: document.getElementById('imageBytesCounter')?.textContent.trim() || ''
    }));
    assert(after.coopResult.startsWith('Hold:'), `Expected hold code in coopResult, got: ${after.coopResult}`);
    assert(after.coopDetail.includes('Valid until'), `Expected hold validity, got: ${after.coopDetail}`);
    assert(after.outbreakResult === 'Signal recorded', `Expected Signal recorded, got: ${after.outbreakResult}`);
    assert(/^ID: SIG-[A-Z]{2}-\d{2}-/.test(after.outbreakDetail),
      `Expected signal ID, got: ${after.outbreakDetail}`);
    assert(after.imageBytes === '0 B', `Expected 0 B uploaded after consent, got: ${after.imageBytes}`);

    const ledgerAfterConsent = await readLedger(page);
    const reserveEntry = ledgerAfterConsent.findLast(row => row.action === 'reserve_pickup');
    const signalEntry = ledgerAfterConsent.findLast(row => row.action === 'submit_anonymous_signal');
    assert(reserveEntry, 'Expected reserve_pickup write hop in ledger');
    assert(!reserveEntry.blocked, 'reserve_pickup write hop should not be blocked');
    assert(reserveEntry.origin === peerHost(peers.coop),
      `Expected reserve_pickup origin ${peerHost(peers.coop)}, got ${reserveEntry.origin}`);
    assert(/^\d+ B$/.test(reserveEntry.bytes), `Unexpected reserve_pickup bytes: ${reserveEntry.bytes}`);
    assert(signalEntry, 'Expected accepted submit_anonymous_signal write hop in ledger');
    assert(!signalEntry.blocked, 'Accepted submit_anonymous_signal write hop should not be blocked');
    assert(signalEntry.origin === peerHost(peers.outbreak),
      `Expected submit_anonymous_signal origin ${peerHost(peers.outbreak)}, got ${signalEntry.origin}`);
    assert(ledgerAfterConsent.some(row => row.blocked && row.action === 'submit_anonymous_signal'),
      'Expected earlier blocked PII row to remain in ledger');
    console.log(`  ✓ ${after.coopResult} (${after.coopDetail}) | ${after.outbreakDetail}`);
    console.log(`  ✓ Write hops: ${reserveEntry.origin} reserve_pickup ${reserveEntry.bytes} / ${signalEntry.origin} submit_anonymous_signal ${signalEntry.bytes}`);

    // Frame updated peer cards (hold + signal) and the full 7-row ledger.
    await jumpToElementTop(page, '#peerSummary', 85);
    await sleep(150);
    await markerHide(page);
    await sleep(5200);
    await markerShow(page);

    assertNoBrowserErrors(errors, 'scene03');
  } catch (err) {
    stageError = err;
  } finally {
    if (popupHandler) {
      try { page.off('popup', popupHandler); } catch { /* page already closed */ }
    }
  }
  return finishScene(session, 'scene03', 'scene03', stageError);
}

// ============================================================
// Scene 4: Viral guidance + live AI turn (~28s)
// ============================================================

async function setupLiveByokProfile(browser, hubUrl, apiKey) {
  const manifest = { hits: 0 };
  const errors = [];
  const context = await browser.newContext({
    viewport: { width: 1920, height: 1080 },
    locale: 'en-US'
  });
  const monitored = new WeakSet();
  const monitorPage = page => {
    if (monitored.has(page)) return;
    monitored.add(page);
    page.on('console', msg => {
      if (msg.type() === 'error') errors.push(`console error: ${msg.text()}`);
    });
    page.on('pageerror', err => errors.push(`page error: ${err.message}`));
    page.on('response', response => {
      if (response.status() >= 400) errors.push(`HTTP ${response.status()}: ${response.url()}`);
    });
  };
  context.on('page', monitorPage);
  await context.route(GEMINI_MANIFEST_URL, route => {
    manifest.hits++;
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  });

  try {
    const page = await context.newPage();
    monitorPage(page);
    await gotoWithRetry(page, hubUrl, { waitUntil: 'domcontentloaded', timeout: 75000 }, 'BYOK setup hub', 5);
    await page.waitForSelector('details.assistant-settings', { state: 'attached', timeout: 45000 });
    // The runtime bundle renders the settings fields after boot; on a slow
    // network that can take a while after DOMContentLoaded.
    await page.waitForSelector('#ns-key', { state: 'attached', timeout: 90000 });

    await openDetails(page, 'details.assistant-settings');
    await page.waitForSelector('#ns-key', { state: 'visible', timeout: 10000 });
    await page.fill('#ns-key', apiKey);
    const keyAccepted = await page.$eval('#ns-key', (el, key) => el.value === key, apiKey);
    assert(keyAccepted, 'API key field did not accept the environment key');

    await openDetails(page, 'details.ns-settings-advanced');
    await page.waitForSelector('#ns-router', { state: 'visible', timeout: 5000 });
    await page.waitForSelector('#ns-model', { state: 'visible', timeout: 5000 });
    await page.fill('#ns-router', GEMINI_PROVIDER_URL);
    await page.fill('#ns-model', GEMINI_MODEL);
    assert(await page.$eval('#ns-router', el => el.value.trim()) === GEMINI_PROVIDER_URL, 'Provider URL was not accepted');
    assert(await page.$eval('#ns-model', el => el.value.trim()) === GEMINI_MODEL, 'Model was not accepted');

    await page.evaluate(() => { window.__capturePreApplyMarker = true; });
    const preApplyHint = await page.$eval('#ns-profile-hint', el => ({
      text: el.textContent.trim(),
      warn: el.classList.contains('warn')
    })).catch(() => ({ text: '', warn: false }));

    await page.click('#ns-apply');

    const applyDeadline = Date.now() + 150000;
    let reloaded = false;
    let applyFailure = '';
    while (Date.now() < applyDeadline) {
      try {
        const state = await page.evaluate(() => {
          const hint = document.querySelector('#ns-profile-hint');
          return {
            marker: window.__capturePreApplyMarker === true,
            ready: Boolean(window.__nsweb && document.querySelector('#ns-input')),
            hintText: hint?.textContent.trim() || '',
            hintWarn: hint?.classList.contains('warn') || false
          };
        });
        if (!state.marker && state.ready) { reloaded = true; break; }
        if (state.marker && state.hintWarn && state.hintText && state.hintText !== preApplyHint.text) {
          applyFailure = state.hintText;
          break;
        }
      } catch {
        // Navigation in progress; retry in the new document.
      }
      await sleep(200);
    }
    if (!reloaded) {
      throw new Error(`Save and start did not reload the page${applyFailure ? ` (warn: ${applyFailure.slice(0, 180)})` : ''}`);
    }

    const probeDeadline = Date.now() + 15000;
    while (manifest.hits === 0 && Date.now() < probeDeadline) await sleep(50);
    assert(manifest.hits > 0, 'Expected scoped provider manifest probe to be intercepted during BYOK setup');

    const storageState = await context.storageState();
    assertNoBrowserErrors(errors, 'live BYOK setup');
    return { storageState, manifestHits: manifest.hits };
  } catch (err) {
    if (errors.length) {
      const scrub = e => (apiKey ? String(e).split(apiKey).join('[redacted]') : String(e));
      console.warn(`  … setup browser errors: ${errors.slice(0, 4).map(scrub).join(' || ')}`);
    }
    throw err;
  } finally {
    await context.close().catch(() => {});
  }
}

/**
 * Scroll (under the marker) so a newly appeared live consent card is centered
 * with the user prompt visible above it.
 */
async function scrollPendingConsentIntoView(page) {
  await page.evaluate(() => {
    const card = document.querySelector('[data-capture-pending="1"]');
    if (!card) return;
    const rect = card.getBoundingClientRect();
    const absTop = rect.top + window.scrollY;
    const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    const target = Math.min(maxScroll, Math.max(0, absTop - 380));
    window.scrollTo({ top: target, behavior: 'instant' });
  });
  await sleep(140);
}

async function recordScene04(browser, hubUrl, peers) {
  console.log('\n🎬 Scene 04: Viral guidance + live AI panel');
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  const redact = text => {
    const value = String(text ?? '');
    return apiKey ? value.split(apiKey).join('[redacted]') : value;
  };
  const expectedPeerHosts = PEER_NAMES.map(name => peerHost(peers[name]));

  let liveSetup = null;
  if (apiKey) {
    console.log('  … configuring BYOK profile in an unrecorded setup context (key never shown)');
    try {
      liveSetup = await setupLiveByokProfile(browser, hubUrl, apiKey);
    } catch (err) {
      throw new Error(`Live BYOK setup failed: ${redact(err.message)}`);
    }
    console.log(`  ✓ BYOK profile saved to storage state (manifest probe intercepted ${liveSetup.manifestHits}x)`);
  } else {
    console.warn('  ⚠ GEMINI_API_KEY is not set; the live AI segment will be skipped in scene 04');
  }

  const devUrl = new URL(hubUrl);
  devUrl.searchParams.set('dev', '1');
  const liveManifest = { hits: 0 };

  const session = await startRecordedSession(browser, {
    label: 'scene04',
    storageState: liveSetup ? liveSetup.storageState : undefined,
    configureContext: liveSetup
      ? async context => {
          await context.route(GEMINI_MANIFEST_URL, route => {
            liveManifest.hits++;
            return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
          });
        }
      : null
  });
  const { page, errors } = session;
  let stageError = null;
  try {
    await gotoWithRetry(page, devUrl.toString(), { waitUntil: 'domcontentloaded', timeout: 60000 }, 'scene04 hub');
    await waitForHubReady(page);

    // ---- Part A: Tomato Mosaic Virus guidance (non-sprayable path) under marker ----
    console.log('  … running Tomato Mosaic Virus demo under marker');
    await clickSample(page, 'tomato_mosaic_virus');
    await page.click('#runDemoBtn');
    await waitForDemoResults(page, {
      hub: 'Tomato Mosaic Virus',
      agronomy: '0L organic',
      coop: 'No spray required',
      outbreak: 'No alerts'
    });

    const mosaic = await page.evaluate(() => ({
      hubResult: document.getElementById('hubResult')?.textContent.trim() || '',
      hubDetail: document.getElementById('hubDetail')?.textContent.trim() || '',
      agronomyDetail: document.getElementById('agronomyDetail')?.textContent.trim() || '',
      coopDetail: document.getElementById('coopDetail')?.textContent.trim() || '',
      outbreakDetail: document.getElementById('outbreakDetail')?.textContent.trim() || '',
      consentText: document.getElementById('consentPayload')?.textContent || '',
      imageBytes: document.getElementById('imageBytesCounter')?.textContent.trim() || ''
    }));
    assert(mosaic.hubDetail.includes('confidence'), `Expected mosaic confidence detail, got: ${mosaic.hubDetail}`);
    assert(mosaic.agronomyDetail.includes('Remove infected plants'),
      `Expected viral guidance from agronomy peer, got: ${mosaic.agronomyDetail}`);
    assert(mosaic.coopDetail.includes('No chemical treatment'),
      `Expected no-spray co-op advisory, got: ${mosaic.coopDetail}`);
    assert(mosaic.outbreakDetail === 'Grid AA-12', `Expected Grid AA-12, got: ${mosaic.outbreakDetail}`);
    assert(mosaic.imageBytes === '0 B', `Expected 0 B uploaded, got: ${mosaic.imageBytes}`);

    const mosaicConsent = JSON.parse(mosaic.consentText);
    assert(!('reserve_pickup' in mosaicConsent), 'Mosaic virus consent must not request a co-op hold');
    assert(mosaicConsent.submit_anonymous_signal?.condition === 'mosaic_virus',
      `Expected mosaic_virus anonymous signal, got: ${JSON.stringify(mosaicConsent)}`);
    assert(Object.keys(mosaicConsent).join(',') === 'submit_anonymous_signal',
      `Expected only anonymous signal consent, got keys: ${Object.keys(mosaicConsent).join(',')}`);

    const mosaicLedger = await readLedger(page);
    assertReadLedgerHosts(mosaicLedger, peers, 'scene04-mosaic');
    console.log(`  ✓ Mosaic guidance: ${mosaic.hubResult} | 0L organic | No spray required | no co-op hold`);

    // Frame peer cards + anonymous-only consent + 4-row ledger.
    await jumpToElementTop(page, '#peerSummary', 85);
    await sleep(150);
    await markerHide(page);
    await sleep(3900);

    // Scroll down to the Live OAW Agent Panel.
    const assistantTop = await getElementTop(page, '#assistant');
    await smoothScrollTo(page, assistantTop - 85, 1250);
    await sleep(1600);

    if (!liveSetup) {
      await markerShow(page);
      assertNoBrowserErrors(errors, 'scene04');
    } else {
      await markerShow(page);

      // ---- Part B: prewarm both ONNX sessions under marker ----
      console.log('  … prewarming live panel + both ONNX sessions under marker');
      await jumpTo(page, 0);
      await clickSample(page, 'apple_cedar_rust');
      await runDiagnosisInPage(page, 'apple_cedar_rust');
      const uiDiag = await page.evaluate(() => ({
        crop: document.querySelector('#diagnosisResult .crop')?.textContent.trim() || '',
        condition: document.querySelector('#diagnosisResult .condition')?.textContent.trim() || ''
      }));
      assert(/cedar/i.test(uiDiag.condition) && /rust/i.test(uiDiag.condition),
        `Expected Cedar Apple Rust after live reload prewarm, got: ${uiDiag.condition}`);

      // site-actions.js has its own ONNX session cache; warm website_diagnose_leaf too.
      const actionDiag = await page.evaluate(async () => {
        const mod = await import('./site-actions.js');
        let action = null;
        mod.registerActions({
          register(def) {
            if (def && def.name === 'diagnose_leaf') action = def;
          }
        });
        if (!action) throw new Error('diagnose_leaf action was not registered by site-actions.js');
        return action.execute({ sample_id: 'apple_cedar_rust' });
      });
      assert(actionDiag && actionDiag.ok !== false && /cedar/i.test(actionDiag.condition || ''),
        `Expected website_diagnose_leaf prewarm to return Cedar Apple Rust, got: ${JSON.stringify(actionDiag).slice(0, 200)}`);
      console.log(`  • UI diagnosis: ${uiDiag.crop} / ${uiDiag.condition}; website_diagnose_leaf: ${actionDiag.condition} (${actionDiag.inference_ms} ms warm)`);

      // Keep settings closed and wait for the saved BYOK profile to be live.
      await page.evaluate(() => {
        document.querySelectorAll('details.assistant-settings, details.ns-settings').forEach(details => {
          details.open = false;
        });
      });
      await page.waitForFunction(() => {
        const input = document.getElementById('ns-input');
        const bar = document.querySelector('.ns-inputbar');
        return input && !input.disabled && bar && bar.dataset.turnActive === 'false';
      }, null, { timeout: 60000 });

      // Frame the whole Agent Panel (graph + chat + input bar) before typing.
      const agentTop = await getElementTop(page, '#agent-app');
      await jumpTo(page, agentTop - 90);
      const baseline = await page.evaluate(() => {
        const msgs = document.getElementById('ns-msgs');
        return {
          userCount: msgs.querySelectorAll('.ns-msg.user').length,
          answerCount: msgs.querySelectorAll('.ns-msg.bot:not(.ns-consent):not(.ns-turn-status):not(.ns-private-note)').length,
          presentationCount: msgs.querySelectorAll('.ns-presentation').length
        };
      });

      await markerHide(page);
      await sleep(950);
      await page.click('#ns-input');
      await page.locator('#ns-input').pressSequentially(LIVE_ASSISTANT_PROMPT, { delay: 4 });
      assert(await page.$eval('#ns-input', el => el.value) === LIVE_ASSISTANT_PROMPT, 'Chat input did not accept the exact live prompt');
      await sleep(380);
      await page.click('#ns-send');
      console.log('  ✓ Visible live prompt typed and sent');
      await sleep(2300);
      await markerShow(page);

      // Poll for partner consent cards and drive the live turn to completion.
      const approved = [];
      let turnDone = null;
      let lastSnapshot = null;
      const deadline = Date.now() + 180000;
      while (Date.now() < deadline) {
        const snapshot = await page.evaluate(() => {
          const msgs = document.getElementById('ns-msgs');
          if (!msgs) return null;
          const visible = el => Boolean(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
          const actionWindows = [...msgs.querySelectorAll('.ns-consent.ns-action-window')].filter(visible);
          const pending = [...msgs.querySelectorAll('.ns-consent:not(.ns-action-window)')].find(el =>
            visible(el) && !el.dataset.captureHandled && !el.dataset.capturePending &&
            (el.querySelector('[data-d="always"]') || el.querySelector('[data-d="allow"]'))
          );
          let pendingInfo = null;
          if (pending) {
            pending.dataset.capturePending = '1';
            const button = pending.querySelector('[data-d="always"]') || pending.querySelector('[data-d="allow"]');
            pendingInfo = {
              sub: pending.querySelector('.ns-consent-sub')?.textContent.trim() || '',
              preferred: button?.dataset.d || '',
              text: pending.innerText.trim()
            };
          }
          const inputBar = msgs.closest('.ns-chat')?.querySelector('.ns-inputbar') || document.querySelector('.ns-inputbar');
          const users = [...msgs.querySelectorAll('.ns-msg.user')];
          const answers = [...msgs.querySelectorAll('.ns-msg.bot:not(.ns-consent):not(.ns-turn-status):not(.ns-private-note)')];
          const presentations = [...msgs.querySelectorAll('.ns-presentation')];
          return {
            actionWindow: actionWindows.length ? actionWindows.map(el => el.innerText.trim()).join('\n') : '',
            hasPendingTag: !!pending,
            pendingInfo,
            turnActive: inputBar?.dataset.turnActive === 'true',
            hasTurnStatus: Boolean(msgs.querySelector('.ns-turn-status')),
            userCount: users.length,
            userTexts: users.map(el => el.innerText.trim()),
            answerCount: answers.length,
            answerTexts: answers.map(el => el.innerText.trim()),
            presentationCount: presentations.length,
            presentationTexts: presentations.map(el => el.innerText.trim())
          };
        });

        if (!snapshot) { await sleep(150); continue; }
        lastSnapshot = snapshot;
        if (snapshot.actionWindow) {
          throw new Error(`Unexpected write-action window during read-only live flow: ${redact(snapshot.actionWindow)}`);
        }
        if (snapshot.pendingInfo) {
          const peerLabel = redact(snapshot.pendingInfo.sub.split('·')[0].trim());
          console.log(`  … live consent #${approved.length + 1} appeared (${peerLabel}); framing + approving`);
          await scrollPendingConsentIntoView(page);
          await markerHide(page);
          await sleep(1200);
          const clicked = await page.evaluate(() => {
            const card = document.querySelector('[data-capture-pending="1"]');
            if (!card) return '';
            const button = card.querySelector('[data-d="always"]') || card.querySelector('[data-d="allow"]');
            if (!button) return '';
            button.setAttribute('data-capture-click', '1');
            return button.dataset.d || '';
          });
          assert(clicked, 'Pending consent card disappeared before approval click');
          await page.click('[data-capture-click="1"]');
          await page.evaluate(() => {
            const card = document.querySelector('[data-capture-pending="1"]');
            if (card) {
              delete card.dataset.capturePending;
              card.dataset.captureHandled = '1';
            }
            const button = document.querySelector('[data-capture-click="1"]');
            if (button) delete button.dataset.captureClick;
          });
          await sleep(650);
          approved.push({ ...snapshot.pendingInfo, clicked, peerLabel });
          console.log(`  ✓ Approved partner consent #${approved.length} (${clicked}): ${peerLabel}`);
          await markerShow(page);
          continue;
        }

        const newUsers = snapshot.userCount - baseline.userCount;
        const newAnswers = snapshot.answerCount - baseline.answerCount;
        if (snapshot.hasPendingTag) {
          // Consent card exists but this iteration did not tag it (defensive).
          await sleep(150);
          continue;
        }
        if (newUsers > 0 && !snapshot.turnActive && !snapshot.hasTurnStatus) {
          turnDone = {
            earlyFailure: false,
            newUserTexts: snapshot.userTexts.slice(baseline.userCount),
            newAnswerTexts: snapshot.answerTexts.slice(baseline.answerCount),
            newPresentationTexts: snapshot.presentationTexts.slice(baseline.presentationCount)
          };
          break;
        }
        if (newUsers === 0 && newAnswers > 0 && !snapshot.turnActive && !snapshot.hasTurnStatus) {
          turnDone = {
            earlyFailure: true,
            newUserTexts: [],
            newAnswerTexts: snapshot.answerTexts.slice(baseline.answerCount),
            newPresentationTexts: snapshot.presentationTexts.slice(baseline.presentationCount)
          };
          break;
        }
        await sleep(150);
      }

      if (!turnDone) {
        const active = lastSnapshot?.turnActive ? ' (turn still active)' : '';
        throw new Error(`Live assistant turn did not complete within 180s${active}`);
      }

      const combinedText = [...turnDone.newAnswerTexts, ...turnDone.newPresentationTexts]
        .join('\n')
        .replace(/\s+/g, ' ')
        .trim();
      if (turnDone.earlyFailure) {
        throw new Error(`Live assistant rejected the turn before sending: ${redact(combinedText || '(no message)')}`);
      }
      assert(turnDone.newUserTexts.length === 1,
        `Expected one new user bubble, got ${turnDone.newUserTexts.length}`);
      assert(turnDone.newUserTexts[0] === LIVE_ASSISTANT_PROMPT,
        `Expected exact live prompt in user bubble, got: ${redact(turnDone.newUserTexts[0])}`);
      assert(combinedText.length > 0, 'Live assistant returned an empty answer');
      assert(!turnDone.newAnswerTexts.some(text => /^\s*⚠/.test(text)),
        `Live assistant returned an error: ${redact(combinedText)}`);
      console.log(`  ✓ Live answer received (${combinedText.length} chars)`);

      // Grounded facts from diagnosis + all three peers (same tolerant checks as E2E).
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
      const missingFacts = factChecks.filter(([, pattern]) => !pattern.test(combinedText)).map(([label]) => label);
      assert(missingFacts.length === 0,
        `Live response missing grounded facts: ${missingFacts.join(', ')}. Answer: ${redact(combinedText).slice(0, 800)}`);
      console.log(`  ✓ Grounded facts verified (${factChecks.length} checks)`);

      // Partner consents: each peer origin was approved; trace has fetch + call for all three.
      assert(approved.length >= 3, `Expected at least 3 approved partner consents, got ${approved.length}`);
      for (const host of expectedPeerHosts) {
        assert(approved.some(item => item.sub.includes(host)),
          `Expected a consent approval naming ${host}; approved: ${approved.map(a => redact(a.sub)).join(' | ')}`);
      }

      const trace = await page.evaluate(() => {
        const bus = window.__nsweb?.trace;
        const events = bus?.events || (typeof bus?.export === 'function' ? bus.export().events : []) || [];
        const ends = events.filter(ev => ev.phase === 'end');
        const manifestPeers = window.__nsweb?.engine?.top?.manifest?.allowed_peers || [];
        return {
          manifestPeers,
          remoteCalls: ends.filter(ev => ev.kind === 'remote_call').map(ev => ({
            peerOrigin: ev.peerOrigin || '',
            status: ev.status || ''
          })),
          remoteFetches: ends.filter(ev => ev.kind === 'remote_fetch').map(ev => ({
            peerOrigin: ev.peerOrigin || '',
            status: ev.status || ''
          })),
          modelStarts: events.filter(ev => ev.kind === 'model_call' && ev.phase === 'start').map(ev => ({
            model: ev.model || '',
            mock: ev.mock === true,
            routerHost: ev.routerHost || ''
          })),
          modelEnds: events.filter(ev => ev.kind === 'model_call' && ev.phase === 'end').map(ev => ({
            model: ev.model || '',
            mock: ev.mock === true,
            respModel: ev.respModel || '',
            verifiedReal: ev.verifiedReal === true,
            status: ev.status || '',
            routerHost: ev.routerHost || ''
          })),
          graphText: document.getElementById('ns-graph')?.innerText || ''
        };
      });

      const manifestHosts = trace.manifestPeers.map(value => {
        try { return new URL(value).host; } catch { return String(value); }
      });
      assert(manifestHosts.length === 3,
        `Expected 3 manifest peers, got ${manifestHosts.join(', ') || '(none)'}`);
      assert([...new Set(manifestHosts)].sort().join(',') === [...new Set(expectedPeerHosts)].sort().join(','),
        `Manifest peers ${manifestHosts.join(', ')} do not match expected ${expectedPeerHosts.join(', ')}`);
      for (const host of expectedPeerHosts) {
        assert(trace.graphText.includes(host), `Agent graph does not show peer host ${host}`);
        const fetches = trace.remoteFetches.filter(ev => ev.peerOrigin === host);
        const calls = trace.remoteCalls.filter(ev => ev.peerOrigin === host);
        assert(fetches.length > 0, `Trace missing remote_fetch for ${host}`);
        assert(calls.length > 0, `Trace missing remote_call for ${host}`);
        assert(fetches.every(ev => ev.status !== 'error'), `remote_fetch failed for ${host}: ${JSON.stringify(fetches)}`);
        assert(calls.every(ev => ev.status !== 'error'), `remote_call failed for ${host}: ${JSON.stringify(calls)}`);
      }
      assert(trace.modelStarts.length > 0 && trace.modelEnds.length > 0, 'Expected real model call trace events');
      const expectedRouterHost = new URL(GEMINI_PROVIDER_URL).host;
      for (const start of trace.modelStarts) {
        assert(start.mock === false, `Model call must be real, got mock: ${JSON.stringify(start)}`);
        assert(start.model === GEMINI_MODEL, `Expected model ${GEMINI_MODEL}, got: ${start.model}`);
        assert(start.routerHost === expectedRouterHost, `Expected router host ${expectedRouterHost}, got: ${start.routerHost}`);
      }
      for (const end of trace.modelEnds) {
        assert(end.mock === false && end.status === 'ok',
          `Model call did not complete cleanly: ${JSON.stringify(end)}`);
        assert(end.model === GEMINI_MODEL, `Expected model ${GEMINI_MODEL}, got: ${end.model}`);
        assert(end.routerHost === expectedRouterHost, `Expected router host ${expectedRouterHost}, got: ${end.routerHost}`);
      }
      assert(trace.modelEnds.some(end => end.verifiedReal || end.respModel),
        'Expected at least one verified real model response');
      const liveBytes = await page.$eval('#imageBytesCounter', el => el.textContent.trim());
      assert(liveBytes === '0 B', `Expected 0 B uploaded after live turn, got: ${liveBytes}`);
      console.log(`  ✓ Trace verified: ${approved.length} consents, remote_fetch + remote_call for all 3 peers (${expectedPeerHosts.join(', ')}), ${trace.modelEnds.length} real ${GEMINI_MODEL} calls`);

      // Frame grounded answer + allowed consents + input bar.
      const chatBottom = await page.$eval('.ns-chat', el => el.getBoundingClientRect().bottom + window.scrollY);
      await jumpTo(page, chatBottom - 1072);
      await sleep(180);
      await markerHide(page);
      await sleep(3600);

      // Scroll up to the agent graph + execution log trace showing all 3 peers.
      const agentTopAfter = await getElementTop(page, '#agent-app');
      await smoothScrollTo(page, agentTopAfter - 90, 1400);
      await sleep(3100);
      await markerShow(page);

      // Finish with a 3s view of the independent Agronomy peer origin.
      console.log('  … navigating to Agronomy peer origin for closing shot');
      await gotoWithRetry(page, peers.agronomy, { waitUntil: 'domcontentloaded', timeout: 60000 }, 'agronomy peer');
      const agronomyHost = peerHost(peers.agronomy);
      await page.waitForFunction(host => {
        const pill = document.getElementById('originPill');
        return pill && pill.textContent.trim() === host;
      }, agronomyHost, { timeout: 30000 });
      await page.waitForSelector('.assistant-settings', { state: 'attached', timeout: 30000 }).catch(() => {});
      await page.evaluate(() => {
        document.querySelectorAll('details.assistant-settings, details.ns-settings').forEach(details => {
          details.open = false;
        });
      });
      await sleep(650);
      await markerHide(page);
      await sleep(3100);
      await markerShow(page);

      assertNoBrowserErrors(errors, 'scene04');
    }
  } catch (err) {
    const state = await page.evaluate(() => ({
      hubResult: document.getElementById('hubResult')?.textContent.trim() || '',
      agronomyResult: document.getElementById('agronomyResult')?.textContent.trim() || '',
      coopResult: document.getElementById('coopResult')?.textContent.trim() || '',
      outbreakResult: document.getElementById('outbreakResult')?.textContent.trim() || '',
      consentDisplay: document.getElementById('consentCard')?.style.display || '',
      turnActive: document.querySelector('.ns-inputbar')?.dataset.turnActive || '',
      userMsgs: document.querySelectorAll('#ns-msgs .ns-msg.user').length,
      answers: document.querySelectorAll('#ns-msgs .ns-msg.bot:not(.ns-consent):not(.ns-turn-status):not(.ns-private-note)').length
    })).catch(() => null);
    if (state) console.warn(`  … scene04 failure snapshot: ${JSON.stringify(state)}`);
    if (errors.length) console.warn(`  … scene04 browser errors so far: ${errors.slice(0, 5).map(e => redact(e)).join(' || ')}`);
    stageError = err && err.message ? new Error(redact(err.message)) : err;
  }
  return finishScene(session, 'scene04', 'scene04', stageError);
}

// ============================================================
// Scene 5: Community quickstart + scorecard outro (~18s)
// ============================================================

async function recordScene05(browser) {
  console.log('\n🎬 Scene 05: Quickstart (slide 2) + scorecard (slide 3)');
  const session = await startRecordedSession(browser, { label: 'scene05' });
  const { page, errors } = session;
  let stageError = null;
  try {
    // Slide 2 (~10s)
    await page.goto(`${PRESENTATION_ORIGIN}/?slide=2`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await waitForPresentationSlide(page, 2);
    await assertSlide2(page);
    const anim2a = await resetPresentationAnimations(page);
    const played2 = await revealPresentationSlide(page);
    console.log(`  • Slide 2 reveal started (${played2}/${anim2a} CSS animations)`);
    await sleep(10000);

    // Cut, then load slide 3 under the marker and reset animations again.
    await markerShow(page);
    await page.goto(`${PRESENTATION_ORIGIN}/?slide=3`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await waitForPresentationSlide(page, 3);
    await assertSlide3(page);
    const anim3a = await resetPresentationAnimations(page);
    const played3 = await revealPresentationSlide(page);
    console.log(`  • Slide 3 reveal started (${played3}/${anim3a} CSS animations)`);
    await sleep(8000);
    await markerShow(page);
    assertNoBrowserErrors(errors, 'scene05');
  } catch (err) {
    stageError = err;
  }
  return finishScene(session, 'scene05', 'scene05', stageError);
}

// ============================================================
// Main
// ============================================================

async function main() {
  const { hubUrl, only } = parseArgs(process.argv.slice(2));
  loadDotEnv(join(ROOT_DIR, '.env'));
  loadDotEnv(join(ROOT_DIR, '.env.local'));

  const peers = resolvePeers(hubUrl, process.env);
  const selected = new Set(only || ALL_SCENE_IDS);

  mkdirSync(VIDEO_DIR, { recursive: true });
  mkdirSync(SCENES_DIR, { recursive: true });
  mkdirSync(SCREENSHOTS_DIR, { recursive: true });
  rmSync(TMP_DIR, { recursive: true, force: true });
  mkdirSync(TMP_DIR, { recursive: true });

  console.log('='.repeat(64));
  console.log('FieldSense Mesh Final Scene Recorder');
  console.log('='.repeat(64));
  console.log(`Hub URL:  ${hubUrl}`);
  console.log(`Peers:    agronomy=${peers.agronomy}  coop=${peers.coop}  outbreak=${peers.outbreak}`);
  console.log(`Scenes:   ${[...selected].join(', ')}`);
  console.log(`Output:   ${SCENES_DIR}`);
  console.log('='.repeat(64));

  let presentationServer = null;
  let browser = null;
  const results = [];
  let mainError = null;

  try {
    if (selected.has('scene01') || selected.has('scene05')) {
      presentationServer = await ensurePresentationServer();
    }

    const resolverRules = await buildHostResolverRules([
      hubUrl,
      peers.agronomy,
      peers.coop,
      peers.outbreak,
      GEMINI_PROVIDER_URL
    ]);
    const launchArgs = ['--no-sandbox', '--disable-setuid-sandbox'];
    if (resolverRules) launchArgs.push(`--host-resolver-rules=${resolverRules}`);
    console.log(`IPv4 pinning: ${resolverRules || '(none, system DNS)'}`);
    browser = await chromium.launch({ headless: true, args: launchArgs });

    const recorders = [
      ['scene01', () => recordScene01(browser)],
      ['scene02', () => recordScene02(browser, hubUrl, peers)],
      ['scene03', () => recordScene03(browser, hubUrl, peers)],
      ['scene04', () => recordScene04(browser, hubUrl, peers)],
      ['scene05', () => recordScene05(browser)]
    ];

    for (const [id, run] of recorders) {
      if (!selected.has(id)) continue;
      const result = await run();
      results.push(result);
      if (id === 'scene01') {
        await captureCoverScreenshot(browser);
      }
    }
  } catch (err) {
    mainError = err;
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (presentationServer) {
      console.log('\nStopping presentation Vite server...');
      await stopChildProcess(presentationServer);
    }
    rmSync(TMP_DIR, { recursive: true, force: true });
  }

  if (mainError) {
    const message = String(mainError.message || mainError);
    const envKey = (process.env.GEMINI_API_KEY || '').trim();
    console.error('\n❌ Scene capture failed:', envKey ? message.split(envKey).join('[redacted]') : message);
    if (mainError.stack) {
      const stack = envKey ? String(mainError.stack).split(envKey).join('[redacted]') : String(mainError.stack);
      console.error(stack.split('\n').slice(1, 6).join('\n'));
    }
    process.exit(1);
  }

  const total = results.reduce((sum, item) => sum + item.duration, 0);
  console.log('\n' + '='.repeat(64));
  console.log('✅ Scene capture complete');
  for (const item of results) {
    console.log(`   ${SCENE_FILES[item.sceneId]}: ${item.duration.toFixed(2)}s`);
  }
  console.log(`   Total ${results.length} clip(s): ${total.toFixed(2)}s`);
  console.log('='.repeat(64) + '\n');
}

main().catch(err => {
  const envKey = (process.env.GEMINI_API_KEY || '').trim();
  const message = String(err?.message || err);
  console.error('❌ Fatal:', envKey ? message.split(envKey).join('[redacted]') : message);
  process.exit(1);
});
