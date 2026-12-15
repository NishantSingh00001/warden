'use strict';

function createTestExecutor(env = process.env, fetchImpl = fetch) {
  const endpoint = env.WARDEN_TEST_EXECUTOR_URL;
  const token = env.WARDEN_TEST_EXECUTOR_TOKEN;
  if (!endpoint && !token) return null;
  if (!endpoint || !token) throw new Error('Both test executor URL and token are required.');
  let url;
  try { url = new URL(endpoint); } catch { throw new Error('Test executor URL is invalid.'); }
  if (url.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
    throw new Error('Test executor must use HTTPS except on localhost.');
  }
  return {
    async run({ files, testPlan, baselineOverride }) {
      const body = JSON.stringify({ files: files.map(({ relPath, content }) => ({ relPath, content })), testPlan, baselineOverride });
      if (Buffer.byteLength(body, 'utf8') > 10 * 1024 * 1024) return { status: 'unsupported', summary: 'Executor payload exceeds 10 MB.' };
      const response = await fetchImpl(url, {
        method: 'POST',
        headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
        body,
        signal: AbortSignal.timeout(180_000)
      });
      if (!response.ok) throw new Error('executor request failed');
      const data = await response.json();
      return { status: data.status, baselineStatus: data.baselineStatus, summary: String(data.summary || '').slice(-8000) };
    }
  };
}

function findNodeTests(files) {
  return files.filter((file) =>
    /(^|\/)(test|tests|__tests__)\//i.test(file.relPath) ||
    /\.(test|spec)\.(js|cjs|mjs)$/i.test(file.relPath)
  ).filter((file) => /\.(js|cjs|mjs)$/i.test(file.relPath));
}

function detectTestPlan(files) {
  const byPath = new Map(files.map((file) => [file.relPath, file.content]));
  const ciConfigs = files.filter((file) => /^(\.github\/workflows\/[^/]+\.ya?ml|\.gitlab-ci\.ya?ml|Jenkinsfile|azure-pipelines\.ya?ml)$/i.test(file.relPath));
  const ciCommands = [];
  const candidates = [
    [/\bnpm\s+(?:run\s+)?test\b/, ['npm', 'test']],
    [/\bpnpm\s+(?:run\s+)?test\b/, ['pnpm', 'test']],
    [/\byarn\s+test\b/, ['yarn', 'test']],
    [/\bpytest\b/, ['python', '-m', 'pytest']],
    [/\bpython(?:3)?\s+-m\s+unittest\b/, ['python', '-m', 'unittest']],
    [/\bgo\s+test\b/, ['go', 'test', './...']],
    [/\bcargo\s+test\b/, ['cargo', 'test']]
  ];
  for (const config of ciConfigs) for (const [pattern, command] of candidates) {
    if (pattern.test(config.content)) ciCommands.push({ command, source: config.relPath });
  }

  const packageJson = byPath.get('package.json');
  if (packageJson) {
    try {
      const pkg = JSON.parse(packageJson);
      if (typeof pkg.scripts?.test === 'string' && pkg.scripts.test.trim()) {
        const manager = typeof pkg.packageManager === 'string' ? pkg.packageManager.split('@')[0]
          : byPath.has('pnpm-lock.yaml') ? 'pnpm' : byPath.has('yarn.lock') ? 'yarn' : 'npm';
        return { supported: true, ecosystem: 'node', command: [manager, 'test'], testPaths: findNodeTests(files).map((f) => f.relPath), ciConfigs: ciConfigs.map((f) => f.relPath), declaredBy: 'package.json' };
      }
    } catch { return { supported: false, reason: 'package.json is invalid JSON.' }; }
  }
  const nodeTests = findNodeTests(files);
  if (nodeTests.length) return { supported: true, ecosystem: 'node', command: ['node', '--test'], testPaths: nodeTests.map((f) => f.relPath), ciConfigs: ciConfigs.map((f) => f.relPath), declaredBy: 'Node.js test files' };
  const pythonTests = files.filter((f) => /(^|\/)(test_[^/]+\.py|[^/]+_test\.py)$/i.test(f.relPath));
  if (pythonTests.length) {
    const generated = pythonTests.some((f) => /test_warden_autopilot_[a-z_]+\.py$/i.test(f.relPath));
    const command = generated ? ['python', '-m', 'unittest', 'discover', '-s', 'tests'] : ['python', '-m', 'pytest'];
    return { supported: true, ecosystem: 'python', command, testPaths: pythonTests.map((f) => f.relPath), ciConfigs: ciConfigs.map((f) => f.relPath), declaredBy: 'Python test files' };
  }
  if (ciCommands.length) return { supported: true, ecosystem: 'detected-ci', ...ciCommands[0], testPaths: [], ciConfigs: ciConfigs.map((f) => f.relPath), declaredBy: ciCommands[0].source };
  return { supported: false, reason: 'No supported test runner or CI test command was detected.' };
}

async function runTests({ executor, files, patch, changes = [], regressionGenerated = false }) {
  const updates = changes.length ? changes : (patch ? [{ path: patch.path, after: patch.after }] : []);
  const updateByPath = new Map(updates.map((change) => [change.path, change.after]));
  const seen = new Set();
  const changedFiles = files.map((file) => {
    if (!updateByPath.has(file.relPath)) return file;
    seen.add(file.relPath);
    return { ...file, content: updateByPath.get(file.relPath) };
  });
  for (const change of updates) if (!seen.has(change.path)) changedFiles.push({ relPath: change.path, content: change.after });
  const plan = detectTestPlan(changedFiles);
  if (!plan.supported) return { status: 'unsupported', reason: plan.reason };
  if (!executor) return { status: 'unsupported', reason: 'A separately isolated test executor is not configured.' };
  try {
    const baselineOverride = regressionGenerated && patch ? { path: patch.path, content: patch.before } : undefined;
    const result = await executor.run({ files: changedFiles, testPlan: plan, baselineOverride });
    if (!['passed', 'failed'].includes(result?.status)) return { status: 'unsupported', reason: 'Test executor returned an invalid result.' };
    if (baselineOverride && result.baselineStatus !== 'failed') return { status: 'failed', reason: 'Generated regression test did not fail on the original code.' };
    return { status: result.status, summary: String(result.summary || '').slice(-8000), testPlan: plan };
  } catch {
    return { status: 'failed', summary: 'Isolated test executor failed.' };
  }
}

function safetyGate({ testResult, review }) {
  if (!testResult || testResult.status !== 'passed') {
    return { approved: false, reason: 'Test gate failed or no supported test suite is available.' };
  }
  if (!review || review.approved !== true) {
    return { approved: false, reason: 'Independent review did not approve the patch.' };
  }
  return { approved: true, reason: 'Tests passed and independent review approved.' };
}

module.exports = { runTests, findNodeTests, detectTestPlan, safetyGate, createTestExecutor };
