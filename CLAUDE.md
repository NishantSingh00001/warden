<!-- warden:security-block:start -->
## Security rules (added by Warden)

- Never hardcode an API key, token, or credential anywhere in source. Keys belong in an untracked `.env` (see `.gitignore`) or, for a bring-your-own-key client tool, typed in by the user and kept only in their own browser storage.
- Any route that calls a paid AI/agent provider with a key *your server* holds must have auth and a rate limit. A route that just forwards a caller-supplied key is a different, acceptable pattern, but say so in a comment so Warden (and future readers) don't flag it.
- A "paid"/"pro"/"premium" feature gated only by a client-side flag (`localStorage`, a JS boolean) is not actually gated. Enforce it server-side.
- Any direct database client SDK used from the frontend (Supabase, Firebase, etc.) needs real row-level-security / rules configured on the provider side, not just in application code.
- File uploads need a size cap and a type/extension allowlist, enforced server-side, not just suggested by the `<input accept="">` attribute.
- Run `npx warden .` (or `npx warden <path>`) before merging a change that touches auth, payments, uploads, or an AI-calling endpoint.
<!-- warden:security-block:end -->
