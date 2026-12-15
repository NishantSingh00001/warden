'use strict';

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const execFileAsync = promisify(execFile);

function safePath(value) {
  return typeof value === 'string' && value.length < 240 && !value.includes('\\') && !value.includes('\0') &&
    value.split('/').every((part) => part && part !== '.' && part !== '..' && /^[a-zA-Z0-9_.@+ -]+$/.test(part));
}

function commandFor(plan) {
  const command = Array.isArray(plan?.command) ? plan.command.join(' ') : '';
  if (['npm test', 'node --test'].includes(command)) return { image: 'node:22-alpine', args: plan.command };
  if (['python -m unittest discover -s tests', 'python -m unittest', 'python -m pytest'].includes(command)) {
    return { image: 'python:3.12-alpine', args: plan.command };
  }
  return null;
}

async function executeSnapshot(files, command, baselineOverride, exec = execFileAsync) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'warden-executor-'));
  const name = 'warden-test-' + crypto.randomBytes(10).toString('hex');
  try {
    await fs.chmod(root, 0o755);
    for (const file of files) {
      const target = path.join(root, ...file.relPath.split('/'));
      await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o755 });
      const content = baselineOverride?.path === file.relPath ? baselineOverride.content : file.content;
      await fs.writeFile(target, content, { mode: 0o644 });
    }
    const args = [
      'run', '--rm', '--pull=never', '--name', name, '--network=none', '--read-only',
      '--cap-drop=ALL', '--security-opt=no-new-privileges', '--pids-limit=128', '--memory=512m', '--cpus=1',
      '--user=65534:65534', '--env', 'HOME=/tmp', '--env', 'npm_config_cache=/tmp/npm-cache',
      '--tmpfs', '/workspace:rw,nosuid,nodev,size=128m,mode=1777',
      '--tmpfs', '/tmp:rw,nosuid,nodev,size=64m,mode=1777', '--mount', 'type=bind,source=' + root + ',target=/input,readonly',
      '--entrypoint', '/bin/sh', command.image, '-c', 'cp -R /input/. /workspace/ && cd /workspace && exec "$@"', 'sh', ...command.args
    ];
    try {
      const result = await exec('docker', args, { timeout: 60_000, maxBuffer: 256 * 1024, env: { PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin', HOME: process.env.HOME || os.homedir() } });
      return { status: 'passed', output: String(result.stdout || '').slice(-8000) };
    } catch (error) {
      return { status: 'failed', output: String(error.stdout || '') .concat(String(error.stderr || '')).slice(-8000) };
    } finally {
      await exec('docker', ['rm', '-f', name], { timeout: 10_000 }).catch(() => {});
    }
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
}

async function runSnapshot(payload, exec = execFileAsync) {
  const files = payload?.files;
  const command = commandFor(payload?.testPlan);
  if (!command || !Array.isArray(files) || !files.length || files.length > 500 ||
    files.some((file) => !safePath(file?.relPath) || typeof file.content !== 'string') ||
    new Set(files.map((file) => file.relPath)).size !== files.length) {
    return { status: 'failed', summary: 'Invalid snapshot or unsupported test command.' };
  }
  const baseline = payload.baselineOverride;
  if (baseline && (!safePath(baseline.path) || typeof baseline.content !== 'string' || !files.some((f) => f.relPath === baseline.path))) {
    return { status: 'failed', summary: 'Invalid baseline override.' };
  }
  let baselineStatus;
  if (baseline) {
    const original = await executeSnapshot(files, command, baseline, exec);
    // An infrastructure error must never count as a successful regression test.
    baselineStatus = original.status === 'failed' && /(?:ERR_ASSERTION|AssertionError|FAILED \(failures=|AssertionError:)/.test(original.output) ? 'failed' : 'inconclusive';
  }
  const patched = await executeSnapshot(files, command, null, exec);
  return { status: patched.status, baselineStatus, summary: patched.status === 'passed' ? 'Tests passed in an isolated container.' : 'Tests failed or the container could not run.' };
}

module.exports = { safePath, commandFor, runSnapshot };
