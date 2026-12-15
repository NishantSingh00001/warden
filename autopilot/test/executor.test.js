'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { safePath, commandFor, runSnapshot } = require('../executor/runner');
const { authorized } = require('../executor/server');

test('executor rejects traversal, arbitrary commands and missing authentication', async () => {
  assert.equal(safePath('../secret'), false);
  assert.equal(safePath('/etc/passwd'), false);
  assert.equal(safePath('test/example.test.js'), true);
  assert.equal(commandFor({ command: ['sh', '-c', 'anything'] }), null);
  assert.equal(authorized('Bearer wrong', 'expected'), false);
  assert.equal(authorized('Bearer expected', 'expected'), true);
  assert.equal((await runSnapshot({ files: [{ relPath: '../escape', content: '' }], testPlan: { command: ['npm', 'test'] } })).status, 'failed');
});

test('executor requests a restricted container and checks the original regression', async () => {
  const calls = [];
  let runs = 0;
  const exec = async (command, args) => {
    calls.push({ command, args });
    if (args[0] === 'run' && runs++ === 0) throw Object.assign(new Error('failed'), { stdout: 'AssertionError' });
    return { stdout: 'passed' };
  };
  const result = await runSnapshot({
    files: [{ relPath: 'api/upload.js', content: 'fixed' }, { relPath: 'test/upload.test.js', content: 'test' }],
    testPlan: { command: ['node', '--test'] }, baselineOverride: { path: 'api/upload.js', content: 'old' }
  }, exec);
  assert.equal(result.status, 'passed');
  assert.equal(result.baselineStatus, 'failed');
  const run = calls.find((c) => c.args[0] === 'run');
  assert.ok(run.args.includes('--network=none'));
  assert.ok(run.args.includes('--read-only'));
  assert.ok(run.args.includes('--cap-drop=ALL'));
  assert.equal(calls.filter((c) => c.args[0] === 'rm').length, 2);
});

test('infrastructure failure is not accepted as a regression failure', async () => {
  const exec = async (_command, args) => {
    if (args[0] === 'run') throw Object.assign(new Error('Docker unavailable'), { stderr: 'Cannot connect to Docker daemon' });
    return {};
  };
  const result = await runSnapshot({ files: [{ relPath: 'a.js', content: 'new' }], testPlan: { command: ['node', '--test'] }, baselineOverride: { path: 'a.js', content: 'old' } }, exec);
  assert.equal(result.baselineStatus, 'inconclusive');
  assert.equal(result.status, 'failed');
});
