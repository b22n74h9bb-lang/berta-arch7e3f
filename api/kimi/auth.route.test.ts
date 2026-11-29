import { afterEach, describe, expect, it, vi } from "vitest";

const originalEnv = { ...process.env };
const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
  vi.resetModules();
  process.env = { ...originalEnv };
});

function setBaseEnv() {
  process.env.APP_ID = "app";
  process.env.APP_SECRET = "app-secret";
  process.env.DATABASE_URL = "mysql://berta:berta@127.0.0.1:3306/berta";
  process.env.KIMI_AUTH_URL = "https://auth.example";
  process.env.KIMI_OPEN_URL = "https://open.example";
  process.env.KIMI_OAUTH_REDIRECT_URL = "https://app.bertapp.life/api/oauth/callback";
  process.env.NODE_ENV = "test";
}

function tokenExchangeCalls(fetchMock: ReturnType<typeof vi.fn>) {
  return fetchMock.mock.calls.filter(([url, init]) => {
    const href = String(url);
    const method = String((init as RequestInit | undefined)?.method ?? "GET").toUpperCase();
    return href.includes("/api/oauth/token") && method === "POST";
  });
}

function redirectUriFromTokenCall(call: unknown[]): string | null {
  const init = call[1] as RequestInit | undefined;
  const body = typeof init?.body === "string" ? init.body : "";
  return new URLSearchParams(body).get("redirect_uri");
}

async function loadApp() {
  vi.resetModules();
  setBaseEnv();
  const mod = await import("../boot");
  return mod.default;
}

describe("kimi oauth routes", () => {
  it("rejects a callback with no state cookie and does not exchange the code", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("nope", { status: 400 }));
    globalThis.fetch = fetchMock as typeof fetch;
    const app = await loadApp();
    const attackerRedirect = "https://evil.example/callback";
    const state = btoa(attackerRedirect);
    const response = await app.request(
      `http://localhost/api/oauth/callback?code=stolen-code&state=${encodeURIComponent(state)}`,
    );
    expect(tokenExchangeCalls(fetchMock)).toHaveLength(0);
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("/login?oauth=invalid_state");
  });

  it("rejects a callback with a mismatched state cookie and does not exchange the code", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("nope", { status: 400 }));
    globalThis.fetch = fetchMock as typeof fetch;
    const app = await loadApp();
    const attackerRedirect = "https://evil.example/callback";
    const state = btoa(attackerRedirect);
    const response = await app.request(
      `http://localhost/api/oauth/callback?code=stolen-code&state=${encodeURIComponent(state)}`,
      { headers: { cookie: "km_oauth_state=km:other-session" } },
    );
    expect(tokenExchangeCalls(fetchMock)).toHaveLength(0);
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("/login?oauth=invalid_state");
    const setCookie = response.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("km_oauth_state=");
    expect(setCookie).toMatch(/max-age=0/i);
  });

  it("uses the server-determined redirect URI when the state cookie matches, not atob(state)", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("nope", { status: 400 }));
    globalThis.fetch = fetchMock as typeof fetch;
    const app = await loadApp();
    const cookieState = "km:11111111-2222-4333-8444-555555555555";
    const attackerState = btoa("https://evil.example/callback");
    const response = await app.request(
      `http://localhost/api/oauth/callback?code=valid-code&state=${encodeURIComponent(cookieState)}&redirect_uri=${encodeURIComponent("https://evil.example/callback")}`,
      { headers: { cookie: `km_oauth_state=${cookieState}` } },
    );
    const calls = tokenExchangeCalls(fetchMock);
    expect(calls.length).toBeGreaterThan(0);
    const redirectUris = calls.map((call) => redirectUriFromTokenCall(call));
    expect(redirectUris).toEqual(["https://app.bertapp.life/api/oauth/callback"]);
    expect(redirectUris).not.toContain("https://evil.example/callback");
    expect(redirectUris).not.toContain(attackerState);
    expect(response.status).toBe(500);
  });

  it("sets an httpOnly Kimi state cookie on authorize and redirects with a server redirect URI", async () => {
    const app = await loadApp();
    const response = await app.request("http://localhost/api/oauth/kimi");
    expect(response.status).toBe(302);
    const location = response.headers.get("location") ?? "";
    const url = new URL(location);
    expect(url.origin + url.pathname).toBe("https://auth.example/api/oauth/authorize");
    expect(url.searchParams.get("client_id")).toBe("app");
    expect(url.searchParams.get("redirect_uri")).toBe("https://app.bertapp.life/api/oauth/callback");
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("scope")).toBe("profile");
    const state = url.searchParams.get("state") ?? "";
    expect(state.startsWith("km:")).toBe(true);
    expect(state.length).toBeGreaterThanOrEqual(8);
    const setCookie = response.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("km_oauth_state=");
    const cookiePair = setCookie.split(";", 1)[0];
    const cookieValue = decodeURIComponent(cookiePair.split("=").slice(1).join("="));
    expect(cookieValue).toBe(state);
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie.toLowerCase()).toContain("samesite=lax");
    expect(location).not.toContain("app-secret");
    expect(setCookie).not.toContain("app-secret");
  });
});
