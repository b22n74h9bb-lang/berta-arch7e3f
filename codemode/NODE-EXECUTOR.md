# Node executor — Code Mode without Workers Paid

Variant 2 of TICKET-1130-CODEMODE. The owner chose it on 30 Nov: no new subscription.
Cloudflare's `DynamicWorkerExecutor` needs a **Worker Loader** binding, and that is sold
only with the Workers Paid plan, so the same Code Mode server runs here with a sandbox
built on `node:worker_threads` + `node:vm` instead.

Everything else is unchanged from `src/server.ts`: the OpenAPI document lives inside the
sandbox, only what `search` returns reaches the caller, and the GitHub token stays on the
host and is added by `src/policy.ts`. Policy is **GET only**, one repository plus `/user`
and `/rate_limit`.

## What runs where

| Piece | File | Runtime |
| --- | --- | --- |
| Executor (the sandbox) | `src/node-executor.ts` | one worker thread per call |
| The boundary itself | `src/node-sandbox.mjs` | `vm` context, no host functions |
| HTTP + MCP wiring | `src/node-main.ts` | plain `node:http`, Streamable HTTP |
| Policy, token, allowlist | `src/policy.ts` | unchanged from the Worker build |
| Worker build (variant 1) | `src/server.ts` | unchanged, still deployable |

`NodeExecutor` implements the same contract as `DynamicWorkerExecutor`:
`execute(code, providers)` returns `{ result, error?, logs? }` and never throws. It accepts
both code shapes the library produces — an `async` arrow function, or a body ending in
`return` — and rejects reserved or duplicate provider names before running anything.

## How the boundary holds

1. Model code runs in a `node:vm` context created with
   `codeGeneration: { strings: false, wasm: false }`, so `eval` and `Function(...)` cannot
   compile anything.
2. The only capability inside is one frozen namespace per provider. Its methods are
   **sandbox-realm** functions that post JSON to the parent thread.
3. The transport functions are captured by a prelude and deleted from the global object
   before model code runs. No host function object is ever reachable, so
   `fn.constructor("return process")()` has nothing to start from.
4. The thread is **terminated on timeout** (default 30 s). A synchronous infinite loop
   cannot be interrupted from the thread that runs it, so the kill comes from outside.
   This is verified by a test that runs `while (true) {}` and expects the timeout.
5. Arguments and results cross the boundary as JSON with size limits (512 KiB per tool
   call, 256 KiB per result).

### Limits, stated plainly

- `node:vm` is **hardening, not a hypervisor**. It holds as long as no host function leaks
  into the sandbox, and this module is written so none does — but a Worker isolate is the
  stronger boundary and is what the $5/month plan buys. If this server is ever exposed to
  untrusted *people* rather than to our own MCP clients, move it back to a Worker.
- Secrets are protected by placement, not by the sandbox: the GitHub token is only in the
  parent thread's request function. A sandbox escape would still not find it in the
  sandbox's memory; it would have to call `codemode.request`, which the policy limits.

## Run

```bash
cd codemode
npm ci
npm run spec                       # generates spec/github-repo-subset.json (git-ignored)

MCP_TOKEN=<token for the MCP client> \
GITHUB_TOKEN=<read-only token> \
HOST=127.0.0.1 PORT=8790 \
node src/node-main.ts
```

`GET /healthz` (no auth) answers:

```json
{"ok":true,"name":"berta-codemode-mcp","runtime":"node","mcp":"/mcp",
 "spec":"bundled","policy":{"methods":["GET"],"scope":"/repos/b22n74h9bb-lang/berta-arch7e3f..., /user, /rate_limit"},
 "sandbox":{"engine":"node:worker_threads+vm","timeoutMs":30000},"githubToken":"configured"}
```

`/mcp` requires `Authorization: Bearer $MCP_TOKEN` and answers 401 without it. It is
stateless: one MCP server and transport per request, and each `execute` gets its own
thread, so two callers never share sandbox state.

Config: `MCP_TOKEN` (required — the server refuses to start without it), `GITHUB_TOKEN`,
`REPO_OWNER`, `REPO_NAME`, `PORT`, `HOST`, `SPEC_PATH`, `EXECUTOR_TIMEOUT_MS`.

## Verified (seat, 03.12 11:5x +08 — outputs, not claims)

| Check | Result |
| --- | --- |
| `node --test tests/policy.test.ts` | 10 / 10 pass |
| `node --test tests/node-executor.test.ts` | **15 / 15 pass**, including: sync infinite loop killed at 302 ms; never-settling promise timed out; slow host tool timed out; `fetch`/`process`/`require` all `undefined` in the sandbox; `Function("return 1")` refused; a provider method's `.constructor` cannot produce a host-realm `process`; 500-byte result limit; reserved/duplicate provider names refused |
| server boot | `/healthz` returned the JSON above verbatim |
| `POST /mcp` without bearer | `401` |
| MCP `initialize` | `200`, serverInfo `berta-github`, protocol `2025-06-18` |
| `tools/list` | `search, execute` |
| `execute` → real GitHub GET in policy | returned `{"full_name":"b22n74h9bb-lang/berta-arch7e3f","private":false,"default_branch":"main"}` |
| `execute` → path outside policy | `Refused by path policy: allowed are GET /repos/b22n74h9bb-lang/berta-arch7e3f..., /user and /rate_limit` |
| `execute` → `POST` | `Refused: POST is outside this instance's policy (GET only)` |
| `search` over the 130-path spec (`$ref` resolution) | 182 ms, returned `/repos/{owner}/{repo}/contents/{path}` |

## Not verified here

- No deploy on the Host and no `systemd` unit — that is a Host action (Ariel's seat, or the
  owner). Nothing in this directory has been started on the house VM.
- No real MCP client (Berta's connector) has been pointed at it; the client in the smoke
  above is a script in this seat.
- No CI job yet: adding `.github/workflows/` needs the connector's `workflow` scope, which
  it does not have (`Forbidden: insufficient scopes`). The job file is ready in the PR body
  so it can be added in one paste.
