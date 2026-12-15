'use strict';

const ISSUE_ONLY = Object.freeze({
  'secrets-in-frontend-code': 'Removing a leaked credential does not revoke it; the owner must rotate it.',
  'data-access-without-rules': 'A safe policy depends on the actual schema, intended users, and data ownership.',
  'paid-features-unchecked-on-server': 'A correct server-side entitlement check depends on the app’s billing and authorization design.'
});

function planFinding(finding) {
  const reason = ISSUE_ONLY[finding.check];
  if (reason) return { action: 'issue', reason, attemptPatch: finding.check !== 'secrets-in-frontend-code' };
  if (finding.check === 'unlimited-uploads' || finding.check === 'uncapped-ai-endpoint') {
    return {
      action: 'patch-candidate',
      reason: 'A same-file remediation can be evaluated against the original finding, tests, and an independent review.',
      attemptPatch: true
    };
  }
  return { action: 'issue', reason: 'No v1 strategy is defined for this finding.', attemptPatch: false };
}

module.exports = { planFinding };
