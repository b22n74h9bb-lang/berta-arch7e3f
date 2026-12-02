import { ErrorMessages } from "@contracts/constants";
import { initTRPC, TRPCError } from "@trpc/server";
import superjson from "superjson";
import type { TrpcContext } from "./context";
import { charterAccess, charterAccessError } from "./charter/access";
import { mayAccessProtectedData } from "./github/membership";
import { log } from "./lib/logger";

const t = initTRPC.context<TrpcContext>().create({
  transformer: superjson,
  errorFormatter({ shape, error }) {
    if (error.code === "INTERNAL_SERVER_ERROR") {
      log.error("trpc procedure failed", {
        path: shape.data?.path,
        code: error.code,
        error: error.message,
        stack: error.stack,
      });
    }
    return shape;
  },
});

export const createRouter = t.router;
export const createCallerFactory = t.createCallerFactory;
export const publicQuery = t.procedure;

/**
 * When the session could not be checked (database or key fetch down), the answer
 * is 503 — not 401. A 401 tells the person to sign in again, which cannot work
 * during an outage and hides the outage from the operator.
 */
function assertAuthServiceAvailable(ctx: TrpcContext): void {
  if (ctx.authFailure === "unavailable") {
    throw new TRPCError({
      code: "SERVICE_UNAVAILABLE",
      message: "Authentication is temporarily unavailable. Please retry shortly.",
    });
  }
}

const requireAuth = t.middleware(async (opts) => {
  const { ctx, next } = opts;
  assertAuthServiceAvailable(ctx);
  if (!ctx.user) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: ErrorMessages.unauthenticated });
  }
  return next({ ctx: { ...ctx, user: ctx.user } });
});

function requireRole(role: string) {
  return t.middleware(async (opts) => {
    const { ctx, next } = opts;
    if (!ctx.user || ctx.user.role !== role) {
      throw new TRPCError({ code: "FORBIDDEN", message: ErrorMessages.insufficientRole });
    }
    return next({ ctx: { ...ctx, user: ctx.user } });
  });
}

export const authedQuery = t.procedure.use(requireAuth);

const requireApproved = t.middleware(async (opts) => {
  const { ctx, next } = opts;
  if (!ctx.user) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: ErrorMessages.unauthenticated });
  }
  if (!mayAccessProtectedData({ verifiedOwner: ctx.user.verifiedOwner, membership: ctx.user.membership })) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Access is not approved yet." });
  }
  return next({ ctx: { ...ctx, user: ctx.user } });
});

export const approvedQuery = authedQuery.use(requireApproved);
export const adminQuery = approvedQuery.use(requireRole("admin"));

export const ownerCharterQuery = t.procedure.use(async (opts) => {
  assertAuthServiceAvailable(opts.ctx);
  const access = charterAccess(opts.ctx.user ?? null);
  if (!access.ok) throw charterAccessError(access.reason);
  const user = opts.ctx.user;
  if (!user) throw charterAccessError("unauthenticated");
  return opts.next({ ctx: { ...opts.ctx, user } });
});
