/**
 * Code Mode MCP server on a plain Node host — variant 2, no Cloudflare Worker.
 *
 * Same surface as src/server.ts (the Worker): `GET /healthz` for the gate, and
 * `/mcp` for an MCP client, with `search` + `execute` over a trimmed GitHub
 * OpenAPI document. The difference is where model code runs: NodeExecutor
 * (./node-executor.ts) instead of DynamicWorkerExecutor, because a Worker Loader
 * binding requires the Workers Paid plan and the owner chose not to buy it.
 *
 * The security story is unchanged and lives in ./policy.ts: the GitHub token is
 * read on this host, never enters the sandbox, and the sandbox reaches GitHub only
 * through the request function, which is GET-only and scoped to one repository.
 *
 * Environment (all secrets come from the environment, never from a file in the repo):
 *   MCP_TOKEN           bearer token an MCP client must present (required)
 *   GITHUB_TOKEN        read-only token used by the request function (required for calls)
 *   REPO_OWNER          default b22n74h9bb-lang
 *   REPO_NAME           default berta-arch7e3f
 *   PORT                default 8790
 *   HOST                default 127.0.0.1 — set 0.0.0.0 only behind a proxy you control
 *   SPEC_PATH           default ../spec/github-repo-subset.json (run `npm run spec`)
 *   EXECUTOR_TIMEOUT_MS default 30000
 */
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";

import { openApiMcpServer } from "@cloudflare/codemode/mcp";

import { createGithubRequest } from "./policy.ts";
import { NodeExecutor } from "./node-executor.ts";

const here = dirname(fileURLToPath(import.meta.url));
const MCP_ROUTE = "/mcp";
const VERSION = "1.0.0";

interface Config {
  mcpToken: string;
  githubToken: string;
  repoOwner: string;
  repoName: string;
  port: number;
  host: string;
  specPath: string;
  timeoutMs: number;
}

function readConfig(): Config {
  const env = process.env;
  return {
    mcpToken: (env.MCP_TOKEN ?? "").trim(),
    githubToken: (env.GITHUB_TOKEN ?? "").trim(),
    repoOwner: (env.REPO_OWNER ?? "b22n74h9bb-lang").trim(),
    repoName: (env.REPO_NAME ?? "berta-arch7e3f").trim(),
    port: Number.parseInt(env.PORT ?? "8790", 10),
    host: (env.HOST ?? "127.0.0.1").trim(),
    specPath: resolve(here, env.SPEC_PATH ?? "../spec/github-repo-subset.json"),
    timeoutMs: Number.parseInt(env.EXECUTOR_TIMEOUT_MS ?? "30000", 10),
  };
}

function loadSpec(path: string): { spec: Record<string, unknown>; source: string } {
  try {
    const spec = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
    return { spec, source: "bundled" };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(
      `OpenAPI document not readable at ${path} (${message}). Run \`npm run spec\` in codemode/ first, or set SPEC_PATH.`,
    );
  }
}

function json(res: import("node:http").ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(text) });
  res.end(text);
}

async function main(): Promise<void> {
  const config = readConfig();

  if (!config.mcpToken) {
    // Fail closed and loudly, exactly what api/lib/env.ts does for APP_SECRET.
    console.error("MCP_TOKEN is not set; refusing to start (an open MCP endpoint is a write path).");
    process.exit(1);
  }

  let spec: Record<string, unknown>;
  let specSource: string;
  try {
    const loaded = loadSpec(config.specPath);
    spec = loaded.spec;
    specSource = loaded.source;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }

  const policyEnv = {
    GITHUB_TOKEN: config.githubToken,
    REPO_OWNER: config.repoOwner,
    REPO_NAME: config.repoName,
  };
  const request = createGithubRequest(policyEnv);
  const executor = new NodeExecutor({ timeoutMs: config.timeoutMs });
  const scope = `/repos/${config.repoOwner}/${config.repoName}..., /user, /rate_limit`;

  const server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);

      if (url.pathname === "/healthz" && req.method === "GET") {
        json(res, 200, {
          ok: true,
          name: "berta-codemode-mcp",
          runtime: "node",
          mcp: MCP_ROUTE,
          spec: specSource,
          policy: { methods: ["GET"], scope },
          sandbox: { engine: "node:worker_threads+vm", timeoutMs: config.timeoutMs },
          githubToken: config.githubToken ? "configured" : "missing",
        });
        return;
      }

      if (url.pathname === "/" && req.method === "GET") {
        res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("berta-codemode-mcp (node) — MCP endpoint: /mcp (search + execute)\n");
        return;
      }

      if (url.pathname !== MCP_ROUTE) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("not found\n");
        return;
      }

      if ((req.headers.authorization ?? "") !== `Bearer ${config.mcpToken}`) {
        res.writeHead(401, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Bearer token required\n");
        return;
      }

      // Stateless: one server + transport per request. Model code runs in its own
      // worker thread, so two callers cannot share sandbox state.
      const mcp = openApiMcpServer({
        spec,
        executor,
        name: "berta-github",
        version: VERSION,
        description:
          "GitHub REST, GET-only, scoped to one repository. Locate operations with search, then call codemode.request({ method, path, query }) from execute.",
        request,
      });
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      res.on("close", () => {
        void transport.close().catch(() => undefined);
        void mcp.close().catch(() => undefined);
      });
      await mcp.connect(transport);
      await transport.handleRequest(req, res);
    })().catch((error) => {
      if (res.headersSent) {
        res.end();
        return;
      }
      json(res, 500, {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    });
  });

  server.listen(config.port, config.host, () => {
    console.log(
      `berta-codemode-mcp (node) listening on http://${config.host}:${config.port} — /healthz, ${MCP_ROUTE}; ` +
        `repo ${config.repoOwner}/${config.repoName}; sandbox timeout ${config.timeoutMs} ms`,
    );
  });

  const shutdown = (signal: string) => {
    console.log(`received ${signal}; closing`);
    server.close(() => process.exit(0));
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

await main();
