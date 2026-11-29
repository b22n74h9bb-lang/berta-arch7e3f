import { describe, expect, it } from "vitest";

function setBaseEnv() {
  process.env.APP_ID = "app";
  process.env.APP_SECRET = "app-secret";
  process.env.DATABASE_URL = "mysql://berta:berta@127.0.0.1:3306/berta";
  process.env.KIMI_AUTH_URL = "https://auth.example";
  process.env.KIMI_OPEN_URL = "https://open.example";
}

describe("origin guard", () => {
  it("rejects a foreign Origin on a non-GET request with 403", async () => {
    setBaseEnv();
    const { default: app } = await import("./boot");
    const response = await app.request("http://localhost/api/log", {
      method: "POST",
      headers: {
        origin: "https://evil.example",
        "content-type": "application/json",
      },
      body: "{}",
    });
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({ error: "Forbidden" });
  });

  it("does not apply the Origin guard to GET or to the GitHub webhook", async () => {
    setBaseEnv();
    const { default: app } = await import("./boot");
    const get = await app.request("http://localhost/api/health", {
      headers: { origin: "https://evil.example" },
    });
    expect(get.status).not.toBe(403);

    const webhook = await app.request("http://localhost/api/webhooks/github", {
      method: "POST",
      headers: {
        origin: "https://evil.example",
        "content-type": "application/json",
      },
      body: "{}",
    });
    expect(webhook.status).not.toBe(403);
  });
});
