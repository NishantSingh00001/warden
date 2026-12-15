# Warden Autopilot

Warden Autopilot is an opt-in GitHub App that extends Warden's five deterministic checks into a remediation workflow. It scans installed repositories on default-branch pushes and on a daily schedule. Owners enable individual checks with a repository configuration file.

## Run the release locally

Use Node.js 22 or newer. From the extracted repository root, run

```sh
npm test
npm test --prefix autopilot
cd autopilot
npm install
npm start
```

Open [http://127.0.0.1:3000/health](http://127.0.0.1:3000/health) to check the local service. The service binds to localhost by default. Set `HOST` and `PORT` to change the address. A running local service alone cannot receive GitHub webhooks from the internet.

## Connect a repository

1. Create a GitHub App in your account or organization. Set its webhook URL to the public HTTPS address of `/api/webhook`. Generate a private key and webhook secret, and subscribe to push events. The permissions in `github-app-manifest.yml` include Contents write, Issues write, Pull requests write, Checks write and Workflows write. Install the App only on repositories you choose.
2. Set the environment variables listed in `.env.example` on the hosting service. Provide `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_WEBHOOK_SECRET` and a strong `CRON_SECRET`. Set `WARDEN_COMMIT_NAME` and `WARDEN_COMMIT_EMAIL` to the authorized commit author identity. Use a verified GitHub email or its associated no-reply address. Keep credentials in the host's secret settings.
3. Add `.warden-autopilot.json` to the repository root and enable the checks you want. An absent or invalid file disables processing.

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

4. Configure a patch provider with `WARDEN_MODEL_PROVIDER` set to `anthropic` or `openai-compatible`, plus `WARDEN_MODEL_API_KEY` and `WARDEN_MODEL_NAME`. An optional `WARDEN_MODEL_BASE_URL` supports compatible endpoints. Set the corresponding `WARDEN_REVIEW_MODEL_*` values to a different model or provider for independent review. Without a provider, findings still become issues.
5. Run the isolated test service described below and configure `WARDEN_TEST_EXECUTOR_URL` to its HTTPS `/run` endpoint and `WARDEN_TEST_EXECUTOR_TOKEN` to its bearer token. Automatic PRs require a passing test run and a separate review.

## Deploy on Vercel

Import this repository as a Vercel project with the root directory set to `autopilot`. Enable inclusion of source files outside the root directory so the function can load Warden's checks and templates. Choose Node.js 22 or newer, configure the environment variables above and deploy. Set the GitHub App webhook URL to the deployment address. The included `vercel.json` schedules the cron endpoint at 08:00 UTC daily. The configured function duration is 300 seconds, which requires a plan that supports it. Use the production deployment for scheduled runs.

The webhook verifies the raw request signature and acknowledges valid push events promptly using Vercel's background task support. The daily scan can retry missed work. Background tasks still have the function's time limit. Large installations need a durable queue and more capacity, which are outside this release.

## Isolated test service

The included executor runs a snapshot inside a disposable Docker container with networking disabled, a read-only root filesystem, dropped capabilities and resource limits. Run the service on a dedicated machine with Docker access. Its Docker daemon access is powerful, so keep the service and host private. Pull the official images before starting:

```sh
docker pull node:22-alpine
docker pull python:3.12-alpine
cd autopilot
WARDEN_TEST_EXECUTOR_TOKEN='your-long-random-token' node executor/server.js
```

Use a TLS reverse proxy for remote access to the service and restrict access to the App. The service listens on `127.0.0.1:3001` by default. The executor supports Node's built-in test runner, npm test and Python unittest in the supplied images. Projects requiring additional dependencies, other runners or package managers need a compatible isolated environment. The default images do not install project dependencies or access the network. Failed or unsupported runs cannot open a PR.

The App detects test commands and CI files. When no suite is found for a supported JavaScript or Python file, it requests a focused regression test and requires it to fail on the original code and pass on the patch. The executor returns an inconclusive result if the original run fails for infrastructure reasons. The service accepts snapshots up to 10 MB and processes one job at a time.

## Decision and review behavior

Secret findings require credential rotation and remain issues. Data policy and paid entitlement findings remain issues, with a proposed change when the configured model has sufficient repository context. Upload and AI endpoint findings can become PRs after a deterministic rescan, isolated tests and a separate review pass. Failed gates produce an issue with the proposed replacement when available. Proposed issue content is redacted for common credential formats and is not automatically applied.

For a candidate PR, Warden's existing hardening kit refreshes the gitleaks workflow, ignore rules, security review and Claude security block where needed. The PR description records the finding, changes and verification. A GitHub Check Run records decisions for each opted-in run. Repository contents and model outputs are treated as untrusted. Model and executor services receive repository source, so configure only endpoints you trust.

## Limits

Checks are heuristic and can miss vulnerabilities. Repository snapshots are limited to 300 files, 1 MB per file and 20 MB total. An incomplete fetch fails the run. Test execution and model review cannot certify a patch as safe. Inspect PRs before merging. The scheduled job processes up to 100 repositories per installation and 100 installations per invocation.

Workflows write is needed to refresh the gitleaks workflow in a remediation PR. The local service and tests can run without a model key. Live GitHub App installation, hosted execution and a real end-to-end remediation require your GitHub App, provider and executor credentials. Do not commit secrets or source from private repositories.

## Routes

- `POST /api/webhook` verifies `X-Hub-Signature-256` against the exact request body.
- `GET` or `POST /api/cron` requires `Authorization: Bearer $CRON_SECRET`.
- `GET /health` is available on the local HTTP service.
