#!/usr/bin/env node
/**
 * E2E Test Runner
 * 
 * Runs the full Playwright E2E suite against:
 * - Local dev servers (default): npm run test:e2e
 * - Production URLs: npm run test:e2e:prod (requires HUB_URL env var)
 */

import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createConnection } from 'node:net';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = join(__dirname, '..', '..');
const isProd = process.argv.includes('--prod');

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

loadDotEnv(join(ROOT_DIR, '.env'));
loadDotEnv(join(ROOT_DIR, '.env.local'));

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
  // Check if all dev servers are already running
  const status = await Promise.all(LOCAL_PORTS.map(p => isPortListening(p)));
  if (status.every(Boolean)) {
    console.log('✓ Dev servers already running on ports 4101-4104\n');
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
  
  // Wait for all servers to be ready
  let attempts = 0;
  const maxAttempts = 30;
  
  while (attempts < maxAttempts) {
    await new Promise(r => setTimeout(r, 500));
    const allListening = await Promise.all(LOCAL_PORTS.map(p => isPortListening(p)));
    if (allListening.every(Boolean)) {
      console.log('✓ All dev servers started\n');
      return serverProcess;
    }
    attempts++;
  }
  
  serverProcess.kill();
  throw new Error('Dev servers failed to start within timeout');
}

/**
 * Main runner
 */
async function main() {
  let serverProcess = null;
  
  try {
    // Start dev servers if needed (local mode only)
    if (!isProd) {
      serverProcess = await ensureDevServers();
    } else {
      const hubUrl = process.env.HUB_URL;
      if (!hubUrl) {
        console.error('ERROR: HUB_URL environment variable required for prod mode');
        console.error('Usage: HUB_URL=https://your-hub.pages.dev npm run test:e2e:prod');
        process.exit(1);
      }
      console.log(`Running E2E tests against: ${hubUrl}\n`);
    }
    
    // Run the actual tests
    const { runTests } = await import('./fieldsense.e2e.mjs');
    await runTests();
    
  } finally {
    // Clean up server process if we started it
    if (serverProcess) {
      console.log('\nShutting down dev servers...');
      
      // On Windows, we need to kill the process tree
      if (process.platform === 'win32') {
        spawn('taskkill', ['/pid', serverProcess.pid.toString(), '/f', '/t'], {
          stdio: 'ignore'
        });
      } else {
        serverProcess.kill('SIGTERM');
      }
    }
  }
}

main().catch(err => {
  console.error('\n❌ E2E tests failed:', err.message);
  process.exit(1);
});
