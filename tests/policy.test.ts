/**
 * Policy tests — the authorization boundary of the Code Mode server.
 * Run: node --test tests/policy.test.ts
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { createGithubRequest, isAllowedPath, repoPrefix, type FetchLike } from "../src/policy.ts";

const ENV = {
  GITHUB_TOKEN: "test-token-value",
  REPO_OWNER: "b22n74h9bb-lang",
  REPO_NAME: "berta-arch7e3f",
};

function fakeFetch(response: Response | Error): { impl: FetchLike; calls: Array<{ url: URL; init?: RequestInit }> } {
  const calls: Array<{ url: URL; init?: RequestInit }> = [];
  const impl: FetchLike = async (input, init) => {
    const url = input instanceof URL ? input : new URL(String(input));
    calls.push({ url, init });
    if (response instanceof Error) throw response;
    return response;
  };
  return { impl, calls };
}

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

test("prefix comes from the environment", () => {
  assert.equal(repoPrefix(ENV), "/repos/b22n74h9bb-lang/berta-arch7e3f");
  assert.throws(() => repoPrefix({}), /REPO_OWNER and REPO_NAME/);
});

test("allowed paths: the configured repo, its children, and the two global reads", () => {
  assert.ok(isAllowedPath(ENV, "/repos/b22n74h9bb-lang/berta-arch7e3f"));
  assert.ok(isAllowedPath(ENV, "/repos/b22n74h9bb-lang/berta-arch7e3f/issues/24/comments"));
  assert.ok(isAllowedPath(ENV, "/user"));
  assert.ok(isAllowedPath(ENV, "/rate_limit"));
});

test("refused paths: other repositories and lookalike prefixes", () => {
  assert.ok(!isAllowedPath(ENV, "/repos/b22n74h9bb-lang/berta-arch7e3f-other"));
  assert.ok(!isAllowedPath(ENV, "/repos/someone/else"));
  assert.ok(!isAllowedPath(ENV, "/orgs/b22n74h9bb-lang/repos"));
  assert.ok(!isAllowedPath(ENV, "/search/code"));
});

test("GET inside the repo reaches GitHub with the token in the header only", async () => {
  const { impl, calls } = fakeFetch(jsonResponse({ full_name: "b22n74h9bb-lang/berta-arch7e3f", default_branch: "main" }));
  const request = createGithubRequest(ENV, impl);

  const result = (await request({
    method: "GET",
    path: "/repos/b22n74h9bb-lang/berta-arch7e3f",
  })) as Record<string, unknown>;

  assert.equal(result.default_branch, "main");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url.toString(), "https://api.github.com/repos/b22n74h9bb-lang/berta-arch7e3f");
  const headers = calls[0].init?.headers as Record<string, string>;
  assert.equal(headers.Authorization, "Bearer test-token-value");
  // The token is not part of the value handed back to the sandbox.
  assert.ok(!JSON.stringify(result).includes("test-token-value"));
});

test("query parameters are encoded onto the URL", async () => {
  const { impl, calls } = fakeFetch(jsonResponse([]));
  const request = createGithubRequest(ENV, impl);
  await request({
    method: "GET",
    path: "/repos/b22n74h9bb-lang/berta-arch7e3f/issues",
    query: { state: "open", per_page: 5, labels: undefined },
  });
  assert.equal(calls[0].url.searchParams.get("state"), "open");
  assert.equal(calls[0].url.searchParams.get("per_page"), "5");
  assert.equal(calls[0].url.searchParams.has("labels"), false);
});

test("writes are refused before any network call", async () => {
  const { impl, calls } = fakeFetch(jsonResponse({}));
  const request = createGithubRequest(ENV, impl);
  await assert.rejects(
    () =>
      request({
        method: "POST",
        path: "/repos/b22n74h9bb-lang/berta-arch7e3f/issues",
        body: { title: "probe" },
      }),
    /GET only/,
  );
  assert.equal(calls.length, 0);
});

test("foreign paths and traversal are refused before any network call", async () => {
  const { impl, calls } = fakeFetch(jsonResponse({}));
  const request = createGithubRequest(ENV, impl);
  await assert.rejects(() => request({ method: "GET", path: "/repos/someone/else/issues" }), /path policy/);
  await assert.rejects(
    () => request({ method: "GET", path: "/repos/b22n74h9bb-lang/berta-arch7e3f/../../user/repos" }),
    /path traversal/,
  );
  await assert.rejects(() => request({ method: "GET", path: "repos/x" }), /must start with a slash/);
  assert.equal(calls.length, 0);
});

test("a missing token fails closed", async () => {
  const { impl, calls } = fakeFetch(jsonResponse({}));
  const request = createGithubRequest({ ...ENV, GITHUB_TOKEN: undefined }, impl);
  await assert.rejects(() => request({ method: "GET", path: "/user" }), /GITHUB_TOKEN is not configured/);
  assert.equal(calls.length, 0);
});

test("upstream errors surface with the status, and 204 becomes null", async () => {
  const failing = fakeFetch(new Response("Not Found", { status: 404 }));
  await assert.rejects(
    () => createGithubRequest(ENV, failing.impl)({ method: "GET", path: "/user" }),
    /-> 404/,
  );

  const empty = fakeFetch(new Response(null, { status: 204 }));
  assert.equal(await createGithubRequest(ENV, empty.impl)({ method: "GET", path: "/user" }), null);
});

test("non-JSON responses come back as text", async () => {
  const { impl } = fakeFetch(new Response("plain body", { status: 200, headers: { "Content-Type": "text/plain" } }));
  assert.equal(await createGithubRequest(ENV, impl)({ method: "GET", path: "/user" }), "plain body");
});
