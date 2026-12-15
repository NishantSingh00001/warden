'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { processRepository } = require('../src/engine');

function fixture() {
  const calls = { pulls: [], issues: [], audits: [] };
  const github = {
    async fetchRepository() {
      return {
        files: [
          { relPath: '.warden-autopilot.json', content: '{"enabled":true,"enabledChecks":["unlimited-uploads"]}' },
          { relPath: 'api/upload.js', content: 'const upload = multer();' },
          { relPath: 'test/upload.test.js', content: 'test("upload", () => {});' }
        ],
        meta: { owner: 'acme', repo: 'demo', defaultBranch: 'main', headSha: 'abcdef0123456789', baseTreeSha: 'tree-sha' }
      };
    },
    async listExistingIssues() { return []; },
    async findPullRequestByHead() { return null; },
    async createPatchPullRequest(data) { calls.pulls.push(data); },
    async createIssue(_owner, _repo, _id, issue) { calls.issues.push(issue); },
    async createAuditCheckRun(_owner, _repo, _id, _sha, decisions) { calls.audits.push(decisions); }
  };
  const env = {
    WARDEN_MODEL_PROVIDER: 'openai-compatible', WARDEN_MODEL_NAME: 'patch-model', WARDEN_MODEL_API_KEY: 'test',
    WARDEN_REVIEW_MODEL_PROVIDER: 'openai-compatible', WARDEN_REVIEW_MODEL_NAME: 'review-model', WARDEN_REVIEW_MODEL_API_KEY: 'test'
  };
  return { calls, github, env };
}

function mockModels(t) {
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const request = JSON.parse(options.body);
    const content = request.model === 'review-model'
      ? { approved: true, reason: 'Focused limit with hardening changes.' }
      : { path: 'api/upload.js', content: 'const upload = multer({ limits: { fileSize: 1024 } });', summary: 'Cap uploads' };
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }), { status: 200 });
  });
}

test('pipeline opens a PR only after the patch, tests and separate review pass', async (t) => {
  mockModels(t);
  const { calls, github, env } = fixture();
  const result = await processRepository({ github, owner: 'acme', repo: 'demo', installationId: 1, env, executor: { run: async () => ({ status: 'passed' }) } });
  assert.equal(result.auditLog, 'recorded');
  assert.equal(calls.pulls.length, 1);
  assert.ok(calls.pulls[0].changes.some((change) => change.path === 'SECURITY_REVIEW.md'));
  assert.equal(calls.issues.length, 0);
  assert.match(calls.audits[0][0].action, /pull request/);
});

test('failed tests produce an issue with a proposed patch and no PR', async (t) => {
  mockModels(t);
  const { calls, github, env } = fixture();
  const result = await processRepository({ github, owner: 'acme', repo: 'demo', installationId: 1, env, executor: { run: async () => ({ status: 'failed' }) } });
  assert.equal(result.issuesCreated, 1);
  assert.equal(calls.pulls.length, 0);
  assert.match(calls.issues[0].body, /Proposed file replacement/);
  assert.match(calls.audits[0][0].action, /issue filed/);
});
