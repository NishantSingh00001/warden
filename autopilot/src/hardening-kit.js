'use strict';

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { applyHardeningKit } = require('../../src/hardening');

async function generateHardeningChanges(files, findings, meta) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'warden-hardening-kit-'));
  try {
    const original = new Map();
    for (const file of files) {
      const parts = file.relPath.split('/');
      if (!parts.length || parts.some((part) => !part || part === '.' || part === '..' || part.includes('\\'))) continue;
      const target = path.join(root, ...parts);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, file.content, { mode: 0o600 });
      original.set(file.relPath, file.content);
    }
    const outputs = [
      '.github/workflows/gitleaks.yml', '.gitignore', 'SECURITY_REVIEW.md', 'CLAUDE.md'
    ];
    const fileCount = files.length + outputs.filter((output) => !original.has(output)).length;
    applyHardeningKit(root, findings, { target: meta.owner + '/' + meta.repo, fileCount });
    const changes = [];
    for (const relPath of outputs) {
      const target = path.join(root, ...relPath.split('/'));
      const content = await fs.readFile(target, 'utf8');
      if (original.get(relPath) !== content) changes.push({ path: relPath, before: original.get(relPath) ?? null, after: content });
    }
    return changes;
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
}

module.exports = { generateHardeningChanges };
