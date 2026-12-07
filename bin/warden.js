#!/usr/bin/env node
'use strict';
const path = require('node:path');
const fs = require('node:fs');
const { runAudit } = require('../src/audit');
const { toConsole, toJson, toMarkdown } = require('../src/report');
const { applyHardeningKit } = require('../src/hardening');

const HELP = `Warden — deterministic vibe-code security auditor

Usage:
  warden <path> [options]

Options:
  --json          print findings as JSON
  --md            print findings as Markdown
  --fix           write the hardening kit (gitleaks Action, .gitignore, SECURITY_REVIEW.md, CLAUDE.md block)
  --fail-on=SEV   exit 1 if any finding is at least this severe (high|medium|low). Default: never fails.
  -h, --help      show this help

Examples:
  warden .
  warden ../some-repo --md > SECURITY_REVIEW.md
  warden . --fix
  warden . --fail-on=high
`;

function parseArgs(argv) {
  const opts = { format: 'console', fix: false, failOn: null, target: null };
  for (const arg of argv) {
    if (arg === '-h' || arg === '--help') { opts.help = true; continue; }
    if (arg === '--json') { opts.format = 'json'; continue; }
    if (arg === '--md' || arg === '--markdown') { opts.format = 'markdown'; continue; }
    if (arg === '--fix') { opts.fix = true; continue; }
    if (arg.startsWith('--fail-on=')) { opts.failOn = arg.slice('--fail-on='.length); continue; }
    if (arg.startsWith('-')) { throw new Error(`Unknown option: ${arg}`); }
    if (opts.target) { throw new Error('Only one target path is supported'); }
    opts.target = arg;
  }
  return opts;
}

const SEVERITY_RANK = { high: 3, medium: 2, low: 1 };

function main(argv) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (err) {
    process.stderr.write(`${err.message}\n\n${HELP}`);
    return 2;
  }

  if (opts.help || !opts.target) {
    process.stdout.write(HELP);
    return opts.help ? 0 : 2;
  }

  const target = path.resolve(process.cwd(), opts.target);
  let stat;
  try {
    stat = fs.statSync(target);
  } catch {
    process.stderr.write(`No such path: ${target}\n`);
    return 2;
  }
  if (!stat.isDirectory()) {
    process.stderr.write(`Not a directory: ${target}\n`);
    return 2;
  }

  const { findings, meta } = runAudit(target);

  if (opts.format === 'json') {
    process.stdout.write(toJson(findings, meta) + '\n');
  } else if (opts.format === 'markdown') {
    process.stdout.write(toMarkdown(findings, meta) + '\n');
  } else {
    process.stdout.write(toConsole(findings, meta) + '\n');
  }

  if (opts.fix) {
    const changes = applyHardeningKit(target, findings, meta);
    process.stdout.write('\nHardening kit:\n');
    for (const c of changes) process.stdout.write(`  ${c.path} — ${c.action}\n`);
  }

  if (opts.failOn && SEVERITY_RANK[opts.failOn]) {
    const threshold = SEVERITY_RANK[opts.failOn];
    const hit = findings.some((f) => SEVERITY_RANK[f.severity] >= threshold);
    if (hit) return 1;
  }

  return 0;
}

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2));
}

module.exports = { main, parseArgs };
