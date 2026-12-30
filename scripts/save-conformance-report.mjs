#!/usr/bin/env node
/**
 * Run the official OAW Stage 1 conformance checks against the four live
 * Cloudflare Pages origins and the three live partner bridge checks, then save
 * a clean, timestamped verification log to docs/conformance-report.txt.
 *
 * Usage:
 *   npm run report:conformance
 *   node scripts/save-conformance-report.mjs
 */

import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const REPORT_PATH = path.join(ROOT, 'docs', 'conformance-report.txt');
const CHECK_SITE_SCRIPT = path.join(ROOT, 'reference/agentic-web/conformance/check_site.mjs');
const CHECK_PARTNER_SCRIPT = path.join(
  ROOT,
  'reference/agentic-web/skills/agentify-website/scripts/check_partner.mjs'
);

const LIVE_ORIGINS = [
  { name: 'Hub', url: 'https://fieldsense-mesh-hub.pages.dev' },
  { name: 'Agronomy Peer', url: 'https://fieldsense-mesh-agronomy.pages.dev' },
  { name: 'Co-op Peer', url: 'https://fieldsense-mesh-coop.pages.dev' },
  { name: 'Outbreak Peer', url: 'https://fieldsense-mesh-outbreak.pages.dev' }
];

const HUB_ORIGIN = LIVE_ORIGINS[0].url;
const LIVE_PARTNERS = [
  { name: 'Hub -> Agronomy Peer', url: `${LIVE_ORIGINS[1].url}/agronomy_peer` },
  { name: 'Hub -> Co-op Peer', url: `${LIVE_ORIGINS[2].url}/coop_peer` },
  { name: 'Hub -> Outbreak Peer', url: `${LIVE_ORIGINS[3].url}/outbreak_peer` }
];

function stripAnsi(text) {
  return String(text || '').replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '');
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function stripLocalPaths(text) {
  let out = stripAnsi(text);
  const roots = [
    ROOT,
    ROOT.replace(/\\/g, '/'),
    os.homedir(),
    os.homedir().replace(/\\/g, '/'),
    os.tmpdir(),
    os.tmpdir().replace(/\\/g, '/')
  ]
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);

  for (const value of roots) {
    out = out.replace(new RegExp(escapeRegExp(value), 'gi'), '<local-path>');
  }
  out = out.replace(/[A-Za-z]:\\(?:Users|Documents and Settings)\\[^\r\n]*/g, '<local-path>');
  out = out.replace(/[A-Za-z]:\/(?:Users|Documents and Settings)\/[^\r\n]*/g, '<local-path>');
  out = out.replace(/\/Users\/[^/\s]+\/[^\r\n]*/g, '<local-path>');
  out = out.replace(/\/home\/[^/\s]+\/[^\r\n]*/g, '<local-path>');
  return out.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trimEnd();
}

function runOfficialCheck(label, relativeScript, args) {
  const scriptPath = path.join(ROOT, relativeScript);
  const commandDisplay = `node ${relativeScript.split(path.sep).join('/')} ${args.join(' ')}`;
  console.log(`Running ${label}...`);
  const result = spawnSync(process.execPath, [scriptPath, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    env: {
      ...process.env,
      NO_COLOR: '1',
      FORCE_COLOR: '0'
    }
  });
  if (result.error) {
    throw new Error(`${label} could not start: ${result.error.message}`);
  }
  const rawOutput = [result.stdout, result.stderr].filter(Boolean).join('\n');
  const output = stripLocalPaths(rawOutput);
  const warns = output.split('\n').filter(line => /^\s*WARN\b/.test(line)).length;
  const fails = output.split('\n').filter(line => /^\s*FAIL\b/.test(line)).length;
  const passed = result.status === 0;
  console.log(`  ${passed ? 'PASS' : 'FAIL'} (exit ${result.status}${warns ? `, ${warns} WARN` : ''}${fails ? `, ${fails} FAIL` : ''})`);
  return {
    label,
    commandDisplay,
    status: result.status,
    passed,
    warns,
    fails,
    output: output || '(no output)'
  };
}

const sections = [];
for (const origin of LIVE_ORIGINS) {
  sections.push(
    runOfficialCheck(
      `Stage 1 conformance: ${origin.name}`,
      'reference/agentic-web/conformance/check_site.mjs',
      [`${origin.url}/`]
    )
  );
}
for (const partner of LIVE_PARTNERS) {
  sections.push(
    runOfficialCheck(
      `Partner bridge: ${partner.name}`,
      'reference/agentic-web/skills/agentify-website/scripts/check_partner.mjs',
      [partner.url, '--origin', HUB_ORIGIN]
    )
  );
}

const generatedAt = new Date().toISOString();
const passCount = sections.filter(section => section.passed).length;
const warnCount = sections.reduce((sum, section) => sum + section.warns, 0);
const failCount = sections.reduce((sum, section) => sum + section.fails, 0) +
  sections.filter(section => !section.passed && section.fails === 0).length;

const lines = [
  'FieldSense Mesh - Live OAW Stage 1 Conformance and Partner Bridge Report',
  `Generated: ${generatedAt}`,
  'Origins:',
  ...LIVE_ORIGINS.map(origin => `  - ${origin.name}: ${origin.url}`),
  '='.repeat(80),
  ''
];

for (const [index, section] of sections.entries()) {
  lines.push(`[${index + 1}/${sections.length}] ${section.label}`);
  lines.push(`Command: ${section.commandDisplay}`);
  lines.push(`Exit code: ${section.status} (${section.passed ? 'PASS' : 'FAIL'})`);
  lines.push('-'.repeat(80));
  lines.push(section.output);
  lines.push('');
}

lines.push('='.repeat(80));
lines.push(`Summary: ${passCount}/${sections.length} PASS, ${warnCount} WARN, ${failCount} FAIL`);
lines.push('');

mkdirSync(path.dirname(REPORT_PATH), { recursive: true });
writeFileSync(REPORT_PATH, lines.join('\n'), 'utf8');
console.log(`\nSaved report: ${path.relative(ROOT, REPORT_PATH)} (${passCount}/${sections.length} PASS)`);

if (passCount !== sections.length || warnCount > 0) {
  process.exitCode = 1;
}
