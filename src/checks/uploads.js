'use strict';

const UPLOAD_HANDLER_RE = /\b(multer\s*\(|formidable\s*\(|busboy\s*\(|new\s+FormData\s*\(\s*\)|type=["']file["'])/i;
const LIMIT_HINT_RE = /\b(limits\s*:|maxFileSize|MAX_FILE_SIZE|fileSize\s*:|maxFiles|accept\s*=|allowedTypes|mimetype\s*in|contentLength|content-length)/i;

function scanUploads(files) {
  const findings = [];
  for (const file of files) {
    if (!UPLOAD_HANDLER_RE.test(file.content)) continue;
    if (LIMIT_HINT_RE.test(file.content)) continue; // some kind of limit keyword present nearby, good enough signal to skip
    const idx = file.content.search(UPLOAD_HANDLER_RE);
    findings.push({
      check: 'unlimited-uploads',
      severity: 'medium',
      file: file.relPath,
      line: lineOf(file.content, idx),
      detail: 'File-upload handling found with no size/type limit keyword in the same file. Confirm uploads are capped in size and restricted by type/extension server-side.'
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

module.exports = { scanUploads };
