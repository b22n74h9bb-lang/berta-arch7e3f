import { describe, expect, it, vi } from "vitest";
import { Errors } from "@contracts/errors";

/*
 * The real kimi/auth module builds a JWKS URL from the environment at import
 * time, so the mock must not load it. These stand-ins keep the two behaviours
 * context.ts actually depends on: the error class and the type guard.
 */
const { StaleSessionError, authenticateRequest } = vi.hoisted(() => {
  class StaleSessionError extends Error {}
  const authenticateRequest = vi.fn();
  return { StaleSessionError, authenticateRequest };
});

vi.mock("./kimi/auth", () => ({
  authenticateRequest: (): Promise<unknown> => authenticateRequest(),
  isStaleSessionError: (error: unknown): boolean => error instanceof StaleSessionError,
  StaleSessionError,
}));

const { createContext } = await import("./context");

function opts(headers: Record<string, string> = {}) {
  return {
    req: new Request("http://localhost/api/trpc/x", { headers }),
    resHeaders: new Headers(),
    info: { isBatchCall: false, calls: [], type: "query", accept: null, signal: undefined },
    context: {},
  } as unknown as Parameters<typeof createContext>[0];
}

describe("createContext", () => {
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
    expect(ctx.resHeaders.get("set-cookie") ?? "").toContain("Max-Age=0");
  });

  it("passes the signed-in user through", async () => {
    const user = { id: 1, role: "admin", verifiedOwner: true };
    authenticateRequest.mockResolvedValue(user);
    const ctx = await createContext(opts());
    expect(ctx.user).toBe(user);
    expect(ctx.authFailure).toBeUndefined();
  });
});
