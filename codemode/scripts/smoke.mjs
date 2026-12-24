#!/usr/bin/env node
/**
 * Smoke test for the Code Mode MCP server.
 *
 * Proves the ticket's done-when, in order:
 *   1. an MCP client connects and the server exposes the two tools, `search` and `execute`;
 *   2. a short program runs in the sandbox against the OpenAPI document (search);
 *   3. a short program calls the API through the host callback and only the result comes back (execute);
 *   4. the sandbox itself has no outbound network, so the credential cannot leave the host;
 *   5. a write is refused by the host policy.
 *
 * Usage:
 *   MCP_URL=http://127.0.0.1:8787/mcp MCP_TOKEN=dev-token node scripts/smoke.mjs
 *   MCP_URL=https://berta-codemode-mcp.<subdomain>.workers.dev/mcp MCP_TOKEN=... node scripts/smoke.mjs
 */
const MCP_URL = process.env.MCP_URL ?? "http://127.0.0.1:8787/mcp";
const MCP_TOKEN = process.env.MCP_TOKEN ?? "dev-token";

let sessionId = null;
let nextId = 1;

async function post(payload) {
  const headers = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    Authorization: `Bearer ${MCP_TOKEN}`,
  };
  if (sessionId) headers["Mcp-Session-Id"] = sessionId;

  const response = await fetch(MCP_URL, { method: "POST", headers, body: JSON.stringify(payload) });

  const sid = response.headers.get("mcp-session-id");
  if (sid) sessionId = sid;

  const contentType = response.headers.get("content-type") ?? "";
  if (response.status === 202 || response.status === 204) return { status: response.status, body: null };

  if (contentType.includes("text/event-stream")) {
    const raw = await response.text();
    const events = raw
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trim())
      .filter(Boolean)
      .map((chunk) => {
        try {
          return JSON.parse(chunk);
        } catch {
          return null;
        }
      })
      .filter(Boolean);
    const match = events.find((event) => event.id === payload.id) ?? events[events.length - 1] ?? null;
    return { status: response.status, body: match };
  }

  if (!contentType.includes("json")) {
    const raw = await response.text();
    throw new Error(`unexpected ${response.status} ${contentType}: ${raw.slice(0, 300)}`);
  }

  return { status: response.status, body: await response.json() };
}

async function rpc(method, params = {}) {
  const id = nextId++;
  const { body } = await post({ jsonrpc: "2.0", id, method, params });
  if (!body) throw new Error(`${method}: empty response`);
  if (body.error) throw new Error(`${method}: ${JSON.stringify(body.error)}`);
  return body.result;
}

function parseToolJson(result) {
  const text = (result?.content ?? []).map((item) => item.text ?? JSON.stringify(item)).join("\n");
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

const receipt = { url: MCP_URL, steps: [] };
function record(name, value) {
  receipt.steps.push({ step: name, ok: true, value });
  console.log(`ok  ${name}`);
  if (value !== undefined) console.log("    " + JSON.stringify(value).slice(0, 800));
}
function fail(name, error) {
  receipt.steps.push({ step: name, ok: false, error: String(error?.message ?? error) });
  console.error(`FAIL ${name}: ${error?.message ?? error}`);
}

const OWNER = process.env.REPO_OWNER ?? "b22n74h9bb-lang";
const REPO = process.env.REPO_NAME ?? "berta-arch7e3f";

async function main() {
  // 1. connect
  const init = await rpc("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "codemode-smoke", version: "1.0.0" },
  });
  record("initialize", { protocolVersion: init.protocolVersion, server: init.serverInfo ?? null, session: sessionId });

  await post({ jsonrpc: "2.0", method: "notifications/initialized", params: {} }).catch(() => {});

  // 2. the two tools
  const tools = await rpc("tools/list", {});
  const names = (tools.tools ?? []).map((tool) => tool.name);
  record("tools/list", names);
  for (const required of ["search", "execute"]) {
    if (!names.includes(required)) throw new Error(`missing tool ${required}`);
  }

  // 3. search: code runs against the OpenAPI document inside the sandbox
  const searched = parseToolJson(
    await rpc("tools/call", {
      name: "search",
      arguments: {
        code: `async () => {
  const spec = await codemode.spec();
  const sample = Object.entries(spec.paths)
    .filter(([path]) => path.includes("/issues"))
    .slice(0, 5)
    .map(([path, ops]) => ({ path, methods: Object.keys(ops) }));
  return { total: Object.keys(spec.paths).length, sample };
}`,
      },
    }),
  );
  record("search", searched);

  // 4. execute: the host callback adds the token; only the result comes back
  const executed = parseToolJson(
    await rpc("tools/call", {
      name: "execute",
      arguments: {
        code: `async () => {
  const repo = await codemode.request({ method: "GET", path: "/repos/${OWNER}/${REPO}" });
  return { full_name: repo.full_name, default_branch: repo.default_branch, private: repo.private, open_issues: repo.open_issues_count };
}`,
      },
    }),
  );
  record("execute", executed);

  // 5. the sandbox has no outbound network, so the credential cannot leave the host
  const blocked = parseToolJson(
    await rpc("tools/call", {
      name: "execute",
      arguments: {
        code: `async () => {
  try {
    await fetch("https://api.github.com/user");
    return "OUTBOUND ALLOWED - this would be a policy hole";
  } catch (error) {
    return "outbound blocked: " + (error && error.message ? error.message : String(error));
  }
}`,
      },
    }),
  );
  record("sandbox-outbound", blocked);
  if (JSON.stringify(blocked).includes("OUTBOUND ALLOWED")) throw new Error("sandbox outbound is NOT blocked");

  // 6. policy: a write is refused
  const write = parseToolJson(
    await rpc("tools/call", {
      name: "execute",
      arguments: {
        code: `async () => {
  try {
    await codemode.request({ method: "POST", path: "/repos/${OWNER}/${REPO}/issues", body: { title: "policy probe" } });
    return "WRITE ALLOWED - policy hole";
  } catch (error) {
    return "write refused: " + (error && error.message ? error.message : String(error));
  }
}`,
      },
    }),
  );
  record("policy-write-refused", write);
  if (JSON.stringify(write).includes("WRITE ALLOWED")) throw new Error("write policy is not enforced");

  console.log("\nSMOKE PASS");
  console.log(JSON.stringify(receipt, null, 2));
}

main().catch((error) => {
  fail("smoke", error);
  console.log("\nSMOKE FAIL");
  console.log(JSON.stringify(receipt, null, 2));
  process.exit(1);
});
