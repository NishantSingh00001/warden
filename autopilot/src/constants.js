'use strict';

const CHECKS = Object.freeze([
  'secrets-in-frontend-code',
  'data-access-without-rules',
  'unlimited-uploads',
  'paid-features-unchecked-on-server',
  'uncapped-ai-endpoint'
]);

const CONFIG_PATH = '.warden-autopilot.json';
const MAX_FILES = 300;
const MAX_FILE_BYTES = 1024 * 1024;
const MAX_CONTEXT_BYTES = 160 * 1024;
const MAX_REPOSITORY_BYTES = 20 * 1024 * 1024;

module.exports = { CHECKS, CONFIG_PATH, MAX_FILES, MAX_FILE_BYTES, MAX_CONTEXT_BYTES, MAX_REPOSITORY_BYTES };
