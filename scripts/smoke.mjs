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

async function post(payload, { expectEvent = false } = {}) {
  const headers = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    Authorization: `Bearer ${MCP_TOKEN}`,
  };
  if (sessionId) headers["Mcp-Session-Id"] = sessionId;

  const response = await fetch(MCP_URL, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
  });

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

  const body = await response.json();
  if (expectEvent && body === null) return { status: response.status, body: null };
  return { status: response.status, body };
}

async function rpc(method, params = {}) {
  const id = nextId++;
  const { body } = await post({ jsonrpc: "2.0", id, method, params });
  if (!body) throw new Error(`${method}: empty response`);
  if (body.error) throw new Error(`${method}: ${JSON.stringify(body.error)}`);
  return body.result;
}

function toolResultText(result) {
  const parts = result?.content?.map((item) => item.text ?? JSON.stringify(item)) ?? [];
  return parts.join("\n");
}

function parseToolJson(result) {
  const text = toolResultText(result);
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

async function main() {
  // 1. connect
  const init = await rpc("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "codemode-smoke", version: "1.0.0" },
  });
  record("initialize", { protocolVersion: init.protocolVersion, server: init.serverInfo ?? null, session: sessionId });

  await post({ jsonrpc: "2.0", method: "notifications/initialized", params: {} }).catch(() => {});

  // 2. tools
  const tools = await rpc("tools/list", {});
  const names = (tools.tools ?? []).map((tool) => tool.name);
  record("tools/list", names);
  for (const required of ["search", "execute"]) {
    if (!names.includes(required)) throw new Error(`missing tool ${required}`);
  }

  // 3. search: code runs against the OpenAPI document inside the sandbox
  const searchCall = await rpc("tools/call", {
    name: "search",
    arguments: {
      code: `async () => {
  const spec = await codemode.spec();
  const paths = Object.entries(spec.paths)
    .filter(([path]) => path.includes("/issues"))
    .slice(0, 5)
    .map(([path, ops]) => ({ path, methods: Object.keys(ops) }));
  return { total: Object.keys(spec.paths).length, sample: paths };
}`,
    },
  });
  const searched = parseToolJson(searchCall);
  record("search", searched);

  // 4. execute: host callback adds the token; only the result comes back
  const executeCall = await rpc("tools/call", {
    name: "execute",
    arguments: {
      code: `async () => {
  const repo = await codemode.request({ method: "GET", path: "/repos/${process.env.REPO_OWNER ?? "b22n74h9bb-lang"}/${process.env.REPO_NAME ?? "berta-arch7e3f"}" });
  return { full_name: repo.full_name, default_branch: repo.default_branch, private: repo.private, open_issues: repo.open_issues_count };
}`,
    },
  });
  const executed = parseToolJson(executeCall);
  record("execute", executed);

  // 5. the sandbox has no outbound network: the credential cannot leave the host
  const blockedCall = await rpc("tools/call", {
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
  });
  const blocked = parseToolJson(blockedCall);
  record("sandbox-outbound", blocked);
  if (JSON.stringify(blocked).includes("OUTBOUND ALLOWED")) throw new Error("sandbox outbound is NOT blocked");

  // 6. policy: a write must be refused
  const writeCall = await rpc("tools/call", {
    name: "execute",
    arguments: {
      code: `async () => {
  try {
    await codemode.request({ method: "POST", path: "/repos/${process.env.REPO_OWNER ?? "b22n74h9bb-lang"}/${process.env.REPO_NAME ?? "berta-arch7e3f"}/issues", body: { title: "policy probe" } });
    return "WRITE ALLOWED - policy hole";
  } catch (error) {
    return "write refused: " + (error && error.message ? error.message : String(error));
  }
}`,
    },
  });
  const write = parseToolJson(writeCall);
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
