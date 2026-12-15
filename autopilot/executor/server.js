'use strict';

const http = require('node:http');
const crypto = require('node:crypto');
const { runSnapshot } = require('./runner');

function authorized(header, token) {
  if (!token || typeof header !== 'string' || !header.startsWith('Bearer ')) return false;
  const supplied = Buffer.from(header.slice(7));
  const expected = Buffer.from(token);
  return supplied.length === expected.length && crypto.timingSafeEqual(supplied, expected);
}

function createExecutorServer({ token = process.env.WARDEN_TEST_EXECUTOR_TOKEN, run = runSnapshot } = {}) {
  let busy = false;
  return http.createServer(async (req, res) => {
    const reply = (status, value) => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(value));
    };
    if (req.method !== 'POST' || req.url !== '/run') return reply(404, { error: 'Not found' });
    if (!authorized(req.headers.authorization, token)) return reply(401, { error: 'Unauthorized' });
    if (busy) return reply(429, { error: 'Executor is busy' });
    busy = true;
    try {
      const chunks = [];
      let bytes = 0;
      for await (const chunk of req) {
        bytes += chunk.length;
        if (bytes > 10 * 1024 * 1024) return reply(413, { error: 'Payload too large' });
        chunks.push(chunk);
      }
      const payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const result = await run(payload);
      return reply(200, result);
    } catch {
      if (!res.headersSent) return reply(400, { status: 'failed', summary: 'Invalid request or executor failure.' });
    } finally { busy = false; }
  });
}

if (require.main === module) {
  if (!process.env.WARDEN_TEST_EXECUTOR_TOKEN) throw new Error('WARDEN_TEST_EXECUTOR_TOKEN is required.');
  const port = Number(process.env.PORT || 3001);
  createExecutorServer().listen(port, process.env.HOST || '127.0.0.1', () => process.stdout.write('Warden test executor listening on port ' + port + '\n'));
}

module.exports = { createExecutorServer, authorized };
