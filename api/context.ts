import { TRPCError } from "@trpc/server";
import type { FetchCreateContextFnOptions } from "@trpc/server/adapters/fetch";
import { authenticateRequest, isStaleSessionError, type SessionUser } from "./kimi/auth";
import { clearedSessionCookie } from "./lib/cookies";
import { log } from "./lib/logger";

export type TrpcContext = {
  req: Request;
  resHeaders: Headers;
  user?: SessionUser;
  /**
   * Set only when the session could not be checked at all — a database outage,
   * a failed key fetch — never for a visitor whose credential was rejected.
   * Protected procedures answer 503 for this, so an outage cannot masquerade as
   * "please sign in again" (which sent people round a re-login loop during an
   * incident and hid the outage from everyone).
   */
  authFailure?: "unavailable";
};

/** A rejected credential: the person is signed out, and saying so is correct. */
function isRejectedCredential(error: unknown): boolean {
  if (error instanceof TRPCError) {
    return error.code === "UNAUTHORIZED" || error.code === "FORBIDDEN";
  }
  if (typeof error === "object" && error !== null && "tag" in error) {
    const { tag, status } = error as { tag?: unknown; status?: unknown };
    return tag === "app_error" && (status === 401 || status === 403);
  }
  return false;
}

export async function createContext(opts: FetchCreateContextFnOptions): Promise<TrpcContext> {
  const ctx: TrpcContext = { req: opts.req, resHeaders: opts.resHeaders };
  try {
    ctx.user = await authenticateRequest(opts.req.headers);
  } catch (error) {
    if (isStaleSessionError(error)) {
      opts.resHeaders.append("set-cookie", clearedSessionCookie(opts.req.headers));
      return ctx;
    }
    if (isRejectedCredential(error)) return ctx;
    log.error("authentication could not be checked", {
      error: error instanceof Error ? error.message : String(error),
    });
    ctx.authFailure = "unavailable";
  }
  return ctx;
}
