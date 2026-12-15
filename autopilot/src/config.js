'use strict';

const { CHECKS, CONFIG_PATH } = require('./constants');

function parseRepositoryConfig(files) {
  const entry = files.find((f) => f.relPath === CONFIG_PATH);
  if (!entry) return { enabledChecks: [], enabled: false, valid: true, source: 'default' };

  let parsed;
  try {
    parsed = JSON.parse(entry.content);
  } catch {
    return { enabledChecks: [], valid: false, source: CONFIG_PATH, error: 'Invalid JSON' };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { enabledChecks: [], valid: false, source: CONFIG_PATH, error: 'Configuration must be a JSON object' };
  }

  const keys = Object.keys(parsed || {});
  if (keys.some((key) => !['enabled', 'enabledChecks'].includes(key)) ||
      parsed.enabled !== true ||
      !Array.isArray(parsed.enabledChecks) ||
      parsed.enabledChecks.some((check) => !CHECKS.includes(check))) {
    return {
      enabledChecks: [],
      valid: false,
      source: CONFIG_PATH,
      error: 'Only enabledChecks with known Warden check IDs is supported'
    };
  }

  return {
    enabledChecks: [...new Set(parsed.enabledChecks)],
    enabled: true,
    valid: true,
    source: CONFIG_PATH
  };
}

module.exports = { parseRepositoryConfig };
