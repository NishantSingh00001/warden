'use strict';

const { scanSecrets } = require('../../src/checks/secrets');
const { scanDataAccess } = require('../../src/checks/dataAccess');
const { scanUploads } = require('../../src/checks/uploads');
const { scanPaidFeatures } = require('../../src/checks/paidFeatures');
const { scanAiEndpoints } = require('../../src/checks/aiEndpoints');
const { parseRepositoryConfig } = require('./config');

const DETECTORS = Object.freeze({
  'secrets-in-frontend-code': scanSecrets,
  'data-access-without-rules': scanDataAccess,
  'unlimited-uploads': scanUploads,
  'paid-features-unchecked-on-server': scanPaidFeatures,
  'uncapped-ai-endpoint': scanAiEndpoints
});

function runChecks(files) {
  const config = parseRepositoryConfig(files);
  if (!config.valid) return { findings: [], config, error: config.error };
  const findings = [];
  for (const check of config.enabledChecks) findings.push(...DETECTORS[check](files));
  return { findings, config };
}

module.exports = { runChecks, DETECTORS };
