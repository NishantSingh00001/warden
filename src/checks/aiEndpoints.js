'use strict';
const { isBackendPath } = require('../walk');

const AI_PROVIDER_RE = /(generativelanguage\.googleapis\.com|api\.openai\.com|api\.anthropic\.com|api\.groq\.com|api\.mistral\.ai|openrouter\.ai\/api)/i;
const GUARD_HINT_RE = /\b(rateLimit|rate-limit|ratelimit|requireAuth|authenticate|verifyToken|getSession|getServerSession|auth\(\)|apiKey\s*!==|checkAuth|withAuth)\b/i;
const BYOK_HINT_RE = /\b(req\.body\.(apiKey|api_key)|request\.(apiKey|api_key)|userApiKey|user_api_key|byok|bring[- ]your[- ]own[- ]key)\b/i;

function scanAiEndpoints(files) {
  const findings = [];
  for (const file of files) {
    if (!AI_PROVIDER_RE.test(file.content)) continue;
    const inBackend = isBackendPath(file.relPath);
    if (!inBackend) continue; // a direct client-side call with a user-pasted key (BYOK) is a different, legitimate pattern
    if (GUARD_HINT_RE.test(file.content)) continue;
    if (BYOK_HINT_RE.test(file.content)) continue; // server route that just forwards the caller's own key, not an uncapped shared endpoint
    const idx = file.content.search(AI_PROVIDER_RE);
    findings.push({
      check: 'uncapped-ai-endpoint',
      severity: 'high',
      file: file.relPath,
      line: lineOf(file.content, idx),
      detail: 'A server route calls an AI provider with no auth/rate-limit keyword found in the same file. If this route uses a key held by your server (not one the caller supplies), anyone who finds the endpoint can run up your bill. Add auth and a rate limit, or confirm the key is the caller’s own (bring-your-own-key).'
    });
  }
  return findings;
}

function lineOf(content, index) {
  if (index < 0) return 1;
  let line = 1;
  for (let i = 0; i < index; i++) if (content.charCodeAt(i) === 10) line++;
  return line;
}

module.exports = { scanAiEndpoints };
