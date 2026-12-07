'use strict';
const { isBackendPath } = require('../walk');

const CLIENT_SDK_RE = /\b(createClient\s*\(\s*["'`]?https?:\/\/[^)]*supabase|initializeApp\s*\(\s*\{[^}]*apiKey|getFirestore\s*\(|collection\s*\(\s*(db|firestore)\s*,)/i;
const RULES_FILE_HINTS = /(firestore\.rules|storage\.rules|supabase[\\/].*\.sql|rls|row[- ]level security|policy\s+on\s+)/i;

function scanDataAccess(files) {
  const findings = [];
  let anyClientSdkUse = null;
  let anyRulesEvidence = false;

  for (const file of files) {
    if (RULES_FILE_HINTS.test(file.relPath) || RULES_FILE_HINTS.test(file.content)) {
      anyRulesEvidence = true;
    }
    if (!isBackendPath(file.relPath) && CLIENT_SDK_RE.test(file.content)) {
      anyClientSdkUse = file.relPath;
    }
  }

  if (anyClientSdkUse && !anyRulesEvidence) {
    findings.push({
      check: 'data-access-without-rules',
      severity: 'medium',
      file: anyClientSdkUse,
      line: 1,
      detail: 'A database client SDK (Supabase/Firebase-style) is used directly from frontend code, but no row-level-security policy, firestore.rules, or storage.rules file was found anywhere in the repo. Without server-side rules, any visitor with the public client key can potentially read or write any row. Confirm access rules are actually configured on the provider’s dashboard even if not checked into this repo.'
    });
  }
  return findings;
}

module.exports = { scanDataAccess };
