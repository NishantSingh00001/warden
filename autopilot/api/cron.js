'use strict';

const { timingSafeEqual } = require('node:crypto');
const { GitHubApp } = require('../src/github-app');
const { processRepository } = require('../src/engine');

function authorized(req) {
  const secret = process.env.CRON_SECRET;
  const supplied = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!secret || supplied.length !== secret.length) return false;
  return timingSafeEqual(Buffer.from(supplied), Buffer.from(secret));
}

module.exports = async function cron(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!authorized(req)) return res.status(401).json({ error: 'Unauthorized' });
  try {
    const github = new GitHubApp();
    const installations = await github.listInstallations();
    const results = [];
    for (const installation of installations || []) {
      const data = await github.listInstallationRepositories(installation.id);
      for (const repository of (data.repositories || []).slice(0, 100)) {
        const [owner, repo] = repository.full_name.split('/');
        try {
          results.push(await processRepository({ github, owner, repo, installationId: installation.id, env: process.env }));
        } catch {
          results.push({ status: 'failed', repo: repository.full_name });
        }
      }
    }
    return res.status(200).json({ processed: results.length, results });
  } catch {
    return res.status(500).json({ error: 'Scheduled processing failed' });
  }
};
