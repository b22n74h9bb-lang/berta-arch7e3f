import * as jose from "jose";
import { Session } from "@contracts/constants";
import { env } from "../lib/env";
import { findUserByUnionId } from "../queries/users";
import type { SessionPayload } from "./types";

const JWT_ALG = "HS256";

export async function signSessionToken(payload: SessionPayload): Promise<string> {
  // The generation is read from the row rather than passed in, so every sign-in
  // path carries it whether or not its caller remembered to.
  const current = payload.userSessionGeneration === undefined
    ? await findUserByUnionId(payload.unionId).catch(() => undefined)
    : undefined;
  const claims: SessionPayload = {
    ...payload,
    ...(payload.userSessionGeneration === undefined && current
      ? { userSessionGeneration: current.sessionGeneration }
      : {}),
  };
  const secret = new TextEncoder().encode(env.appSecret);
  return new jose.SignJWT(claims)
    .setProtectedHeader({ alg: JWT_ALG })
    .setIssuedAt()
    // Kept equal to Session.maxAgeMs: a cookie that outlives its token only
    // looks like a session.
    .setExpirationTime(`${Session.tokenTtlSeconds}s`)
    .sign(secret);
}

function validGeneration(value: unknown): boolean {
  return typeof value === "number" && Number.isInteger(value) && value >= 1;
}

export async function verifySessionToken(token: string): Promise<SessionPayload | null> {
  if (!token) return null;
  try {
    const secret = new TextEncoder().encode(env.appSecret);
    const { payload } = await jose.jwtVerify(token, secret, { algorithms: [JWT_ALG] });
    const { unionId, clientId, sessionGeneration, userSessionGeneration } = payload;
    if (typeof unionId !== "string" || typeof clientId !== "string" || !unionId || !clientId) {
      return null;
    }
    if (sessionGeneration !== undefined && !validGeneration(sessionGeneration)) return null;
    if (userSessionGeneration !== undefined && !validGeneration(userSessionGeneration)) return null;
    return {
      unionId,
      clientId,
      sessionGeneration: typeof sessionGeneration === "number" ? sessionGeneration : undefined,
      userSessionGeneration: typeof userSessionGeneration === "number" ? userSessionGeneration : undefined,
    };
  } catch {
    // A rejected token is an expected event, not an incident worth a log line
    // per request.
    return null;
  }
}
