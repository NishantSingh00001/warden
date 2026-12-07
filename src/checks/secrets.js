'use strict';
const { isBackendPath } = require('../walk');

// Known high-confidence secret shapes. Each has a name and a regex.
const KNOWN_PATTERNS = [
  { name: 'AWS Access Key ID', re: /AKIA[0-9A-Z]{16}/g },
  { name: 'Google API Key', re: /AIza[0-9A-Za-z\-_]{35}/g },
  { name: 'Stripe Live Secret Key', re: /sk_live_[0-9a-zA-Z]{20,}/g },
  { name: 'Stripe Live Publishable Key (often fine, flagged for review)', re: /pk_live_[0-9a-zA-Z]{20,}/g },
  { name: 'Slack Token', re: /xox[baprs]-[0-9a-zA-Z-]{10,}/g },
  { name: 'GitHub Token', re: /gh[pousr]_[A-Za-z0-9]{36,}/g },
  { name: 'OpenAI API Key', re: /sk-[A-Za-z0-9]{20,}T3BlbkFJ[A-Za-z0-9]{20,}|sk-proj-[A-Za-z0-9_-]{20,}/g },
  { name: 'Anthropic API Key', re: /sk-ant-[A-Za-z0-9_-]{20,}/g },
  { name: 'Private Key Block', re: /-----BEGIN (RSA|EC|DSA|OPENSSH|PGP|ENCRYPTED) PRIVATE KEY-----/g },
  { name: 'Generic Bearer Token in source', re: /["']Bearer [A-Za-z0-9\-._~+/]{20,}=*["']/g }
];

// A broader, lower-confidence pattern: NAME = "long opaque string", where NAME looks secret-ish.
const ASSIGNMENT_RE = /\b([A-Za-z_][A-Za-z0-9_]*(?:api[_-]?key|secret|token|passwd|password|credential)[A-Za-z0-9_]*)\s*[:=]\s*["'`]([A-Za-z0-9_\-./+=]{16,})["'`]/gi;

// Recognizable placeholder values that should NOT be flagged.
const PLACEHOLDER_RE = /^(your[_-]?|my[_-]?|xxx|insert[_-]?|replace[_-]?|example|sample|test|dummy|placeholder|<|\$\{|process\.env)/i;

function scanSecrets(files) {
  const findings = [];
  for (const file of files) {
    const backend = isBackendPath(file.relPath);
    for (const pat of KNOWN_PATTERNS) {
      pat.re.lastIndex = 0;
      let m;
      while ((m = pat.re.exec(file.content))) {
        findings.push({
          check: 'secrets-in-frontend-code',
          severity: backend ? 'medium' : 'high',
          file: file.relPath,
          line: lineOf(file.content, m.index),
          detail: `${pat.name} found${backend ? ' (in a backend-looking path, still worth confirming it is not committed by mistake)' : ' in a file that looks like it ships to the browser'}.`
        });
      }
    }
    ASSIGNMENT_RE.lastIndex = 0;
    let m2;
    while ((m2 = ASSIGNMENT_RE.exec(file.content))) {
      const value = m2[2];
      if (PLACEHOLDER_RE.test(value)) continue;
      findings.push({
        check: 'secrets-in-frontend-code',
        severity: backend ? 'low' : 'medium',
        file: file.relPath,
        line: lineOf(file.content, m2.index),
        detail: `Variable "${m2[1]}" is assigned what looks like a real secret value inline${backend ? '' : ', in a file that looks like it ships to the browser'}. If this is a placeholder, ignore; if real, move it to an untracked .env file.`
      });
    }
  }
  return findings;
}

function lineOf(content, index) {
  let line = 1;
  for (let i = 0; i < index; i++) if (content.charCodeAt(i) === 10) line++;
  return line;
}

module.exports = { scanSecrets };
