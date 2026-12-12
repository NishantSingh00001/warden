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
    async run({ files, testPaths }) {
      const body = JSON.stringify({ files: files.map(({ relPath, content }) => ({ relPath, content })), testPaths });
      if (Buffer.byteLength(body, 'utf8') > 10 * 1024 * 1024) return { status: 'unsupported', summary: 'Executor payload exceeds 10 MB.' };
      const response = await fetchImpl(url, {
        method: 'POST',
        headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
        body,
        signal: AbortSignal.timeout(120_000)
      });
      if (!response.ok) throw new Error('executor request failed');
      const data = await response.json();
      return { status: data.status, summary: String(data.summary || '').slice(-8000) };
    }
  };
}

function findNodeTests(files) {
  return files.filter((file) =>
    /(^|\/)(test|tests|__tests__)\//i.test(file.relPath) ||
    /\.(test|spec)\.(js|cjs|mjs)$/i.test(file.relPath)
  ).filter((file) => /\.(js|cjs|mjs)$/i.test(file.relPath));
}

async function runTests({ executor, files, patch }) {
  const changedFiles = files.map((file) => file.relPath === patch.path
    ? { ...file, content: patch.after }
    : file);
  const tests = findNodeTests(changedFiles);
  if (!tests.length) return { status: 'unsupported', reason: 'No Node.js tests were found.' };
  if (!executor) return { status: 'unsupported', reason: 'A separately isolated test executor is not configured.' };
  try {
    const result = await executor.run({ files: changedFiles, testPaths: tests.map((test) => test.relPath) });
    if (!['passed', 'failed'].includes(result?.status)) return { status: 'unsupported', reason: 'Test executor returned an invalid result.' };
    return { status: result.status, summary: String(result.summary || '').slice(-8000), tests: tests.length };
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

module.exports = { runTests, findNodeTests, safetyGate, createTestExecutor };
