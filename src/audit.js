'use strict';
const { walkTextFiles } = require('./walk');
const { scanSecrets } = require('./checks/secrets');
const { scanDataAccess } = require('./checks/dataAccess');
const { scanUploads } = require('./checks/uploads');
const { scanPaidFeatures } = require('./checks/paidFeatures');
const { scanAiEndpoints } = require('./checks/aiEndpoints');

/**
 * Run all 5 vibe-code checks against targetDir. Pure with respect to the filesystem
 * snapshot: reads files, does not write anything.
 */
function runAudit(targetDir) {
  const files = [...walkTextFiles(targetDir)];

  const findings = [
    ...scanSecrets(files),
    ...scanDataAccess(files),
    ...scanUploads(files),
    ...scanPaidFeatures(files),
    ...scanAiEndpoints(files),
  ];

  const meta = { target: targetDir, fileCount: files.length };
  return { findings, meta };
}

module.exports = { runAudit };
