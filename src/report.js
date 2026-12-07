'use strict';

const SEVERITY_ORDER = { high: 0, medium: 1, low: 2 };
const SEVERITY_LABEL = { high: 'HIGH', medium: 'MED ', low: 'LOW ' };

function sortFindings(findings) {
  return [...findings].sort((a, b) => {
    const s = SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity];
    if (s !== 0) return s;
    return a.file.localeCompare(b.file) || a.line - b.line;
  });
}

function toConsole(findings, meta) {
  const sorted = sortFindings(findings);
  const lines = [];
  lines.push(`Warden audit of ${meta.target}`);
  lines.push(`Checked ${meta.fileCount} files across the 5 vibe-code mistakes.\n`);

  if (!sorted.length) {
    lines.push('No findings. That does not guarantee the repo is safe, these are heuristic checks, not a full security audit, but nothing obvious turned up.');
    return lines.join('\n');
  }

  for (const f of sorted) {
    lines.push(`[${SEVERITY_LABEL[f.severity] || f.severity.toUpperCase()}] ${f.check}`);
    lines.push(`  ${f.file}:${f.line}`);
    lines.push(`  ${f.detail}`);
    lines.push('');
  }

  const counts = sorted.reduce((acc, f) => { acc[f.severity] = (acc[f.severity] || 0) + 1; return acc; }, {});
  lines.push(`${sorted.length} finding(s): ${counts.high || 0} high, ${counts.medium || 0} medium, ${counts.low || 0} low.`);
  lines.push('These are heuristic pattern matches meant to point you at the right files fast, not a certified audit. Read each one before trusting or dismissing it.');
  return lines.join('\n');
}

function toJson(findings, meta) {
  return JSON.stringify({ target: meta.target, fileCount: meta.fileCount, findings: sortFindings(findings) }, null, 2);
}

function toMarkdown(findings, meta) {
  const sorted = sortFindings(findings);
  const lines = [];
  lines.push(`# Warden audit — ${meta.target}`);
  lines.push('');
  lines.push(`Checked ${meta.fileCount} files against the 5 vibe-code mistakes (secrets in frontend code, data access without rules, unlimited uploads, paid features unchecked server-side, uncapped AI/agent endpoints).`);
  lines.push('');
  if (!sorted.length) {
    lines.push('No findings from the heuristic checks. This is not a certified audit — these are pattern matches, not a substitute for a manual review of auth, payments, uploads, and AI-calling endpoints.');
    return lines.join('\n');
  }
  lines.push('| Severity | Check | File | Detail |');
  lines.push('|---|---|---|---|');
  for (const f of sorted) {
    lines.push(`| ${f.severity} | ${f.check} | \`${f.file}:${f.line}\` | ${f.detail.replace(/\|/g, '\\|')} |`);
  }
  return lines.join('\n');
}

module.exports = { toConsole, toJson, toMarkdown, sortFindings };
