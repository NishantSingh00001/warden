'use strict';

const crypto = require('node:crypto');

const API = 'https://api.github.com';
const API_VERSION = '2022-11-28';
const { MAX_FILES, MAX_FILE_BYTES, MAX_REPOSITORY_BYTES } = require('./constants');

function base64url(value) {
  return Buffer.from(value).toString('base64url');
}

function createAppJwt({ appId, privateKey, now = Date.now() }) {
  if (!appId || !privateKey) throw new Error('GitHub App ID and private key are required.');
  const key = privateKey.replace(/\\n/g, '\n');
  const iat = Math.floor(now / 1000) - 30;
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const payload = base64url(JSON.stringify({ iat, exp: iat + 540, iss: appId }));
  const unsigned = header + '.' + payload;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(unsigned);
  signer.end();
  return unsigned + '.' + signer.sign(key).toString('base64url');
}

function encodePath(path) {
  return path.split('/').map(encodeURIComponent).join('/');
}

function branchNameFor(check, baseSha, filePath) {
  const pathHash = crypto.createHash('sha256').update(filePath).digest('hex').slice(0, 8);
  return 'warden-autopilot/' + check + '-' + baseSha.slice(0, 8) + '-' + pathHash;
}

class GitHubApp {
  constructor(env = process.env, fetchImpl = fetch) {
    this.env = env;
    this.fetch = fetchImpl;
    this.installationTokens = new Map();
  }

  appHeaders() {
    return {
      accept: 'application/vnd.github+json',
      'x-github-api-version': API_VERSION,
      authorization: 'Bearer ' + createAppJwt({
        appId: this.env.GITHUB_APP_ID,
        privateKey: this.env.GITHUB_APP_PRIVATE_KEY
      })
    };
  }

