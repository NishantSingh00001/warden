'use strict';
const fs = require('node:fs');
const path = require('node:path');

const SKIP_DIRS = new Set([
  'node_modules', '.git', '.next', 'dist', 'build', 'out', 'coverage',
  '.vercel', '.netlify', 'vendor', '.turbo', '.cache'
]);

const SKIP_EXT = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.svg', '.ico', '.webp', '.woff', '.woff2',
  '.ttf', '.eot', '.pdf', '.zip', '.gz', '.mp4', '.mp3', '.wav', '.mov',
  '.lock', '.map'
]);

const MAX_FILE_BYTES = 2 * 1024 * 1024; // 2MB — skip huge generated/bundled files

// Test/fixture files routinely contain deliberately "bad" code (fake secrets, mock
// vulnerable handlers) to exercise test suites. Scanning them produces noise, not signal.
const TEST_FILE_RE = /(^|\/)(__tests__|__mocks__|__fixtures__|fixtures|test|tests|spec)(\/|$)|\.(test|spec)\.[jt]sx?$/i;

/**
 * Walk a directory tree, yielding { absPath, relPath, content } for text files
 * worth scanning. Skips common build/dependency noise and binaries.
 */
function* walkTextFiles(rootDir) {
  const stack = [rootDir];
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        const isTestDir = /^(__tests__|__mocks__|__fixtures__|fixtures|tests?)$/i.test(entry.name);
        if (!SKIP_DIRS.has(entry.name) && !entry.name.startsWith('.git') && !isTestDir) {
          stack.push(abs);
        }
        continue;
      }
      if (!entry.isFile()) continue;
      if (TEST_FILE_RE.test(entry.name)) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (SKIP_EXT.has(ext)) continue;
      let stat;
      try {
        stat = fs.statSync(abs);
      } catch {
        continue;
      }
      if (stat.size > MAX_FILE_BYTES) continue;
      let content;
      try {
        content = fs.readFileSync(abs, 'utf8');
      } catch {
        continue; // binary or unreadable
      }
      // Heuristic binary sniff: if it contains a NUL byte, skip it.
      if (content.indexOf('\u0000') !== -1) continue;
      yield { absPath: abs, relPath: path.relative(rootDir, abs), content };
    }
  }
}

/** True if a relative path looks like server/backend code rather than shipped frontend code. */
function isBackendPath(relPath) {
  return /(^|\/)(api|server|functions|netlify[\\/]functions|backend|src[\\/]server|pages[\\/]api|app[\\/]api)(\/|$)/i.test(relPath);
}

module.exports = { walkTextFiles, isBackendPath, SKIP_DIRS };
