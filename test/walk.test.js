'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { walkTextFiles, isBackendPath } = require('../src/walk');

function mktemp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'warden-walk-'));
}

test('walkTextFiles: skips node_modules and binary-looking files', () => {
  const dir = mktemp();
  fs.mkdirSync(path.join(dir, 'node_modules', 'left-pad'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'node_modules', 'left-pad', 'index.js'), 'module.exports = {};');
  fs.writeFileSync(path.join(dir, 'app.js'), 'console.log(1);');
  fs.writeFileSync(path.join(dir, 'logo.png'), Buffer.from([0xff, 0xd8, 0xff]));
  fs.writeFileSync(path.join(dir, 'binary.dat'), Buffer.from([0x00, 0x01, 0x02]));

  const files = [...walkTextFiles(dir)].map((f) => f.relPath).sort();
  assert.deepEqual(files, ['app.js']);
});

test('walkTextFiles: skips files over the size cap', () => {
  const dir = mktemp();
  const big = 'a'.repeat(2 * 1024 * 1024 + 10);
  fs.writeFileSync(path.join(dir, 'huge.js'), big);
  fs.writeFileSync(path.join(dir, 'small.js'), 'ok');
  const files = [...walkTextFiles(dir)].map((f) => f.relPath);
  assert.deepEqual(files, ['small.js']);
});

test('isBackendPath: recognizes common backend path shapes', () => {
  assert.equal(isBackendPath('api/chat.js'), true);
  assert.equal(isBackendPath('netlify/functions/hook.js'), true);
  assert.equal(isBackendPath('pages/api/webhook.ts'), true);
  assert.equal(isBackendPath('server/index.js'), true);
  assert.equal(isBackendPath('src/components/App.jsx'), false);
});
