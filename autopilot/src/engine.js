'use strict';

const { runChecks } = require('./detect');
const { planFinding } = require('./planner');
const { createProvider } = require('./providers');
const { generatePatch, generateRegressionTest, generateIssueProposal } = require('./patching');
const { runTests, safetyGate, createTestExecutor, detectTestPlan } = require('./test-runner');
const { reviewPatch } = require('./review');
const { generateHardeningChanges } = require('./hardening-kit');
const { branchNameFor } = require('./github-app');

function markerFor(finding) {
  return '<!-- warden-autopilot:' + finding.check + ':' + finding.file.replace(/[^a-zA-Z0-9._/-]/g, '_') + ' -->';
}

function safePath(value) {
  return String(value || 'unknown').replace(/[\r\n`<>]/g, '_').slice(0, 240);
}

function redactPatch(value) {
  return String(value)
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[REDACTED PRIVATE KEY]')
    .replace(/\b(?:sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{30,})\b/g, '[REDACTED TOKEN]')
    .replace(/((?:api[_-]?key|secret|token|password)\s*[:=]\s*['"])[^'"]{8,}(['"])/ig, '$1[REDACTED]$2');
}

function issueFor(finding, plan, proposedPatch = null) {
  const safeFile = safePath(finding.file);
  const body = [
      markerFor(finding),
      'Warden Autopilot detected a potential security issue in an explicitly opted-in repository.',
      '',
      '- Check: `' + finding.check + '`',
      '- File: `' + safeFile + '`',
      '- Line: `' + (Number.isInteger(finding.line) ? finding.line : 'unknown') + '`',
      '- Action: ' + (proposedPatch ? 'issue with proposed patch' : 'issue only'),
      '- Reason: ' + plan.reason,
      '',
      'Review the finding manually before changing code. Warden uses heuristic pattern checks and can produce false positives.'
    ];
  if (proposedPatch && Buffer.byteLength(proposedPatch.after, 'utf8') <= 40_000) {
    body.push('', '### Proposed file replacement', '', 'Path: `' + safePath(proposedPatch.path) + '`', '', '<details><summary>View proposed content</summary>', '', '<pre>' + redactPatch(proposedPatch.after).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') + '</pre>', '', '</details>');
  } else if (proposedPatch) {
    body.push('', 'The proposed patch was too large to include safely in this issue. Reason: ' + plan.reason);
  }
  return {
    title: '[Warden] ' + finding.check + ' in ' + safePath(finding.file),
    body: body.join('\n')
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
  const decisions = [];
  for (const finding of result.findings) {
    const plan = planFinding(finding);
    let proposedPatch = null;
    if (plan.action === 'issue' && plan.attemptPatch) {
      proposedPatch = await generateIssueProposal({ finding, files, provider });
    }
    if (plan.action === 'patch-candidate') {
      patchCandidates += 1;
      const generated = await generatePatch({ finding, files, provider });
      let pullRequestCreated = false;
      let blockedReason = generated.reason;
      if (generated.ok) {
        proposedPatch = generated.patch;
        const candidateFiles = files.map((file) => file.relPath === generated.patch.path ? { ...file, content: generated.patch.after } : file);
        const remainingFindings = runChecks(candidateFiles).findings;
        const kitChanges = await generateHardeningChanges(candidateFiles, remainingFindings, meta);
        const changes = [
          { path: generated.patch.path, before: generated.patch.before, after: generated.patch.after },
          ...kitChanges
        ];
        let regressionGenerated = false;
        let regressionError = null;
        if (!detectTestPlan(files).supported) {
          const regression = await generateRegressionTest({ finding, patch: generated.patch, files, provider });
          if (regression.ok) {
            changes.push(regression.change);
            regressionGenerated = true;
          } else regressionError = regression.reason;
        }
        const testResult = regressionError
          ? { status: 'unsupported', reason: regressionError }
          : await runTests({ executor, files, patch: generated.patch, changes, regressionGenerated });
        const patchedFiles = files.map((file) => {
          const changed = changes.find((item) => item.path === file.relPath);
          return changed ? { ...file, content: changed.after } : file;
        });
        for (const change of changes) if (!patchedFiles.some((file) => file.relPath === change.path)) {
          patchedFiles.push({ relPath: change.path, content: change.after });
        }
        const remaining = runChecks(patchedFiles).findings.some((item) => item.check === finding.check && item.file === finding.file);
        if (remaining) blockedReason = 'The deterministic Warden check still reports this finding after the proposed change.';
        const reviewIsDistinct = reviewerProvider && (reviewerProvider.name !== provider?.name || reviewerProvider.model !== provider?.model);
        const review = testResult.status === 'passed' && reviewIsDistinct && !remaining
          ? await reviewPatch({
            finding,
            patch: { ...generated.patch, additionalChanges: changes.slice(1) },
            provider: reviewerProvider
          })
          : null;
        const gate = safetyGate({ testResult, review });
        if (gate.approved) {
          const branchName = branchNameFor(finding.check, meta.headSha, generated.patch.path);
          const existingPullRequest = await github.findPullRequestByHead(owner, repo, installationId, branchName);
          if (existingPullRequest) {
            pullRequestCreated = true;
          } else {
            try {
              await github.createPatchPullRequest({
                owner, repo, installationId, baseSha: meta.headSha, baseTreeSha: meta.baseTreeSha, baseBranch: meta.defaultBranch,
                changes,
                check: finding.check, summary: generated.summary
              });
              pullRequestCreated = true;
            } catch {
              blockedReason = 'GitHub could not create the remediation pull request.';
            }
          }
        } else {
          blockedReason = testResult.reason || gate.reason;
        }
      }
      if (pullRequestCreated) {
        decisions.push({ action: 'pull request opened or deduplicated', check: finding.check, file: finding.file, reason: 'The patch passed the configured test and separate review gates.' });
        continue;
      }
      plan.reason = blockedReason || (reviewerProvider ? 'Patch did not pass the test and separate review gates.' : 'A distinct review provider is not configured; no pull request was created.');
    }
    const issue = issueFor(finding, plan, proposedPatch);
    const marker = markerFor(finding);
    if ([...existing].some((body) => body.includes(marker))) {
      duplicates += 1;
      decisions.push({ action: 'duplicate skipped', check: finding.check, file: finding.file, reason: 'A prior Warden issue already tracks this check and file.' });
      continue;
    }
    await github.createIssue(owner, repo, installationId, issue);
    existing.add(issue.body);
    created += 1;
    decisions.push({ action: 'issue filed', check: finding.check, file: finding.file, reason: plan.reason });
  }
  let auditLog = 'recorded';
  try {
    await github.createAuditCheckRun(owner, repo, installationId, meta.headSha, decisions);
  } catch {
    auditLog = 'failed';
  }
  return { status: 'processed', repo: owner + '/' + repo, headSha: meta.headSha, findings: result.findings.length, issuesCreated: created, duplicates, patchCandidates, auditLog };
}

module.exports = { processRepository, issueFor, markerFor };
