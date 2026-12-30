#!/usr/bin/env node
/**
 * Configure FieldSense Mesh origins for local or production deployment.
 * Updates all 4 origins' configuration files with the specified URLs.
 * 
 * Usage:
 *   node scripts/configure-origins.mjs --mode local
 *   node scripts/configure-origins.mjs --mode prod --hub <url> --agronomy <url> --coop <url> --outbreak <url>
 *   node scripts/configure-origins.mjs --mode prod --config <json-file>
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const SITES_DIR = path.join(ROOT, 'sites');
const SKILL_DIR = path.join(ROOT, 'reference/agentic-web/skills/agentify-website');

// Default local configuration
// Note: OAW conformance check only supports localhost/127.0.0.1/[::1] with --local-site
// Using distinct ports on localhost for cookie isolation
const LOCAL_CONFIG = {
  hub: 'http://localhost:4101',
  agronomy: 'http://localhost:4102',
  coop: 'http://localhost:4103',
  outbreak: 'http://localhost:4104'
};

// Legacy hostname isolation config (requires Windows netsh configuration)
// Use --mode local --hostname-isolation if you have configured additional loopback IPs
const LOCAL_CONFIG_HOSTNAME_ISOLATION = {
  hub: 'http://localhost:4101',
  agronomy: 'http://127.0.0.1:4102',
  coop: 'http://127.0.0.2:4103',
  outbreak: 'http://127.0.0.3:4104'
};

const ORIGINS = [
  { name: 'hub', dir: 'hub', hocon: 'fieldsense_hub.hocon', networkName: 'fieldsense_hub' },
  { name: 'agronomy', dir: 'agronomy-peer', hocon: 'agronomy_peer.hocon', networkName: 'agronomy_peer' },
  { name: 'coop', dir: 'coop-peer', hocon: 'coop_peer.hocon', networkName: 'coop_peer' },
  { name: 'outbreak', dir: 'outbreak-peer', hocon: 'outbreak_peer.hocon', networkName: 'outbreak_peer' }
];

function parseArgs(argv) {
  const options = {
    mode: null,
    hub: null,
    agronomy: null,
    coop: null,
    outbreak: null,
    config: null,
    hostnameIsolation: false,
    sitesDir: null
  };
  
  let i = 0;
  while (i < argv.length) {
    const arg = argv[i];
    switch (arg) {
      case '--mode':
        options.mode = argv[++i];
        break;
      case '--hub':
        options.hub = argv[++i];
        break;
      case '--agronomy':
        options.agronomy = argv[++i];
        break;
      case '--coop':
        options.coop = argv[++i];
        break;
      case '--outbreak':
        options.outbreak = argv[++i];
        break;
      case '--config':
        options.config = argv[++i];
        break;
      case '--hostname-isolation':
        options.hostnameIsolation = true;
        break;
      case '--sites-dir':
        options.sitesDir = argv[++i];
        break;
      default:
        if (!arg.startsWith('-') && !options.mode) {
          options.mode = arg;
        }
    }
    i++;
  }
  
  return options;
}

function normalizeUrl(value) {
  return String(value || '').trim().replace(/\/+$/, '');
}

function normalizeConfig(config) {
  return {
    hub: normalizeUrl(config.hub),
    agronomy: normalizeUrl(config.agronomy),
    coop: normalizeUrl(config.coop),
    outbreak: normalizeUrl(config.outbreak)
  };
}

function getConfig(options) {
  if (options.mode === 'local') {
    // Use hostname isolation if explicitly requested
    if (options.hostnameIsolation) {
      return normalizeConfig(LOCAL_CONFIG_HOSTNAME_ISOLATION);
    }
    return normalizeConfig(LOCAL_CONFIG);
  }
  
  if (options.mode === 'prod') {
    if (options.config) {
      const configPath = path.resolve(options.config);
      const content = fs.readFileSync(configPath, 'utf8');
      return normalizeConfig(JSON.parse(content));
    }
    
    if (options.hub && options.agronomy && options.coop && options.outbreak) {
      return normalizeConfig({
        hub: options.hub,
        agronomy: options.agronomy,
        coop: options.coop,
        outbreak: options.outbreak
      });
    }
    
    throw new Error('Production mode requires --config or all four origin URLs');
  }
  
  throw new Error(`Unknown mode: ${options.mode}. Use 'local' or 'prod'`);
}

function updateHocon(filePath, config, originName) {
  let content = fs.readFileSync(filePath, 'utf8');
  
  // Update link_labels in hub's hocon
  if (originName === 'hub') {
    // Replace the entire link_labels block
    const linkLabelsMatch = content.match(/("link_labels":\s*\{)[^}]*\}/s);
    if (linkLabelsMatch) {
      const newLinkLabels = `"link_labels": {
        "${config.agronomy}/agronomy_peer": "Agronomy Peer",
        "${config.coop}/coop_peer": "Co-op Peer",
        "${config.outbreak}/outbreak_peer": "Outbreak Desk"
    }`;
      content = content.replace(linkLabelsMatch[0], newLinkLabels);
    }
    
    // Update tools array peer URLs (support both http:// and https://)
    content = content.replace(/https?:\/\/[^,"'\s]+\/agronomy_peer/g, `${config.agronomy}/agronomy_peer`);
    content = content.replace(/https?:\/\/[^,"'\s]+\/coop_peer/g, `${config.coop}/coop_peer`);
    content = content.replace(/https?:\/\/[^,"'\s]+\/outbreak_peer/g, `${config.outbreak}/outbreak_peer`);
  }
  
  fs.writeFileSync(filePath, content, 'utf8');
  console.log(`  ✓ Updated ${path.basename(filePath)}`);
}

function updateAgentManifest(filePath, config, originName) {
  const manifest = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  
  // Update allowed_peers based on origin
  if (originName === 'hub') {
    manifest.allowed_peers = [config.agronomy, config.coop, config.outbreak];
  }
  // Peers don't need to call other origins, so allowed_peers stays empty
  
  fs.writeFileSync(filePath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  console.log(`  ✓ Updated ${path.basename(filePath)}`);
}

function updateBridgeActions(filePath, config, originName) {
  let content = fs.readFileSync(filePath, 'utf8');
  
  // Update CALLERS array to include hub origin
  const callersMatch = content.match(/static\s+CALLERS\s*=\s*\[[^\]]*\]/s);
  if (callersMatch) {
    const newCallers = `static CALLERS = [
    "${config.hub}"
  ]`;
    content = content.replace(callersMatch[0], newCallers);
  }
  
  fs.writeFileSync(filePath, content, 'utf8');
  console.log(`  ✓ Updated ${path.basename(filePath)}`);
}

function updateHubScript(filePath, config) {
  let content = fs.readFileSync(filePath, 'utf8');
  
  // Update PEER_ORIGINS object
  const peerOriginsMatch = content.match(/const PEER_ORIGINS\s*=\s*\{[^}]*\}/s);
  if (peerOriginsMatch) {
    const newPeerOrigins = `const PEER_ORIGINS = {
  agronomy: '${config.agronomy}',
  coop: '${config.coop}',
  outbreak: '${config.outbreak}'
}`;
    content = content.replace(peerOriginsMatch[0], newPeerOrigins);
    fs.writeFileSync(filePath, content, 'utf8');
    console.log(`  ✓ Updated script.js PEER_ORIGINS`);
  }
}

function updateLinksJson(filePath, config, originName, networkName) {
  // links.json is typically minimal, just ensure it exists
  const links = {
    version: 1,
    networks: {}
  };
  links.networks[networkName] = {};
  
  fs.writeFileSync(filePath, JSON.stringify(links, null, 2) + '\n', 'utf8');
  console.log(`  ✓ Updated ${path.basename(filePath)}`);
}

function buildNetwork(siteDir) {
  const hoconFile = fs.readdirSync(siteDir).find(f => f.endsWith('.hocon'));
  if (!hoconFile) {
    console.log(`  ⊘ No .hocon file found in ${siteDir}`);
    return false;
  }
  
  const result = spawnSync(process.execPath, [
    path.join(SKILL_DIR, 'scripts/build_network.mjs'),
    hoconFile,
    '--manifest', 'agent-manifest.json'
  ], {
    cwd: siteDir,
    stdio: 'inherit'
  });
  
  return result.status === 0;
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  
  if (!options.mode) {
    console.log('Usage:');
    console.log('  node scripts/configure-origins.mjs --mode local');
    console.log('  node scripts/configure-origins.mjs --mode local --hostname-isolation');
    console.log('  node scripts/configure-origins.mjs --mode prod --hub <url> --agronomy <url> --coop <url> --outbreak <url>');
    console.log('  node scripts/configure-origins.mjs --mode prod --config <json-file>');
    console.log('');
    console.log('Note: --hostname-isolation uses distinct loopback IPs (127.0.0.1-3)');
    console.log('      This requires Windows netsh configuration. Without it, use default');
    console.log('      port-only isolation which works with OAW conformance checks.');
    process.exit(1);
  }
  
  console.log(`\nConfiguring origins for ${options.mode} mode...\n`);
  
  const config = getConfig(options);
  
  console.log('Origin URLs:');
  console.log(`  Hub:      ${config.hub}`);
  console.log(`  Agronomy: ${config.agronomy}`);
  console.log(`  Co-op:    ${config.coop}`);
  console.log(`  Outbreak: ${config.outbreak}\n`);

  const sitesDir = options.sitesDir ? path.resolve(options.sitesDir) : SITES_DIR;
  
  // Update each origin
  for (const origin of ORIGINS) {
    const siteDir = path.join(sitesDir, origin.dir);
    
    if (!fs.existsSync(siteDir)) {
      console.log(`⊘ ${origin.name} not found at ${siteDir}`);
      continue;
    }
    
    console.log(`\nUpdating ${origin.name}...`);
    
    // Update .hocon file
    const hoconPath = path.join(siteDir, origin.hocon);
    if (fs.existsSync(hoconPath)) {
      updateHocon(hoconPath, config, origin.name);
    }
    
    // Update agent-manifest.json
    const manifestPath = path.join(siteDir, 'agent-manifest.json');
    if (fs.existsSync(manifestPath)) {
      updateAgentManifest(manifestPath, config, origin.name);
    }
    
    // Update bridge/bridge-actions.js (for peers only)
    if (origin.name !== 'hub') {
      const bridgePath = path.join(siteDir, 'bridge/bridge-actions.js');
      if (fs.existsSync(bridgePath)) {
        updateBridgeActions(bridgePath, config, origin.name);
      }
    }
    
    // Update links.json
    const linksPath = path.join(siteDir, 'links.json');
    if (fs.existsSync(linksPath)) {
      updateLinksJson(linksPath, config, origin.name, origin.networkName);
    }
    
    // Update hub script.js peer origins
    if (origin.name === 'hub') {
      const scriptPath = path.join(siteDir, 'script.js');
      if (fs.existsSync(scriptPath)) {
        updateHubScript(scriptPath, config);
      }
    }
  }
  
  // Rebuild all networks
  console.log('\nRebuilding networks...');
  const failedBuilds = [];
  for (const origin of ORIGINS) {
    const siteDir = path.join(sitesDir, origin.dir);
    if (fs.existsSync(siteDir)) {
      console.log(`\nBuilding ${origin.name}...`);
      if (!buildNetwork(siteDir)) {
        failedBuilds.push(origin.name);
      }
    }
  }

  if (failedBuilds.length > 0) {
    console.error(`\n✗ Network build failed for: ${failedBuilds.join(', ')}\n`);
    process.exit(1);
  }
  
  console.log('\n✓ Configuration complete\n');
}

try {
  main();
} catch (err) {
  console.error(`\n✗ Configuration failed: ${err.message}\n`);
  process.exit(1);
}
