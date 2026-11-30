#!/usr/bin/env bash
# Deploy the Code Mode MCP server. Run this on the Host (Linux box with node 20+ and npm).
#
#   cd codemode && ./deploy.sh
#
# It installs, rebuilds the trimmed OpenAPI document, typechecks, runs the policy tests,
# deploys the Worker, sets the two secrets, and prints the URL plus where the MCP token lives.
# Nothing secret is printed: the MCP token is written to a 0600 file, not to the terminal.
set -euo pipefail
cd "$(dirname "$0")"

say() { printf '%s\n' "$*"; }
die() { printf 'error: %s\n' "$*" >&2; exit 1; }

command -v node >/dev/null 2>&1 || die "node is required"
command -v npm  >/dev/null 2>&1 || die "npm is required"
node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 20 ? 0 : 1)' \
  || die "node 20 or newer is required"

say "== install =="
npm install --no-audit --no-fund

say "== build the trimmed OpenAPI document =="
node scripts/build-spec.mjs

say "== typecheck =="
npx tsc --noEmit

say "== policy tests =="
node --test tests/policy.test.ts

say "== deploy =="
npx wrangler deploy 2>&1 | tee /tmp/berta-codemode-deploy.log
URL=$(grep -Eo 'https://[a-zA-Z0-9.-]+\.workers\.dev' /tmp/berta-codemode-deploy.log | tail -1 || true)
[ -n "${URL}" ] || die "could not read the workers.dev URL from the deploy output"

say "== secrets =="
STATE_DIR="${HOME}/.berta-codemode"
mkdir -p "${STATE_DIR}"
chmod 700 "${STATE_DIR}"
TOKEN_FILE="${STATE_DIR}/mcp-token"
if [ -s "${TOKEN_FILE}" ]; then
  MCP_TOKEN=$(cat "${TOKEN_FILE}")
  say "reusing the MCP token already on this host"
else
  MCP_TOKEN=$(node -e 'console.log(require("crypto").randomBytes(32).toString("base64url"))')
  printf '%s' "${MCP_TOKEN}" > "${TOKEN_FILE}"
  chmod 600 "${TOKEN_FILE}"
fi

printf '%s' "${MCP_TOKEN}" | npx wrangler secret put MCP_TOKEN

GH_TOKEN="${GITHUB_TOKEN:-}"
if [ -z "${GH_TOKEN}" ] && command -v gh >/dev/null 2>&1; then
  GH_TOKEN=$(gh auth token 2>/dev/null || true)
fi
[ -n "${GH_TOKEN}" ] || die "no GitHub token: export GITHUB_TOKEN=... or sign in with gh"
printf '%s' "${GH_TOKEN}" | npx wrangler secret put GITHUB_TOKEN

say ""
say "deployed:  ${URL}/mcp"
say "health:    ${URL}/healthz"
say "MCP token: saved on this host at ${TOKEN_FILE} (mode 600, not printed)"
say ""
say "next: run the smoke test on this host —"
say "      MCP_URL=${URL}/mcp MCP_TOKEN=\$(cat ${TOKEN_FILE}) node scripts/smoke.mjs"
