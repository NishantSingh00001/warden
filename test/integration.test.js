'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { runAudit } = require('../src/audit');
const { applyHardeningKit } = require('../src/hardening');
const { main, parseArgs } = require('../bin/warden');

function mktemp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'warden-int-'));
}

function makeVulnerableRepo() {
  const dir = mktemp();
  fs.mkdirSync(path.join(dir, 'src', 'hooks'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'src', 'hooks', 'usePro.js'),
    `export function usePro() { return localStorage.getItem("isPro") === "true"; }`
  );
  fs.writeFileSync(
    path.join(dir, 'src', 'App.jsx'),
    `const stripeKey = "sk_live_${'z'.repeat(24)}";`
  );
  return dir;
}

test('runAudit: end-to-end finds both the secret and the client-side pro-gate', () => {
  const dir = makeVulnerableRepo();
  const { findings, meta } = runAudit(dir);
  const checks = findings.map((f) => f.check).sort();
  assert.ok(checks.includes('secrets-in-frontend-code'));
  assert.ok(checks.includes('paid-features-unchecked-on-server'));
  assert.ok(meta.fileCount >= 2);
});

test('runAudit: a clean repo produces no findings', () => {
  const dir = mktemp();
  fs.writeFileSync(path.join(dir, 'index.js'), `console.log("hello world");`);
  const { findings } = runAudit(dir);
  assert.equal(findings.length, 0);
});

test('parseArgs: recognizes flags', () => {
  const opts = parseArgs(['.', '--json', '--fix', '--fail-on=high']);
  assert.equal(opts.target, '.');
  assert.equal(opts.format, 'json');
  assert.equal(opts.fix, true);
  assert.equal(opts.failOn, 'high');
});

test('parseArgs: rejects unknown options', () => {
  assert.throws(() => parseArgs(['--nope']));
});

test('CLI main(): --fail-on=high exits 1 when a high finding exists', () => {
  const dir = makeVulnerableRepo();
  const code = main([dir, '--json', '--fail-on=high']);
  assert.equal(code, 1);
});

test('CLI main(): exits 0 with no --fail-on even when findings exist', () => {
  const dir = makeVulnerableRepo();
  const code = main([dir, '--json']);
  assert.equal(code, 0);
});

test('CLI main(): exits 2 for a nonexistent path', () => {
  const code = main(['/no/such/path/at/all']);
  assert.equal(code, 2);
});

test('applyHardeningKit: writes the kit and is idempotent on re-run', () => {
  const dir = makeVulnerableRepo();
  const { findings, meta } = runAudit(dir);

  applyHardeningKit(dir, findings, meta);
  assert.ok(fs.existsSync(path.join(dir, '.github', 'workflows', 'gitleaks.yml')));
  assert.ok(fs.existsSync(path.join(dir, 'SECURITY_REVIEW.md')));
  assert.ok(fs.existsSync(path.join(dir, 'CLAUDE.md')));
  const gitignore1 = fs.readFileSync(path.join(dir, '.gitignore'), 'utf8');
  assert.ok(gitignore1.includes('.env'));
  const claude1 = fs.readFileSync(path.join(dir, 'CLAUDE.md'), 'utf8');
  const blockCount1 = claude1.split('warden:security-block:start').length - 1;
  assert.equal(blockCount1, 1);

  // Re-run: should not duplicate the CLAUDE.md block or the .gitignore entries.
  applyHardeningKit(dir, findings, meta);
  const claude2 = fs.readFileSync(path.join(dir, 'CLAUDE.md'), 'utf8');
  const blockCount2 = claude2.split('warden:security-block:start').length - 1;
  assert.equal(blockCount2, 1);
  const gitignore2 = fs.readFileSync(path.join(dir, '.gitignore'), 'utf8');
  assert.equal(gitignore2.split('.env\n').length - 1, 1);
});
