'use strict';

const { GitHubApp } = require('../src/github-app');
const { verifyWebhookSignature } = require('../src/signature');
const { processRepository } = require('../src/engine');

async function rawBodyOf(req) {
  if (Buffer.isBuffer(req.rawBody)) return req.rawBody;
  if (typeof req.rawBody === 'string') return Buffer.from(req.rawBody);
  if (typeof req[Symbol.asyncIterator] === 'function') {
    const chunks = [];
    let length = 0;
    for await (const chunk of req) {
      length += chunk.length;
      if (length > 1_000_000) throw new Error('body too large');
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  }
  if (Buffer.isBuffer(req.body)) return req.body;
  if (typeof req.body === 'string') return Buffer.from(req.body);
  return null;
}

module.exports = async function webhook(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  let rawBody;
  try { rawBody = await rawBodyOf(req); } catch { return res.status(413).json({ error: 'Payload too large' }); }
  if (!rawBody || rawBody.length > 1_000_000 || !verifyWebhookSignature({
    rawBody,
    signature: req.headers['x-hub-signature-256'],
    secret: process.env.GITHUB_WEBHOOK_SECRET
  })) return res.status(401).json({ error: 'Invalid webhook signature' });

  let event;
  try { event = JSON.parse(rawBody.toString('utf8')); } catch { return res.status(400).json({ error: 'Invalid JSON' }); }
  const eventName = req.headers['x-github-event'];
  if (eventName !== 'push' || event.deleted || !event.after || !event.installation?.id || !event.repository?.full_name) {
    return res.status(202).json({ status: 'ignored' });
  }
  if (typeof event.ref !== 'string' || !event.ref.startsWith('refs/heads/')) return res.status(202).json({ status: 'ignored' });
  const parts = event.repository.full_name.split('/');
  if (parts.length !== 2 || !parts.every((part) => /^[A-Za-z0-9_.-]+$/.test(part))) return res.status(400).json({ error: 'Invalid repository identity' });
  try {
    if (process.env.VERCEL === '1') {
      const { waitUntil } = require('@vercel/functions');
      const work = processRepository({
        github: new GitHubApp(), owner: parts[0], repo: parts[1],
        installationId: event.installation.id, ref: event.ref, env: process.env
      }).catch(() => console.error('Warden Autopilot background processing failed; the scheduled run will retry.'));
      waitUntil(work);
      return res.status(202).json({ status: 'accepted' });
    }
    const result = await processRepository({
      github: new GitHubApp(), owner: parts[0], repo: parts[1],
      installationId: event.installation.id, ref: event.ref, env: process.env
    });
    return res.status(200).json({ status: result.status });
  } catch {
    return res.status(500).json({ error: 'Repository processing failed' });
  }
};

module.exports.config = { api: { bodyParser: false } };
