# Warden Autopilot — Codex Evidence Pack

Project evidence for the Build with Codex lifecycle. Update this file with actual links, dates, deployment evidence, and any future model usage before submission. Do not represent planned work as completed.

## Understand

- **Problem:** teams can find repeatable security patterns but still lose time creating safe, reviewable remediation work.
- **Starting point:** Warden CLI's five deterministic checks, extended through the public `NishantSingh00001/warden` source. Warden Connect was reviewed for webhook-verification patterns.
- **Scope:** opt-in installed repositories only; no repository discovery outside GitHub App installations; preserve the five existing checks.
- **Requirements:** see `AGENTS.md`, `SECURITY_REVIEW.md`, and `autopilot/README.md`.

## Plan

Pipeline: signed GitHub push or scheduled run → verify installation and explicit repository config → fetch a bounded source tree → run the existing deterministic checks → deduplicate issues → optionally propose one-file patches → isolated tests → separate model review → PR only when both gates pass. Ambiguous checks remain issue-only. Provider-neutral model settings are in place; provider is selected during deployment configuration.

## Build

Implemented in `autopilot/src` and `autopilot/api`: GitHub App JWT and scoped installation-token support, exact-body webhook HMAC validation, explicit opt-in parsing, the five Warden detectors, issue deduplication, narrow patch validation, provider-neutral Anthropic/OpenAI-compatible adapters, isolated test-executor interface, separate reviewer configuration, PR gate and cron/webhook routes.

## Test

Node's built-in test runner covers HMAC rejection, opt-in config validation, patch-path restrictions, secret-detail omission, issue-only policy, test gate, and the requirement for an isolated executor. Root Warden tests cover the original five checks. Test command and actual results are recorded after running locally.

## Review

Manual safety review found and corrected a mismatch where the first scaffold executed repository tests in the App process despite claiming an isolated executor. The App now fails closed without a separate executor. Automatic PRs require a distinct reviewer provider/model, the finding to disappear on a rerun of the deterministic check, and successful isolated tests. Requests to remote model and executor endpoints require HTTPS, but connected services still receive source content. Other residual concerns: GitHub App installs need Contents write permission to open remediation PRs; host log retention must be configured privately; pattern checks may produce false positives.

## Document

Setup and configuration: [`autopilot/README.md`](../autopilot/README.md). Operating constraints and code conventions: [`AGENTS.md`](../AGENTS.md). This file is the lifecycle evidence log.

## Ship

- Public repository URL: **not published yet**
- Live deployment / runnable release URL: **not deployed yet**
- Reproducible setup: local Node.js 22+; run `npm test` in root and `autopilot/`; deployment requires creating a GitHub App and configuring encrypted secrets as documented.

## Automate

The Vercel configuration schedules a daily run at 08:00 UTC. Signed push events can trigger an immediate run. No scheduled automation is active until a deployment is configured. Pause automation by removing/pausing the Vercel cron and uninstalling the GitHub App from target repositories.

## Capabilities and models used

- **Codex capabilities used:** repository inspection, code editing, terminal commands, GitHub source review, and test execution.
- **Model used to build this project:** Codex GPT-6 (the session model family; deployment does not expose an exact model identifier in repo metadata).
- **Runtime patch and review models:** none used during implementation; adapters support Anthropic and OpenAI-compatible APIs, and deployment chooses actual model names later. No runtime model calls or API spend occurred during this build.
- **Commits / PRs / scheduled task / skills:** add verifiable links and dates after publishing. Do not invent entries.
