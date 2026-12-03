/**
 * Code Mode MCP server — search + execute, publishing the GitHub REST API.
 *
 * Why this shape (Cloudflare Code Mode, "Publish a large API with search and execute"):
 *   - the OpenAPI document lives inside the sandbox, so only what `search` code returns
 *     ever enters the caller's context;
 *   - `execute` runs model-written JavaScript in an isolated Worker whose outbound network
 *     is blocked by default (DynamicWorkerExecutor, globalOutbound: null), so that code
 *     reaches GitHub only through `codemode.request()`;
 *   - the GitHub token stays in this Worker (`GITHUB_TOKEN` secret) and is added by the
 *     host callback in ./policy.ts. It never enters the sandbox, a tool result, or the spec.
 *
 * Policy (deliberate, not incidental): GET only; paths restricted to one repository plus
 * /user and /rate_limit. See ./policy.ts and ../tests/policy.test.ts.
 */
import { DynamicWorkerExecutor } from "@cloudflare/codemode";
import { openApiMcpServer } from "@cloudflare/codemode/mcp";
import { createLegacyMcpHandler } from "agents/mcp";

import { createGithubRequest, repoPrefix, type PolicyEnv } from "./policy.ts";
import bundledSpec from "../spec/github-repo-subset.json";

const EXECUTOR_TIMEOUT_MS = 30_000;
const MCP_ROUTE = "/mcp";

export interface Env extends PolicyEnv {
  LOADER: WorkerLoader;
  /** Bearer token an MCP client must present. Secret. */
  MCP_TOKEN?: string;
  /** Optional override: fetch another OpenAPI document at runtime instead of the bundled one. */
  SPEC_URL?: string;
}

/**
 * The official GitHub document is 14 MB and would not fit a Worker isolate, so the default
 * is a build-time trimmed subset (scripts/build-spec.mjs). SPEC_URL is for testing another
 * document; bundled stays the production default.
 */
let specCache: { url: string; spec: Record<string, unknown> } | null = null;
let specInflight: Promise<Record<string, unknown>> | null = null;

async function loadSpec(env: Env): Promise<Record<string, unknown>> {
  const url = (env.SPEC_URL ?? "").trim();
  if (!url) return bundledSpec as unknown as Record<string, unknown>;
  if (specCache && specCache.url === url) return specCache.spec;
  if (!specInflight) {
    specInflight = (async () => {
      const response = await fetch(url, {
        headers: { "User-Agent": "berta-codemode-mcp" },
        cf: { cacheEverything: true, cacheTtl: 43_200 },
      } as RequestInit);
      if (!response.ok) {
        throw new Error(`OpenAPI document fetch failed: ${response.status} from ${url}`);
      }
      const spec = (await response.json()) as Record<string, unknown>;
      specCache = { url, spec };
      return spec;
    })().finally(() => {
      specInflight = null;
    });
  }
  return specInflight;
}

function text(body: string, status = 200, contentType = "text/plain; charset=utf-8"): Response {
  return new Response(body, { status, headers: { "Content-Type": contentType } });
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/healthz") {
      let scope = "unconfigured";
      try {
        scope = `${repoPrefix(env)}..., /user, /rate_limit`;
      } catch {
        // reported as unconfigured
      }
      return text(
        JSON.stringify({
          ok: true,
          name: "berta-codemode-mcp",
          mcp: MCP_ROUTE,
          spec: (env.SPEC_URL ?? "").trim() ? "remote" : "bundled",
          policy: { methods: ["GET"], scope },
        }),
        200,
        "application/json",
      );
    }

    if (url.pathname === "/") {
      return text("berta-codemode-mcp — MCP endpoint: /mcp (search + execute)\n");
    }

    if (url.pathname !== MCP_ROUTE) return text("not found\n", 404);

    if (!env.MCP_TOKEN) {
      return text("MCP_TOKEN is not configured on the host\n", 500);
    }
    if ((request.headers.get("Authorization") ?? "") !== `Bearer ${env.MCP_TOKEN}`) {
      return text("Bearer token required\n", 401);
    }

    let spec: Record<string, unknown>;
    try {
      spec = await loadSpec(env);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return text(`OpenAPI document unavailable: ${message}\n`, 502);
    }

    const server = openApiMcpServer({
      spec,
      executor: new DynamicWorkerExecutor({ loader: env.LOADER, timeout: EXECUTOR_TIMEOUT_MS }),
      name: "berta-github",
      version: "1.0.0",
      description:
        "GitHub REST, GET-only, scoped to one repository. Locate operations with search, then call codemode.request({ method, path, query }).",
      request: createGithubRequest(env),
    });

    return createLegacyMcpHandler(server, { route: MCP_ROUTE })(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
