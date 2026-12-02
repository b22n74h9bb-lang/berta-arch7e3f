import { beforeEach, describe, expect, it, vi } from "vitest";

const authenticateRequest = vi.fn<() => Promise<unknown>>();

vi.mock("./kimi/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./kimi/auth")>();
  return { ...actual, authenticateRequest: () => authenticateRequest() };
});

const { createContext } = await import("./context");
const { StaleSessionError } = await import("./kimi/auth");
const { Errors } = await import("@contracts/errors");

function opts(headers: Record<string, string> = {}) {
  return {
    req: new Request("http://localhost/api/trpc/x", { headers }),
    resHeaders: new Headers(),
    info: { isBatchCall: false, calls: [], type: "query" as const, accept: null, signal: undefined },
    context: {},
  } as unknown as Parameters<typeof createContext>[0];
}

describe("createContext", () => {
  beforeEach(() => {
    authenticateRequest.mockReset();
  });

  it("keeps a signed-out visitor signed out", async () => {
    authenticateRequest.mockRejectedValue(Errors.forbidden("Invalid authentication token."));
    const ctx = await createContext(opts());
    expect(ctx.user).toBeUndefined();
    expect(ctx.authFailure).toBeUndefined();
  });

  it("does not report a database outage as a signed-out visitor", async () => {
    authenticateRequest.mockRejectedValue(new Error("connect ECONNREFUSED 127.0.0.1:3306"));
    const ctx = await createContext(opts());
    expect(ctx.user).toBeUndefined();
    expect(ctx.authFailure).toBe("unavailable");
    expect(ctx.resHeaders.get("set-cookie")).toBeNull();
  });

  it("still clears the cookie for a stale session", async () => {
    authenticateRequest.mockRejectedValue(new StaleSessionError());
    const ctx = await createContext(opts({ cookie: "sess=abc" }));
    expect(ctx.authFailure).toBeUndefined();
    expect(ctx.resHeaders.get("set-cookie")).toContain("Max-Age=0");
  });

  it("passes the signed-in user through", async () => {
    const user = { id: 1, role: "admin", verifiedOwner: true };
    authenticateRequest.mockResolvedValue(user);
    const ctx = await createContext(opts());
    expect(ctx.user).toBe(user);
    expect(ctx.authFailure).toBeUndefined();
  });
});
