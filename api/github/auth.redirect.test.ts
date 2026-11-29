import { afterEach, describe, expect, it, vi } from "vitest";

const originalEnv = { ...process.env };

afterEach(() => {
  vi.resetModules();
  process.env = { ...originalEnv };
});

function setBaseEnv() {
  process.env.APP_ID = "app";
  process.env.APP_SECRET = "app-secret";
  process.env.DATABASE_URL = "mysql://berta:berta@127.0.0.1:3306/berta";
  process.env.KIMI_AUTH_URL = "https://auth.example";
  process.env.KIMI_OPEN_URL = "https://open.example";
  process.env.GITHUB_CLIENT_ID = "Iv1.test";
  process.env.GITHUB_CLIENT_SECRET = "test-client-secret";
}

describe("github oauth redirect configuration", () => {
  it("returns 503 when the redirect URL is unset in production", async () => {
    vi.resetModules();
    setBaseEnv();
    // Import while not in production so boot.ts does not start a listener.
    process.env.NODE_ENV = "test";
    const { default: app } = await import("../boot");
    process.env.NODE_ENV = "production";
    delete process.env.GITHUB_OAUTH_REDIRECT_URL;
    const response = await app.request("https://app.bertapp.life/api/oauth/github");
    expect(response.status).toBe(503);
    const body = await response.json();
    expect(body).toEqual({ error: "oauth_redirect_unconfigured" });
  });
});
