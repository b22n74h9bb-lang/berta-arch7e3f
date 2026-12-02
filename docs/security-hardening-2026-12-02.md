# Security hardening — 2 December 2026

Source of findings: `security-audit-2026-12-02.md` (audit of `main` at `97c0096`).
This file records what changed and what a deploy has to know. It is not a plan.

## In this branch

| Finding | Was | Now |
|---|---|---|
| S6 | `required()` threw only when `NODE_ENV === "production"`; a process without it signed sessions with an empty HS256 key | The check is unconditional, `APP_SECRET` must be ≥ 32 characters, and the process refuses to start otherwise |
| S3 | A database outage surfaced as `401`, sending people into a re-login loop and hiding the incident | Only a rejected credential or a stale session is signed-out; anything else answers `503` |
| S1 | `plugins` and `plugin_tokens` were created by `CREATE TABLE` in request handlers, with no migration at all | `db/migrations/0003_plugins.sql` |
| S2 | `charters` was created the same way although `0001_charters.sql` existed | No DDL in `api/queries/charter.ts`; the `CharterStorageError` contract is kept by a wrapper |
| S4 | The `/api/log` rate-limit key came from `cf-connecting-ip` / `x-forwarded-for`, both caller-set | The key is the verified session or the TCP peer address; no header is trusted |
| S5 | `/api/log` accepted unauthenticated writes | Authenticated only; anonymous is opt-in via `CLIENT_LOG_ALLOW_ANONYMOUS=1` at 30 lines/min per peer |
| S7 | A 1-year JWT, and `logout` cleared only the browser cookie | `users.sessionGeneration` is minted into the token and bumped on logout; sessions are 30 days; a token minted before the bump stops verifying |
| S8 | A `console.warn` per unauthenticated request | A rejected token is not logged |
| S9 | The charter migration test compared a constant with itself | A test fails if any api module executes DDL, and reads the migration file instead |

## Deploy notes — read before shipping

1. **`APP_SECRET` must be set and ≥ 32 characters on the host**, or the app will not start. Check without printing the value: `printenv APP_SECRET | wc -c` → must be ≥ 33.
2. **Apply `0003_plugins.sql` and `0004_session_revocation.sql`** (`npm run db:push` is preferred; the SQL files exist for a host where it cannot run).
3. **Everyone signs in once more.** Tokens minted before S7 carry no generation and are rejected on purpose — honouring them is what kept year-long tokens alive.
4. Sessions last 30 days now, not a year. The cookie lifetime follows the token.

## Not fixed here

- Nothing was deployed and no migration was applied by whoever wrote this.
- `docs/eval-engine.md` still says the n8n workflow lives only on the VM; that is a separate defect.
