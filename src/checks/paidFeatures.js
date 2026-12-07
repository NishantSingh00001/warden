'use strict';
const { isBackendPath } = require('../walk');

// Any localStorage.getItem/setItem call; we tokenize the key ourselves below
// rather than baking keyword matching into the regex (bare substring matching
// on e.g. "pro" false-positives on "provider", "process", "project", ...).
const KEY_CALL_RE = /localStorage\.(?:getItem|setItem)\(\s*["'`]([^"'`]+)["'`]/g;

// Short keywords: only flag on an exact token match (avoids "pro" matching inside
// "provider"/"process"/"project"/"property", "paid" inside "unpaid", etc. — "unpaid"
// is itself a reasonable key name for something unrelated to gating).
const EXACT_TOKENS = new Set(['pro', 'paid', 'plan', 'tier']);
// Longer keywords: safe to match as a substring of a token, to still catch suffixed
// variants like "licensed", "unlocked", "subscriptions".
const SUBSTRING_KEYWORDS = ['premium', 'subscription', 'license', 'unlock'];

/** Split a camelCase/snake_case/kebab-case identifier into lowercase word tokens. */
function tokenize(key) {
  const letterSegments = key.split(/[^A-Za-z]+/).filter(Boolean);
  const words = [];
  for (const seg of letterSegments) {
    const spaced = seg
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2');
    words.push(...spaced.split(' '));
  }
  return words.map((w) => w.toLowerCase()).filter(Boolean);
}

function looksLikeGateKey(key) {
  const tokens = tokenize(key);
  return tokens.some((t) => EXACT_TOKENS.has(t) || SUBSTRING_KEYWORDS.some((kw) => t.includes(kw)));
}

function scanPaidFeatures(files) {
  const findings = [];
  const backendFilesExist = files.some((f) => isBackendPath(f.relPath));
  for (const file of files) {
    if (isBackendPath(file.relPath)) continue; // we only care about the frontend gate itself
    KEY_CALL_RE.lastIndex = 0;
    let m;
    const seen = new Set();
    while ((m = KEY_CALL_RE.exec(file.content))) {
      const key = m[1];
      if (!looksLikeGateKey(key)) continue;
      if (seen.has(key)) continue;
      seen.add(key);
      findings.push({
        check: 'paid-features-unchecked-on-server',
        severity: 'high',
        file: file.relPath,
        line: lineOf(file.content, m.index),
        detail: `localStorage key "${key}" appears to gate a paid feature entirely in the browser. Anyone can set it from devtools and unlock the feature for free${backendFilesExist ? '' : ' (no server/api directory was found in this repo at all, so there is likely nothing enforcing this server-side)'}. Verify there is a server-side check (a protected API route, a webhook-verified subscription status) backing this up.`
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

module.exports = { scanPaidFeatures };
