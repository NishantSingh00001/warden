'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { verifyWebhookSignature } = require('../src/signature');
const { parseRepositoryConfig } = require('../src/config');
const { validateProposal, parseJsonResponse } = require('../src/patching');
const { safetyGate, findNodeTests, runTests, createTestExecutor } = require('../src/test-runner');
const { planFinding } = require('../src/planner');
const { issueFor } = require('../src/engine');
const { createProvider } = require('../src/providers');

test('webhook HMAC requires exact raw bytes and rejects malformed signatures', () => {
  const rawBody = Buffer.from('{"action":"push"}');
  const secret = 'test-secret';
  const signature = 'sha256=' + crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  assert.equal(verifyWebhookSignature({ rawBody, signature, secret }), true);
  assert.equal(verifyWebhookSignature({ rawBody, signature: 'sha256=bad', secret }), false);
  assert.equal(verifyWebhookSignature({ rawBody: JSON.parse(rawBody), signature, secret }), false);
});

test('configuration is explicitly opt-in and rejects unknown checks or keys', () => {
  assert.equal(parseRepositoryConfig([]).enabled, false);
  assert.equal(parseRepositoryConfig([{ relPath: '.warden-autopilot.json', content: '{"enabled":true,"enabledChecks":["unlimited-uploads"]}' }]).enabled, true);
  assert.equal(parseRepositoryConfig([{ relPath: '.warden-autopilot.json', content: '{"enabled":true,"enabledChecks":["run-shell"]}' }]).valid, false);
  assert.equal(parseRepositoryConfig([{ relPath: '.warden-autopilot.json', content: '{"enabled":true,"enabledChecks":[],"token":"x"}' }]).valid, false);
});

test('patch proposals are limited to exact, supported, non-protected paths', () => {
  const finding = { check: 'unlimited-uploads', file: 'api/upload.js' };
  const original = { content: 'old' };
  assert.equal(validateProposal({ path: finding.file, content: 'new' }, finding, original).ok, true);
  assert.equal(validateProposal({ path: '../secret', content: 'new' }, finding, original).ok, false);
  assert.equal(validateProposal({ path: '.github/workflows/a.yml', content: 'new' }, finding, original).ok, false);
  assert.equal(validateProposal({ path: 'api/upload.js', content: 'new' }, { ...finding, check: 'data-access-without-rules' }, original).ok, false);
  assert.equal(parseJsonResponse('```json\n{}\n```'), null);
});

test('issue-only checks remain issue-only and descriptions do not expose finding details', () => {
  const finding = { check: 'secrets-in-frontend-code', file: 'src/client.js', line: 4, detail: 'actual-secret-value' };
  assert.equal(planFinding(finding).action, 'issue');
  const issue = issueFor(finding, planFinding(finding));
  assert.equal(issue.body.includes('actual-secret-value'), false);
  assert.match(issue.body, /rotate it/);
});

test('PR gate fails closed on unsupported tests or absent independent review', () => {
  assert.equal(safetyGate({ testResult: { status: 'unsupported' }, review: { approved: true } }).approved, false);
  assert.equal(safetyGate({ testResult: { status: 'passed' }, review: null }).approved, false);
  assert.equal(safetyGate({ testResult: { status: 'passed' }, review: { approved: true } }).approved, true);
});

test('test runner never executes repository tests without the isolated executor', async () => {
  const files = [{ relPath: 'test/a.test.js', content: 'process.exit(1)' }];
  assert.equal(findNodeTests(files).length, 1);
  const result = await runTests({ files, patch: { path: 'src/a.js', after: 'x' } });
  assert.equal(result.status, 'unsupported');
});

test('test executor requires a token and HTTPS endpoint', () => {
  assert.throws(() => createTestExecutor({ WARDEN_TEST_EXECUTOR_URL: 'https://runner.example' }), /required/);
  assert.throws(() => createTestExecutor({ WARDEN_TEST_EXECUTOR_URL: 'http://runner.example', WARDEN_TEST_EXECUTOR_TOKEN: 't' }), /HTTPS/);
  assert.ok(createTestExecutor({ WARDEN_TEST_EXECUTOR_URL: 'https://runner.example', WARDEN_TEST_EXECUTOR_TOKEN: 't' }));
});

test('model adapters do not send API keys to non-TLS remote endpoints', async () => {
  const provider = createProvider({
    WARDEN_MODEL_PROVIDER: 'openai-compatible', WARDEN_MODEL_API_KEY: 'secret',
    WARDEN_MODEL_NAME: 'model', WARDEN_MODEL_BASE_URL: 'http://model.example/v1'
  });
  await assert.rejects(provider.complete({ system: 's', prompt: 'p' }), /HTTPS/);
});
