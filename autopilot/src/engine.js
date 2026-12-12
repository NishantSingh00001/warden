'use strict';

const { runChecks } = require('./detect');
const { planFinding } = require('./planner');
const { createProvider } = require('./providers');
const { generatePatch } = require('./patching');
const { runTests, safetyGate, createTestExecutor } = require('./test-runner');
const { reviewPatch } = require('./review');

function markerFor(finding) {
  return '<!-- warden-autopilot:' + finding.check + ':' + finding.file.replace(/[^a-zA-Z0-9._/-]/g, '_') + ' -->';
}

function safePath(value) {
  return String(value || 'unknown').replace(/[\r\n`<>]/g, '_').slice(0, 240);
}

function issueFor(finding, plan) {
  return {
    title: '[Warden] ' + finding.check + ' in ' + safePath(finding.file),
    body: [
      markerFor(finding),
      'Warden Autopilot detected a potential security issue in an explicitly opted-in repository.',
      '',
      '- Check: `' + finding.check + '`',
      '- File: `' + safePath(finding.file) + '`',
      '- Line: `' + (Number.isInteger(finding.line) ? finding.line : 'unknown') + '`',
      '- Action: issue only',
      '- Reason: ' + plan.reason,
      '',
      'Review the finding manually before changing code. Warden uses heuristic pattern checks and can produce false positives.'
    ].join('\n')
  };
}

async function processRepository({ github, owner, repo, installationId, ref, env = process.env, executor }) {
  const requestedBranch = ref ? ref.replace(/^refs\/heads\//, '') : undefined;
  const { files, meta } = await github.fetchRepository(owner, repo, installationId, requestedBranch);
  if (requestedBranch && requestedBranch !== meta.defaultBranch) return { status: 'non-default-branch', repo: owner + '/' + repo };
  const result = runChecks(files);
  if (!result.config.valid) return { status: 'invalid-config', repo: owner + '/' + repo };
  if (result.config.enabled !== true) return { status: 'not-opted-in', repo: owner + '/' + repo };
  const priorIssues = await github.listExistingIssues(owner, repo, installationId);
  const existing = new Set((priorIssues || []).map((issue) => issue.body || ''));
  const provider = createProvider(env);
  executor = executor || createTestExecutor(env);
  const reviewerEnv = {
    ...env,
    WARDEN_MODEL_PROVIDER: env.WARDEN_REVIEW_MODEL_PROVIDER,
    WARDEN_MODEL_API_KEY: env.WARDEN_REVIEW_MODEL_API_KEY,
    WARDEN_MODEL_NAME: env.WARDEN_REVIEW_MODEL_NAME,
    WARDEN_MODEL_BASE_URL: env.WARDEN_REVIEW_MODEL_BASE_URL
  };
  const reviewerProvider = createProvider(reviewerEnv);
  let created = 0;
  let duplicates = 0;
  let patchCandidates = 0;
  for (const finding of result.findings) {
    const plan = planFinding(finding);
    if (plan.action === 'patch-candidate') {
      patchCandidates += 1;
      const generated = await generatePatch({ finding, files, provider });
      let pullRequestCreated = false;
      let blockedReason = generated.reason;
      if (generated.ok) {
        const testResult = await runTests({ executor, files, patch: generated.patch });
        const patchedFiles = files.map((file) => file.relPath === generated.patch.path ? { ...file, content: generated.patch.after } : file);
        const remaining = runChecks(patchedFiles).findings.some((item) => item.check === finding.check && item.file === finding.file);
        if (remaining) blockedReason = 'The deterministic Warden check still reports this finding after the proposed change.';
        const reviewIsDistinct = reviewerProvider && (reviewerProvider.name !== provider?.name || reviewerProvider.model !== provider?.model);
        const review = testResult.status === 'passed' && reviewIsDistinct && !remaining
          ? await reviewPatch({ finding, patch: generated.patch, provider: reviewerProvider })
          : null;
        const gate = safetyGate({ testResult, review });
        if (gate.approved) {
          const branchName = 'warden-autopilot/' + finding.check + '-' + meta.headSha.slice(0, 8);
          const existingPullRequest = await github.findPullRequestByHead(owner, repo, installationId, branchName);
          if (existingPullRequest) {
            pullRequestCreated = true;
          } else {
            try {
              await github.createPatchPullRequest({
                owner, repo, installationId, baseSha: meta.headSha, baseBranch: meta.defaultBranch,
                filePath: generated.patch.path, content: generated.patch.after,
                check: finding.check, summary: generated.summary
              });
              pullRequestCreated = true;
            } catch {
              blockedReason = 'GitHub could not create the remediation pull request.';
            }
          }
        } else {
          blockedReason = gate.reason;
        }
      }
      if (pullRequestCreated) continue;
      plan.reason = blockedReason || (reviewerProvider ? 'Patch did not pass the test and separate review gates.' : 'A distinct review provider is not configured; no pull request was created.');
    }
    const issue = issueFor(finding, plan);
    const marker = markerFor(finding);
    if (existing.some((body) => body.includes(marker))) {
      duplicates += 1;
      continue;
    }
    await github.createIssue(owner, repo, installationId, issue);
    existing.add(issue.body);
    created += 1;
  }
  return { status: 'processed', repo: owner + '/' + repo, headSha: meta.headSha, findings: result.findings.length, issuesCreated: created, duplicates, patchCandidates };
}

module.exports = { processRepository, issueFor, markerFor };
