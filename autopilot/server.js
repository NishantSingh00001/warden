'use strict';

const http = require('node:http');
const webhook = require('./api/webhook');
const cron = require('./api/cron');

function createServer() {
  return http.createServer(async (req, res) => {
    if (req.url === '/health' && req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify({ status: 'ok', service: 'warden-autopilot' }));
      return;
    }
    const handler = req.url === '/api/webhook' ? webhook : req.url === '/api/cron' ? cron : null;
    if (!handler) {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end('{"error":"Not found"}');
      return;
    }
    const response = {
      status(code) { res.statusCode = code; return this; },
      json(value) {
        if (res.writableEnded) return;
        res.setHeader('content-type', 'application/json');
        res.setHeader('cache-control', 'no-store');
        res.end(JSON.stringify(value));
      }
    };
    try { await handler(req, response); }
    catch {
      if (!res.writableEnded) response.status(500).json({ error: 'Request failed' });
    }
  });
}

if (require.main === module) {
  const port = Number.parseInt(process.env.PORT || '3000', 10);
  const host = process.env.HOST || '127.0.0.1';
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be between 1 and 65535.');
  createServer().listen(port, host, () => process.stdout.write('Warden Autopilot listening on ' + host + ':' + port + '\n'));
}

module.exports = { createServer };