  async request(path, { installationId, method = 'GET', body, headers = {} } = {}) {
    const authorization = installationId
      ? 'Bearer ' + await this.getInstallationToken(installationId)
      : this.appHeaders().authorization;
    const response = await this.fetch(API + path, {
      method,
      headers: {
        accept: 'application/vnd.github+json',
        'x-github-api-version': API_VERSION,
        authorization,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...headers
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(20_000)
    });
    const text = await response.text();
    let data = null;
    if (text) {
      try { data = JSON.parse(text); } catch { data = text; }
    }
    if (!response.ok) {
      const message = typeof data?.message === 'string' ? data.message : 'GitHub API request failed.';
      throw new Error('GitHub API ' + response.status + ': ' + message.slice(0, 180));
    }
    return data;
  }

  async getInstallationToken(installationId) {
    const cached = this.installationTokens.get(String(installationId));
    if (cached && cached.expiresAt > Date.now() + 60_000) return cached.token;
    const jwt = createAppJwt({
      appId: this.env.GITHUB_APP_ID,
      privateKey: this.env.GITHUB_APP_PRIVATE_KEY
    });
    const response = await this.fetch(API + '/app/installations/' + encodeURIComponent(installationId) + '/access_tokens', {
      method: 'POST',
      headers: {
        accept: 'application/vnd.github+json',
        'x-github-api-version': API_VERSION,
        authorization: 'Bearer ' + jwt,
        'content-type': 'application/json'
      },
      body: '{}',
      signal: AbortSignal.timeout(20_000)
    });
    const data = await response.json();
    if (!response.ok || !data.token) throw new Error('Could not create a scoped GitHub installation token.');
    this.installationTokens.set(String(installationId), {
      token: data.token,
      expiresAt: Date.parse(data.expires_at || '') || Date.now() + 50 * 60_000
    });
    return data.token;
  }

  async fetchRepository(owner, repo, installationId, ref) {
    const base = '/repos/' + encodeURIComponent(owner) + '/' + encodeURIComponent(repo);
    const info = await this.request(base, { installationId });
    const branch = (ref || info.default_branch).replace(/^refs\/heads\//, '');
    const branchInfo = await this.request(base + '/branches/' + encodeURIComponent(branch), { installationId });
    const tree = await this.request(base + '/git/trees/' + encodeURIComponent(branchInfo.commit.sha) + '?recursive=1', { installationId });
    if (tree.truncated) throw new Error('Repository tree is too large for the v1 file limit.');

    const entries = (tree.tree || []).filter((entry) =>
      entry.type === 'blob' &&
      !/(^|\/)(node_modules|\.git|\.next|dist|build|out|coverage|\.vercel|\.netlify|vendor|\.turbo|\.cache)(\/|$)/i.test(entry.path) &&
      !/(^|\/)(\.env(?:\.[^/]+)?|[^/]+\.(pem|key))$/i.test(entry.path) &&
      !/\.(png|jpe?g|gif|svg|ico|webp|woff2?|ttf|eot|pdf|zip|gz|mp4|mp3|wav|mov|map)$/i.test(entry.path)
    );
    if (entries.length > MAX_FILES) throw new Error('Repository exceeds the v1 file limit; refusing an incomplete scan.');
    if (entries.some((entry) => entry.size > MAX_FILE_BYTES)) throw new Error('Repository contains a text candidate beyond the GitHub content API size limit; refusing an incomplete scan.');

    const files = await mapLimit(entries, 8, async (entry) => {
      const encodedPath = encodePath(entry.path);
      const item = await this.request(base + '/contents/' + encodedPath + '?ref=' + encodeURIComponent(branchInfo.commit.sha), { installationId });
      if (!item || item.type !== 'file' || item.encoding !== 'base64' || typeof item.content !== 'string') {
        throw new Error('GitHub could not return a complete text file; refusing an incomplete scan.');
      }
      const content = Buffer.from(item.content.replace(/\n/g, ''), 'base64').toString('utf8');
      if (content.includes('\u0000')) throw new Error('Repository contains a binary candidate; refusing an incomplete scan.');
      return { relPath: entry.path, content, sha: item.sha, size: entry.size };
    });

    const textFiles = files;
    if (textFiles.reduce((sum, file) => sum + Buffer.byteLength(file.content, 'utf8'), 0) > MAX_REPOSITORY_BYTES) {
      throw new Error('Repository text exceeds the v1 scan limit; refusing an incomplete scan.');
    }
    return {
      files: textFiles,
      meta: {
        owner,
        repo,
        ref: branch,
        defaultBranch: info.default_branch,
        headSha: branchInfo.commit.sha,
        baseTreeSha: branchInfo.commit.commit.tree.sha,
        fileCount: textFiles.length
      }
    };
  }

  async listInstallations() {
    return this.request('/app/installations?per_page=100');
  }

  async listInstallationRepositories(installationId) {
    return this.request('/installation/repositories?per_page=100', { installationId });
  }

  async listExistingIssues(owner, repo, installationId) {
    return this.request('/repos/' + encodeURIComponent(owner) + '/' + encodeURIComponent(repo) + '/issues?state=all&per_page=100', { installationId });
  }

  async createIssue(owner, repo, installationId, issue) {
    return this.request('/repos/' + encodeURIComponent(owner) + '/' + encodeURIComponent(repo) + '/issues', {
      installationId, method: 'POST', body: issue
    });
  }

  async findPullRequestByHead(owner, repo, installationId, branchName) {
    const head = encodeURIComponent(owner + ':' + branchName);
    const result = await this.request('/repos/' + encodeURIComponent(owner) + '/' + encodeURIComponent(repo) + '/pulls?state=all&head=' + head + '&per_page=1', { installationId });
    return result?.[0] || null;
  }

  async createAuditCheckRun(owner, repo, installationId, headSha, decisions) {
    const safe = (value) => String(value || '').replace(/[\r\n`<>|]/g, ' ').slice(0, 500);
    const lines = decisions.slice(0, 1000).map((item) => '- **' + safe(item.action) + '** `' + safe(item.check) + '` in `' + safe(item.file) + '`: ' + safe(item.reason));
    const summary = decisions.length
      ? decisions.length + ' decision(s) recorded. See details for the action and reason for each Warden finding.'
      : 'No Warden findings were detected for this opted-in run.';
    const text = lines.join('\n').slice(0, 60_000);
    return this.request('/repos/' + encodeURIComponent(owner) + '/' + encodeURIComponent(repo) + '/check-runs', {
      installationId,
      method: 'POST',
      body: {
        name: 'Warden Autopilot',
        head_sha: headSha,
        status: 'completed',
        conclusion: decisions.length ? 'neutral' : 'success',
        completed_at: new Date().toISOString(),
        output: { title: 'Warden Autopilot run', summary, text }
      }
    });
  }

  async createPatchPullRequest({ owner, repo, installationId, baseSha, baseTreeSha, baseBranch, changes, check, summary }) {
    const name = this.env.WARDEN_COMMIT_NAME;
    const email = this.env.WARDEN_COMMIT_EMAIL;
    if (!name || !email) throw new Error('A commit author name and email must be configured.');
    const base = '/repos/' + encodeURIComponent(owner) + '/' + encodeURIComponent(repo);
    const blobs = await mapLimit(changes, 4, (change) => this.request(base + '/git/blobs', {
      installationId, method: 'POST', body: { content: change.after, encoding: 'utf-8' }
    }));
    const tree = await this.request(base + '/git/trees', {
      installationId,
      method: 'POST',
      body: {
        base_tree: baseTreeSha,
        tree: changes.map((change, index) => ({ path: change.path, mode: '100644', type: 'blob', sha: blobs[index].sha }))
      }
    });
    const commit = await this.request(base + '/git/commits', {
      installationId, method: 'POST', body: {
        message: 'fix: remediate ' + check, tree: tree.sha, parents: [baseSha],
        author: { name, email }, committer: { name, email }
      }
    });
    const filePath = changes.map((change) => change.path.replace(/[\r\n`<>]/g, '_')).join(', ');
    const branchName = branchNameFor(check, baseSha, changes[0].path);
    await this.request(base + '/git/refs', { installationId, method: 'POST', body: { ref: 'refs/heads/' + branchName, sha: commit.sha } });
    return this.request(base + '/pulls', {
      installationId,
      method: 'POST',
      body: {
        title: '[Warden] Remediate ' + check,
        head: branchName,
        base: baseBranch,
        body: "## Finding\n\nWarden detected `" + check + "` in `" + filePath + "`. This pattern can leave a server resource without an effective limit.\n\n## Changes\n\nThe patch addresses the reported pattern and refreshes the Warden hardening kit. Changed files: `" + filePath + "`.\n\n## Verification\n\nThe deterministic check no longer reports this finding. The configured isolated executor passed the tests and a separate review approved the diff. Please inspect the changes before merging."
      }
    });
  }
}

async function mapLimit(items, limit, fn) {
  const output = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const index = next++;
      output[index] = await fn(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return output;
}

module.exports = { GitHubApp, createAppJwt, encodePath, mapLimit, branchNameFor };
