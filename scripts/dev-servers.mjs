#!/usr/bin/env node
/**
 * Multi-port static file server for FieldSense Mesh origins.
 * Serves each origin on its own hostname/port with CORS headers.
 * NO COOP/COEP headers - they break cross-origin OAW peer fetches.
 * 
 * Hostname Isolation Strategy:
 * - On Windows, additional loopback IPs (127.0.0.2, 127.0.0.3) require netsh configuration
 * - If netsh fails, falls back to distinct ports on localhost
 * - Cookie isolation is achieved via different ports even on same hostname
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SITES_DIR = path.join(__dirname, '..', 'sites');

/**
 * Check if we can bind to additional loopback addresses.
 * Windows requires: netsh interface ipv4 add address "Loopback Pseudo-Interface 1" 127.0.0.2 255.0.0.0
 * Returns true if full hostname isolation is available.
 */
function checkLoopbackIsolation() {
  // On Windows, try to detect if additional loopback IPs are configured
  if (process.platform === 'win32') {
    try {
      // Check if 127.0.0.2 is configured on the loopback adapter
      const result = execSync('netsh interface ipv4 show addresses "Loopback Pseudo-Interface 1" 2>nul', { 
        encoding: 'utf8',
        stdio: ['pipe', 'pipe', 'pipe']
      });
      // If 127.0.0.2 appears in the output, we have isolation
      return result.includes('127.0.0.2');
    } catch {
      // netsh command failed or interface name differs
      return false;
    }
  }
  // On Unix-like systems, additional loopback IPs typically work
  return true;
}

// Determine if we can use full hostname isolation
const useHostnameIsolation = checkLoopbackIsolation();

// Distinct hostnames so saved key cookies never leak across origins
// Note: Conformance check supports localhost/127.0.0.1/[::1] with --local-site
// If hostname isolation unavailable, use distinct ports for cookie isolation
const ORIGINS = useHostnameIsolation ? [
  // Full hostname isolation (preferred)
  { name: 'hub', hostname: 'localhost', port: 4101 },
  { name: 'agronomy-peer', hostname: '127.0.0.1', port: 4102 },
  { name: 'coop-peer', hostname: '127.0.0.2', port: 4103 },
  { name: 'outbreak-peer', hostname: '127.0.0.3', port: 4104 }
] : [
  // Fallback: distinct ports only (Windows without netsh configuration)
  // Note: Cookie isolation still works because browsers treat different ports as different origins
  { name: 'hub', hostname: 'localhost', port: 4101 },
  { name: 'agronomy-peer', hostname: 'localhost', port: 4102 },
  { name: 'coop-peer', hostname: 'localhost', port: 4103 },
  { name: 'outbreak-peer', hostname: 'localhost', port: 4104 }
];

const MIME_TYPES = {
  '.html': 'text/html',
  '.js': 'application/javascript',
  '.mjs': 'application/javascript',
  '.json': 'application/json',
  '.css': 'text/css',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.onnx': 'application/octet-stream',
  '.wasm': 'application/wasm'
};

function createServer(sitePath, hostname, port, siteName) {
  const server = http.createServer((req, res) => {
    // Handle CORS preflight
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Access-Control-Max-Age': '86400'
      });
      res.end();
      return;
    }
    
    let filePath = path.join(sitePath, req.url === '/' ? 'index.html' : req.url);
    
    if (!filePath.startsWith(sitePath)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    
    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    
    fs.readFile(filePath, (err, data) => {
      if (err) {
        if (err.code === 'ENOENT') {
          res.writeHead(404);
          res.end('Not Found');
        } else {
          res.writeHead(500);
          res.end('Server Error');
        }
        return;
      }
      
      // CORS headers - NO COOP/COEP
      res.writeHead(200, {
        'Content-Type': contentType,
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type'
      });
      res.end(data);
    });
  });
  
  server.listen(port, hostname, () => {
    console.log(`✓ ${siteName} serving on http://${hostname}:${port}`);
  });
  
  return server;
}

console.log('\nFieldSense Mesh Development Servers');
console.log('===================================\n');

if (useHostnameIsolation) {
  console.log('✓ Full hostname isolation enabled (hub: localhost, agronomy: 127.0.0.1, coop: 127.0.0.2, outbreak: 127.0.0.3)');
} else {
  console.log('⚠ Falling back to port-only isolation (localhost:4101-4104)');
  console.log('  For full hostname isolation on Windows, run as Administrator:');
  console.log('  netsh interface ipv4 add address "Loopback Pseudo-Interface 1" 127.0.0.2 255.0.0.0');
  console.log('  netsh interface ipv4 add address "Loopback Pseudo-Interface 1" 127.0.0.3 255.0.0.0');
}

const servers = [];
for (const origin of ORIGINS) {
  const sitePath = path.join(SITES_DIR, origin.name);
  
  if (!fs.existsSync(sitePath)) {
    console.log(`⊘ ${origin.name} not found at ${sitePath}`);
    continue;
  }
  
  const server = createServer(sitePath, origin.hostname, origin.port, origin.name);
  servers.push(server);
}

console.log('\nPress Ctrl+C to stop\n');

process.on('SIGINT', () => {
  console.log('\n\nShutting down...');
  servers.forEach(s => s.close());
  process.exit(0);
});
