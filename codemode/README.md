# berta-codemode-mcp

A Code Mode MCP server exposing **`search`** and **`execute`** to an MCP client, built on
Cloudflare Code Mode (`openApiMcpServer()` from `@cloudflare/codemode/mcp`).

It publishes the GitHub REST API through that pattern:

- **`search`** runs model-written code against the OpenAPI document *inside the sandbox* and
  returns only the operations the caller asked for. The document never enters the model context.
- **`execute`** runs model-written code that reaches GitHub only through `codemode.request()`.
  The GitHub token is added by the host callback; it is never in the sandbox, in a tool result,
  or in the spec document.
- The sandbox has **no outbound network** (`DynamicWorkerExecutor` defaults to
  `globalOutbound: null`), so generated code cannot take the credential anywhere.

This is a separate deployable from the app; it shares the repository only as transport.

## Policy

Enforced in [`src/policy.ts`](src/policy.ts), tested in [`tests/policy.test.ts`](tests/policy.test.ts):

| Rule | Value |
| --- | --- |
| Methods | `GET` only — writes are refused before any network call |
| Paths | one repository (`REPO_OWNER/REPO_NAME`) plus `/user` and `/rate_limit` |
| Traversal | `..` refused; paths must start with `/` |
| Missing token | fails closed |
| Result size | ~6,000 tokens, then `--- TRUNCATED ---` (Code Mode default) |
| Execution timeout | 30 s |

Writes are off on purpose. Turning them on is a separate, named decision — the request callback
is where per-operation approval would have to go, because `openApiMcpServer()` does not provide
durable approval for each request inside `execute`.

## The OpenAPI document

The official GitHub document is 14.3 MB / 842 paths and parses to hundreds of MB — it does not
fit a Worker isolate. `scripts/build-spec.mjs` trims it at build time to the read surface this
instance may use anyway (130 paths) and prunes `components` to the schemas those operations
reference: **748 KB**, bundled with the Worker. `SPEC_URL` overrides it at runtime for testing.

The trimmed document is generated, not committed (`.gitignore`), because it is a build artifact:
`deploy.sh` runs the build before it typechecks. Running `npm run typecheck` on a clean checkout
without `npm run spec` first will fail on the missing `spec/` file — that order matters.

## Deploy (on the Host)

```bash
cd codemode
./deploy.sh
```

It installs, rebuilds the spec, typechecks, runs the policy tests, deploys, sets
`MCP_TOKEN` and `GITHUB_TOKEN` as Worker secrets, and prints the URL. The MCP token is
generated locally and saved to `~/.berta-codemode/mcp-token` (mode 600) — not printed.

Secrets, if you prefer doing it by hand:

```bash
npx wrangler secret put MCP_TOKEN      # bearer token MCP clients must present
npx wrangler secret put GITHUB_TOKEN   # read-only token; stays in the Worker
```

## Connect

MCP endpoint: `https://berta-codemode-mcp.<your-subdomain>.workers.dev/mcp`
Health (no auth): `https://berta-codemode-mcp.<your-subdomain>.workers.dev/healthz`

Client config, e.g. a Cloudflare Agents-style entry:

```json
{
  "mcpServers": {
    "berta-github": {
      "type": "http",
      "url": "https://berta-codemode-mcp.<your-subdomain>.workers.dev/mcp",
      "headers": { "Authorization": "Bearer <MCP_TOKEN>" }
    }
  }
}
```

A typical call is one outer tool call: `search` to find the operation, then `execute` with
`codemode.request({ method: "GET", path: "/repos/<owner>/<repo>/issues", query: { state: "open" } })`
and code that returns only the fields you need.

## Smoke test

From any machine with node 20+ and network:

```bash
MCP_URL=https://berta-codemode-mcp.<subdomain>.workers.dev/mcp MCP_TOKEN=... node scripts/smoke.mjs
```

It asserts, in order: the client connects; the server exposes `search` and `execute`; a program
runs against the spec; a program calls GitHub and only the result comes back; the sandbox has no
outbound network; a write is refused by policy. Exit 0 and `SMOKE PASS` is the receipt.

## Verification status

| Check | Where | Result |
| --- | --- | --- |
| `tsc --noEmit` (TS 5.9) | seat, 2026-11-30 | exit 0 |
| `node --test tests/policy.test.ts` | seat | 10/10 pass |
| spec build | seat | 842 → 130 paths, 748 KB |
| clean-clone build of this branch | seat | see receipt in the Slack thread |
| bundle + deploy | Host | pending — Ariel runs `./deploy.sh` |
| live MCP smoke | Host or seat | pending |

`package-lock.json` is intentionally not committed for this subproject; `npm install` resolves
fresh, so pin exact versions (or commit the lock) once this becomes load-bearing.

Code Mode itself is marked experimental by Cloudflare.
