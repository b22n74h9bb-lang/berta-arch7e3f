/**
 * Host-side request policy for the Code Mode server.
 *
 * This module is the whole authorization story: model-written sandbox code can only reach
 * GitHub through this function, and this function decides what it may touch. The token is
 * read from the environment here and never returned to the caller.
 *
 * Kept free of Worker-only imports so it can be unit-tested with plain `node --test`.
 */

export interface PolicyEnv {
  /** Read-only GitHub token. Secret. */
  GITHUB_TOKEN?: string;
  REPO_OWNER?: string;
  REPO_NAME?: string;
}

export interface RequestOptions {
  method: string;
  path: string;
  query?: Record<string, string | number | boolean | undefined>;
  body?: unknown;
  contentType?: string;
  rawBody?: boolean;
}

export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

export const API_ORIGIN = "https://api.github.com";

/** The only non-repository reads this instance allows. */
const GLOBAL_READS = new Set(["/user", "/rate_limit"]);

export function repoPrefix(env: PolicyEnv): string {
  const owner = (env.REPO_OWNER ?? "").trim();
  const name = (env.REPO_NAME ?? "").trim();
  if (!owner || !name) {
    throw new Error("REPO_OWNER and REPO_NAME must be configured on the host");
  }
  return `/repos/${owner}/${name}`;
}

export function isAllowedPath(env: PolicyEnv, path: string): boolean {
  if (GLOBAL_READS.has(path)) return true;
  const prefix = repoPrefix(env);
  return path === prefix || path.startsWith(`${prefix}/`);
}

export function createGithubRequest(env: PolicyEnv, fetchImpl: FetchLike = fetch) {
  return async (options: RequestOptions): Promise<unknown> => {
    const token = env.GITHUB_TOKEN;
    if (!token) throw new Error("GITHUB_TOKEN is not configured on the host");

    if (options.method !== "GET") {
      throw new Error(
        `Refused: ${options.method} is outside this instance's policy (GET only). Enabling writes is a separate, named decision.`,
      );
    }
    if (typeof options.path !== "string" || !options.path.startsWith("/")) {
      throw new Error("API path must start with a slash");
    }
    if (options.path.includes("..")) {
      throw new Error("Refused: path traversal");
    }
    if (!isAllowedPath(env, options.path)) {
      throw new Error(
        `Refused by path policy: allowed are GET ${repoPrefix(env)}..., /user and /rate_limit (got ${options.path})`,
      );
    }

    const url = new URL(`${API_ORIGIN}${options.path}`);
    for (const [key, value] of Object.entries(options.query ?? {})) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }

    const response = await fetchImpl(url, {
      method: options.method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "berta-codemode-mcp",
      },
    });

    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw new Error(
        `GitHub ${options.method} ${options.path} -> ${response.status}${detail ? `: ${detail.slice(0, 300)}` : ""}`,
      );
    }
    if (response.status === 204) return null;

    const contentType = response.headers.get("Content-Type") ?? "";
    return contentType.includes("application/json") ? await response.json() : await response.text();
  };
}
