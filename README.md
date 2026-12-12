# Warden

A deterministic CLI that audits a repo for the 5 most common "vibe-coded" security
mistakes, and can write a hardening kit straight into it. No LLM calls, no network
access, no dependencies beyond Node's standard library — it runs offline and finishes
in well under a second on a typical project.

## The 5 checks

1. **Secrets in frontend code** — hardcoded API keys/tokens (AWS, Stripe, GitHub,
   OpenAI, Anthropic, Slack, private key blocks, and a generic `NAME = "secret"`
   pattern) committed into code that ships to the browser.
2. **Data access without rules** — a Supabase/Firebase client SDK used directly from
   frontend code, with no row-level-security policy or rules file anywhere in the repo.
3. **Unlimited uploads** — an upload handler (multer, formidable, busboy, a raw file
   input) with no size or type limit nearby.
4. **Paid features unchecked on the server** — a "pro"/"premium"/"plan"/"tier"/
   "license"/"subscription"/"unlock" flag read from `localStorage` with nothing
   server-side backing it up. (Anyone can flip this from devtools.)
5. **Uncapped AI/agent endpoints** — a backend route that calls an AI provider
   (OpenAI, Anthropic, Gemini, Groq, Mistral, OpenRouter) using a key your server
   holds, with no auth or rate limit guard. Bring-your-own-key patterns are
   recognized and excluded.

These are heuristic pattern matches, meant to point you at the right files fast —
not a certified audit. Read each finding before trusting or dismissing it.

## Usage

```
npx warden .                    # audit the current directory, human-readable output
npx warden ../some-repo         # audit another path
npx warden . --json             # machine-readable output
npx warden . --md               # markdown output (pipe into SECURITY_REVIEW.md)
npx warden . --fix              # also write the hardening kit (see below)
npx warden . --fail-on=high     # exit 1 if any high-severity finding exists (for CI)
```

## The hardening kit (`--fix`)

Writing `--fix` adds, idempotently (safe to re-run):

- `.github/workflows/gitleaks.yml` — a gitleaks GitHub Action that scans every push/PR
- `.gitignore` entries for `.env`, `.env.*`, `.DS_Store`
- `SECURITY_REVIEW.md` — regenerated fresh from the latest scan every time
- A security-rules block appended to `CLAUDE.md` (wrapped in HTML comment markers so
  re-running never duplicates it)

## Development

```
npm test        # unit + integration tests (node:test, no extra deps)
npm start -- .   # same as npx warden .
```

Warden audits itself on every release and ships clean.

## Warden Autopilot (opt-in GitHub App)

An optional App layer is in [`autopilot/`](autopilot/README.md). It runs only for installed repositories that add an explicit `.warden-autopilot.json` opt-in. It reuses the five checks above; issue-only cases stay issues, while pull requests require a constrained patch, a separate model review, and a separately isolated test executor. See the Autopilot setup and limitations before deployment.

