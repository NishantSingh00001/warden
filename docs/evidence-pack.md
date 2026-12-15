# Warden Autopilot — Codex Evidence Pack

This pack records the Build with Codex lifecycle and the evidence available on 15 December 2026.

## Understand

The existing [Warden CLI](https://github.com/NishantSingh00001/warden) detects five common security mistakes. Teams need a way to turn findings into reviewed fixes while retaining control over repository access. The existing [Warden Connect](https://github.com/NishantSingh00001/warden-connect) informed the webhook signature approach. The scope is limited to the original five checks and repositories that explicitly install and enable the App.

## Plan

The App verifies a signed push or runs on a schedule, reads the opted-in repository, runs Warden's checks, and chooses an issue or a patch. Ambiguous policy and entitlement changes stay in issues. Eligible changes use a separate test executor and review model before a PR is opened. The user selected a provider-neutral adapter with the provider configured later.

## Build

The implementation in `autopilot/` includes GitHub App authentication, webhook verification, scheduled processing, Warden hardening-kit reuse, model adapters, patch validation, regression-test generation, an isolated Docker test service, separate review, GitHub issues and PRs, and a Check Run audit trail. A local HTTP service and Vercel configuration provide runnable entry points.

## Test

On 15 December 2026, `npm test` passed 28/28 root tests and `npm test --prefix autopilot` passed 19/19 Autopilot tests. Tests cover signature rejection, opt-in validation, patch generation, failed test gates, regression baselines, Git tree construction, hardening idempotence, and executor restrictions. The pipeline tests simulate GitHub, model and executor responses. The executor tests simulate Docker commands. The local Docker daemon was unavailable, so a real container run and a live GitHub App end-to-end run remain unverified.

## Review

Codex reviewed the implementation and found a Git tree SHA error, missing test files in fetched snapshots, and an incomplete hardening integration. These were corrected and covered by tests. The app requires a distinct review model and passing isolated tests before opening a PR. The included executor is intended for a dedicated host. Real project dependencies and supported test commands depend on the executor image. Repository contents are sent to the configured model and executor services.

## Document

[Setup and deployment](../autopilot/README.md) covers local startup, GitHub App permissions, Vercel configuration, executor setup and operational limits. [AGENTS.md](../AGENTS.md) describes the project structure and safety rules.

## Ship

- [Public repository](https://github.com/NishantSingh00001/warden)
- [Implementation PR](https://github.com/NishantSingh00001/warden/pull/1) was merged into `main` on 15 December 2026.
- [Warden Autopilot v0.1.0](https://github.com/NishantSingh00001/warden/releases/tag/warden-autopilot-v0.1.0) is the published runnable source release. Download its source archive and follow the setup in the README.
- [Release workflow](https://github.com/NishantSingh00001/warden/actions/runs/49574602303) completed successfully. The runnable source requires Node.js 22 or newer. No hosted GitHub App URL has been verified.

## Automate

Vercel is configured to run the scan daily at 08:00 UTC. Signed default-branch pushes also trigger processing. GitHub Actions verifies both suites on pull requests and main pushes, and publishes a versioned source release after a successful main build. Hosted schedules require a configured deployment.

## Capabilities and models used

- Codex GPT-6 was used for repository inspection, planning, code editing, terminal verification, GitHub branch and PR creation, documentation, and review across the eight stages.
- The session did not expose a more specific model identifier. No runtime patch or review model was called during development. The adapters support Anthropic and OpenAI-compatible APIs when configured.
- [PR 1](https://github.com/NishantSingh00001/warden/pull/1) records the implementation history. The repository includes the automated verification and release workflow.
