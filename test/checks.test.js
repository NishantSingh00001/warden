'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

const { scanSecrets } = require('../src/checks/secrets');
const { scanDataAccess } = require('../src/checks/dataAccess');
const { scanUploads } = require('../src/checks/uploads');
const { scanPaidFeatures } = require('../src/checks/paidFeatures');
const { scanAiEndpoints } = require('../src/checks/aiEndpoints');

function file(relPath, content) {
  return { absPath: `/fake/${relPath}`, relPath, content };
}

test('scanSecrets: flags a hardcoded Stripe live key in frontend code as high', () => {
  const findings = scanSecrets([file('src/App.jsx', `const key = "sk_live_${'a'.repeat(24)}";`)]);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].severity, 'high');
  assert.equal(findings[0].check, 'secrets-in-frontend-code');
});

test('scanSecrets: does not flag placeholder values', () => {
  const findings = scanSecrets([file('src/App.jsx', `const apiKey = "your-api-key-here-xxxxxxxxxxxxxxxxxxxx";`)]);
  assert.equal(findings.length, 0);
});

test('scanSecrets: does not flag process.env usage', () => {
  const findings = scanSecrets([file('src/App.jsx', `const apiKey = process.env.OPENAI_KEY;`)]);
  assert.equal(findings.length, 0);
});

test('scanSecrets: downgrades severity for backend-path files', () => {
  const findings = scanSecrets([file('server/config.js', `const key = "sk_live_${'b'.repeat(24)}";`)]);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].severity, 'medium');
});

test('scanDataAccess: flags direct Supabase client use with no rules evidence', () => {
  const files = [
    file('src/lib/db.js', `import { createClient } from '@supabase/supabase-js';\nconst supabase = createClient("https://x.supabase.co", key);`)
  ];
  const findings = scanDataAccess(files);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].check, 'data-access-without-rules');
});

test('scanDataAccess: stays quiet when RLS evidence exists', () => {
  const files = [
    file('src/lib/db.js', `createClient("https://x.supabase.co", key);`),
    file('supabase/migrations/001_rls.sql', `alter table notes enable row level security; create policy on notes ...`)
  ];
  assert.equal(scanDataAccess(files).length, 0);
});

test('scanUploads: flags multer with no size limit', () => {
  const findings = scanUploads([file('server/upload.js', `const upload = multer({ dest: 'uploads/' });`)]);
  assert.equal(findings.length, 1);
});

test('scanUploads: stays quiet when limits are configured', () => {
  const findings = scanUploads([file('server/upload.js', `const upload = multer({ dest: 'uploads/', limits: { fileSize: 5_000_000 } });`)]);
  assert.equal(findings.length, 0);
});

test('scanPaidFeatures: flags a pro-gate flag read from localStorage', () => {
  const findings = scanPaidFeatures([file('src/hooks/usePro.js', `const isPro = localStorage.getItem("isPro") === "true";`)]);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].severity, 'high');
});

test('scanPaidFeatures: stays quiet with no gating keys', () => {
  const findings = scanPaidFeatures([file('src/hooks/useTheme.js', `const theme = localStorage.getItem("theme");`)]);
  assert.equal(findings.length, 0);
});

test('scanPaidFeatures: regression — does not flag "provider" as containing "pro"', () => {
  // Real false positive found dogfooding against grimoire: grimoire_provider is an
  // AI-provider selector, not a paid-feature gate, but the old substring regex matched "pro".
  const findings = scanPaidFeatures([file('js/providers.js', `localStorage.getItem("grimoire_provider")`)]);
  assert.equal(findings.length, 0);
});

test('scanPaidFeatures: does not flag other short-keyword lookalikes (process, project, property, unpaid)', () => {
  const content = [
    `localStorage.getItem("processId")`,
    `localStorage.getItem("project_name")`,
    `localStorage.getItem("propertyList")`,
    `localStorage.getItem("unpaidCount")`,
  ].join('\n');
  const findings = scanPaidFeatures([file('src/app.js', content)]);
  assert.equal(findings.length, 0);
});

test('scanPaidFeatures: still flags camelCase/snake_case gate keys', () => {
  const content = [
    `localStorage.getItem("isPro")`,
    `localStorage.getItem("user_plan_type")`,
    `localStorage.getItem("PRO_FLAG")`,
    `localStorage.getItem("featureUnlocked")`,
    `localStorage.getItem("subscriptionActive")`,
  ].join('\n');
  const findings = scanPaidFeatures([file('src/app.js', content)]);
  assert.equal(findings.length, 5);
});

test('scanAiEndpoints: flags an uncapped backend route calling OpenAI', () => {
  const findings = scanAiEndpoints([
    file('api/chat.js', `export default async function handler(req, res) {\n  const r = await fetch("https://api.openai.com/v1/chat/completions", {});\n  res.json(await r.json());\n}`)
  ]);
  assert.equal(findings.length, 1);
});

test('scanAiEndpoints: stays quiet when a guard is present', () => {
  const findings = scanAiEndpoints([
    file('api/chat.js', `export default async function handler(req, res) {\n  await requireAuth(req);\n  await rateLimit(req);\n  const r = await fetch("https://api.openai.com/v1/chat/completions", {});\n  res.json(await r.json());\n}`)
  ]);
  assert.equal(findings.length, 0);
});

test('scanAiEndpoints: stays quiet for BYOK patterns', () => {
  const findings = scanAiEndpoints([
    file('api/chat.js', `export default async function handler(req, res) {\n  const userApiKey = req.body.apiKey;\n  const r = await fetch("https://api.openai.com/v1/chat/completions", { headers: { Authorization: \`Bearer \${userApiKey}\` } });\n  res.json(await r.json());\n}`)
  ]);
  assert.equal(findings.length, 0);
});

test('scanAiEndpoints: ignores frontend-path files entirely', () => {
  const findings = scanAiEndpoints([
    file('src/components/Chat.jsx', `fetch("https://api.openai.com/v1/chat/completions")`)
  ]);
  assert.equal(findings.length, 0);
});
