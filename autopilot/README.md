# Warden Autopilot

An opt-in GitHub App that runs Warden's five existing deterministic checks on repositories where the App is installed. It creates deduplicated issues for findings and can open a narrowly scoped remediation PR only when a configured model proposes a supported change, a separate model reviews it, and a separately isolated test executor reports success.

## Scope and current limits

- A repository is processed only when the GitHub App is installed there **and** its root `.warden-autopilot.json` opts in. No config means no scan and no write.
- The five supported check IDs are listed in `src/constants.js`. Secret, data-access-policy, and paid-entitlement findings are always issue-only.
- The only patch candidates are upload limits and uncapped AI endpoints. A PR changes one finding file, does not add dependencies, and requires a distinct reviewer model and an isolated test executor. The repository's own scripts are never executed in this App process. PRs are deduplicated by finding and base commit.
- The test executor is a separately deployed service implementing the `run({ files, testPaths }) -> { status, summary }` adapter in `src/test-runner.js`. Without it, test status is `unsupported` and no PR is opened. This repository does not include a sandbox service; do not point the setting at an ordinary web server or CI worker with secrets.
- The executor HTTP endpoint receives a JSON POST with `{ files: [{ relPath, content }], testPaths }` and must return `{ status: "passed" | "failed", summary }`. Requests are bearer-token authenticated, HTTPS-only outside localhost, limited to 10 MB, and time out after two minutes. The executor must run code in a disposable network-disabled sandbox with no host credentials, strict CPU/memory/time limits, and no persistence. Those isolation properties are the executor operator's responsibility; the App does not verify them.
- Model calls send the finding file's source to the provider you configure. Repository contents and model output are untrusted. Remote model and executor URLs must use HTTPS (localhost is allowed for development). Never configure an endpoint you do not trust with private source code.
- The app keeps no application database. GitHub is the record for issues and PRs; deployment logs should not include request bodies, source, tokens, or model prompts.

## Opt in a repository

Add `.warden-autopilot.json` at the repository root:

```json
{
  "enabled": true,
  "enabledChecks": [
    "secrets-in-frontend-code",
    "data-access-without-rules",
    "unlimited-uploads",
    "paid-features-unchecked-on-server",
    "uncapped-ai-endpoint"
  ]
}
```

The file is intentionally explicit. An invalid file disables processing. Keep the App uninstalled from repositories you do not want scanned.

## Configure and deploy

1. Create a GitHub App owned by your account or organization. Set its webhook URL to `https://YOUR_HOST/api/webhook`, generate a webhook secret and private key, and enable the `push` event. Use the permissions in `github-app-manifest.yml`: Contents read/write (write is needed only for PRs), Issues write, Pull requests write, and Metadata read. Install it only on selected repositories.
2. Deploy this `autopilot/` directory as a Node.js 22+ Vercel project. `vercel.json` schedules `/api/cron` daily at 08:00 UTC. Vercel cron uses `CRON_SECRET` as its bearer authorization secret.
3. Set `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_WEBHOOK_SECRET`, and `CRON_SECRET` as encrypted deployment environment variables. Store the PEM with literal `\n` between lines if required by the deployment UI.
4. To enable patch proposals, configure `WARDEN_MODEL_PROVIDER` as `anthropic` or `openai-compatible`, plus its API key, model name, and optional base URL. To allow automated PRs, configure separate `WARDEN_REVIEW_MODEL_PROVIDER`, `WARDEN_REVIEW_MODEL_API_KEY`, and `WARDEN_REVIEW_MODEL_NAME` values (provider or model must differ), and a properly isolated `WARDEN_TEST_EXECUTOR_URL` / token. Leaving these unset is valid: issue-only operation continues.
5. Before installing on real repositories, use a disposable private repository, review GitHub App permissions, deploy logs, and the webhook delivery history. Confirm the repository's opt-in file and expected issue-only behavior first.

Never commit `.env` files, App private keys, webhook secrets, model API keys, or executor tokens. Rotate any credential that enters source control or logs.

## Local development

Node.js 22 or newer is required. There are no runtime dependencies.

```sh
npm test
```

The root Warden suite is also dependency-free and can be run from the repository root with `npm test`. Do not run arbitrary project test scripts as a substitute for the isolated executor.

## Deployment routes

- `POST /api/webhook`: verifies `X-Hub-Signature-256` against the exact raw body before parsing. Only signed `push` events are processed.
- `GET` or `POST /api/cron`: requires `Authorization: Bearer $CRON_SECRET`; scans repositories in installations, but processes only repositories with valid explicit opt-in configuration.

Webhook responses avoid returning source, findings, model output, and credentials. Configure hosting logs with the same privacy expectations.
