import type { Context } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import * as jose from "jose";
import * as cookie from "cookie";
import { env } from "../lib/env";
import { getSessionCookieOptions, getStateCookieOptions } from "../lib/cookies";
import { Session } from "@contracts/constants";
import { Errors } from "@contracts/errors";
import { loginRedirect } from "@contracts/oauth";
import { signSessionToken, verifySessionToken } from "./session";
import { sessionIsCurrent } from "./revocation";
import { users as kimiUsers } from "./platform";
import { findUserByUnionId, setUserRole, upsertUser } from "../queries/users";
import { touchMemberIdentity } from "../queries/members";
import { githubIdFromUnion, isVerifiedOwner, oauthStatesMatch, sessionAccess } from "../github/membership";
import { handleGithubCallback } from "../github/auth";
import type { TokenResponse } from "./types";
import type { User } from "@db/schema";
import type { MembershipView } from "../github/membership";

export class StaleSessionError extends Error {
  constructor() {
    super("Session is no longer valid.");
  }
}

export function isStaleSessionError(error: unknown): error is StaleSessionError {
  return error instanceof StaleSessionError;
}

export type SessionUser = Omit<User, "sessionGeneration"> & {
  /**
   * Present on every stored row (NOT NULL DEFAULT 1). Optional in the type so
   * hand-built fixtures that predate the column still describe a real user;
   * a missing value reads as "never revoked".
   */
  sessionGeneration?: number;
  membership?: MembershipView;
  verifiedOwner: boolean;
};

async function exchangeAuthCode(code: string, redirectUri: string): Promise<TokenResponse> {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    client_id: env.appId,
    redirect_uri: redirectUri,
    client_secret: env.appSecret,
  });
  const resp = await fetch(`${env.kimiAuthUrl}/api/oauth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`Token exchange failed (${resp.status}): ${text}`);
  }
  return resp.json() as Promise<TokenResponse>;
}

const jwks = jose.createRemoteJWKSet(
  new URL(`${env.kimiAuthUrl}/api/.well-known/jwks.json`),
);

async function verifyAccessToken(accessToken: string): Promise<{ userId: string; clientId: string }> {
  const { payload } = await jose.jwtVerify(accessToken, jwks);
  const userId = payload.user_id as string;
  const clientId = payload.client_id as string;
  if (!userId) throw new Error("user_id missing from access token");
  return { userId, clientId };
}

export async function authenticateRequest(headers: Headers): Promise<SessionUser> {
  const cookies = cookie.parse(headers.get("cookie") || "");
  const token = cookies[Session.cookieName];
  if (!token) {
    throw Errors.forbidden("Invalid authentication token.");
  }
  const claim = await verifySessionToken(token);
  if (!claim) throw Errors.forbidden("Invalid authentication token.");
  const user = await findUserByUnionId(claim.unionId);
  if (!user) throw Errors.forbidden("User not found. Please re-login.");
  // Logout bumps users.sessionGeneration; a token minted before that bump is stale.
  if (!sessionIsCurrent({
    tokenGeneration: claim.userSessionGeneration,
    userGeneration: user.sessionGeneration ?? 1,
  })) {
    throw new StaleSessionError();
  }
  const githubId = githubIdFromUnion(claim.unionId);
  const verifiedOwner = isVerifiedOwner({
    unionId: claim.unionId,
    ownerUnionId: env.ownerUnionId,
    githubId,
    ownerGithubId: env.ownerGithubId,
  });
  // Promote a verified owner only. Never demote a stored admin on a later request.
  if (verifiedOwner && user.role !== "admin") await setUserRole(user.id, "admin");
  const role = verifiedOwner ? "admin" : user.role;
  if (!githubId) return { ...user, role, verifiedOwner };
  const member = await touchMemberIdentity({
    githubId,
    login: user.name ?? "",
    userId: user.id,
  });
  if (sessionAccess({ tokenGeneration: claim.sessionGeneration, member }) === "stale") {
    throw new StaleSessionError();
  }
  return {
    ...user,
    role,
    verifiedOwner,
    membership: {
      status: member.status,
      role: member.role,
      login: member.login,
      githubId: member.githubId,
      sessionGeneration: member.sessionGeneration,
    },
  };
}

const STATE_COOKIE = "km_oauth_state";

class OauthRedirectUnconfiguredError extends Error {
  constructor() {
    super("Kimi OAuth redirect URL is not configured");
  }
}

function isLocalHost(host: string): boolean {
  const value = host.trim().toLowerCase();
  return (
    value === "localhost"
    || value === "127.0.0.1"
    || value === "[::1]"
    || value.startsWith("localhost:")
    || value.startsWith("127.0.0.1:")
    || value.startsWith("[::1]:")
  );
}

function redirectUri(c: Context): string {
  if (env.kimiOAuthRedirectUrl) return env.kimiOAuthRedirectUrl;
  if (process.env.NODE_ENV === "production") throw new OauthRedirectUnconfiguredError();
  const host = c.req.header("host") || "";
  if (!isLocalHost(host)) throw new OauthRedirectUnconfiguredError();
  return `http://${host}/api/oauth/callback`;
}

function clearStateCookie(c: Context) {
  setCookie(c, STATE_COOKIE, "", getStateCookieOptions(c.req.raw.headers, 0));
}

export function kimiOAuthConfigured(): boolean {
  return Boolean(env.appId && env.appSecret && env.kimiAuthUrl);
}

export function createKimiAuthorizeHandler() {
  return (c: Context) => {
    if (!kimiOAuthConfigured()) return c.json({ error: "kimi_oauth_disabled" }, 404);
    let callbackUrl: string;
    try {
      callbackUrl = redirectUri(c);
    } catch (error) {
      if (error instanceof OauthRedirectUnconfiguredError) {
        return c.json({ error: "oauth_redirect_unconfigured" }, 503);
      }
      throw error;
    }
    const state = `km:${crypto.randomUUID()}`;
    setCookie(c, STATE_COOKIE, state, getStateCookieOptions(c.req.raw.headers));
    const url = new URL(`${env.kimiAuthUrl}/api/oauth/authorize`);
    url.searchParams.set("client_id", env.appId);
    url.searchParams.set("redirect_uri", callbackUrl);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("scope", "profile");
    url.searchParams.set("state", state);
    return c.redirect(url.toString(), 302);
  };
}

export function createOAuthCallbackHandler() {
  return async (c: Context) => {
    const state = c.req.query("state");
    if (state?.startsWith("gh:")) return handleGithubCallback(c);
    const code = c.req.query("code");
    const error = c.req.query("error");
    const errorDescription = c.req.query("error_description");
    const cookieState = getCookie(c, STATE_COOKIE);
    clearStateCookie(c);
    if (error) {
      if (error === "access_denied") return c.redirect("/", 302);
      return c.json({ error, error_description: errorDescription }, 400);
    }
    if (!code || !state) return c.json({ error: "code and state are required" }, 400);
    if (!oauthStatesMatch(state, cookieState, "km:")) {
      return c.redirect(loginRedirect("invalid_state"), 302);
    }
    try {
      const callbackUrl = redirectUri(c);
      const tokenResp = await exchangeAuthCode(code, callbackUrl);
      const { userId } = await verifyAccessToken(tokenResp.access_token);
      const userProfile = await kimiUsers.getProfile(tokenResp.access_token);
      if (!userProfile) throw new Error("Failed to fetch user profile from Kimi Open");
      await upsertUser({
        unionId: userId,
        name: userProfile.name,
        avatar: userProfile.avatar_url,
        lastSignInAt: new Date(),
      });
      const token = await signSessionToken({ unionId: userId, clientId: env.appId });
      const cookieOpts = getSessionCookieOptions(c.req.raw.headers);
      setCookie(c, Session.cookieName, token, {
        ...cookieOpts,
        maxAge: Session.maxAgeMs / 1000,
      });
      return c.redirect("/", 302);
    } catch (error) {
      if (error instanceof OauthRedirectUnconfiguredError) {
        return c.json({ error: "oauth_redirect_unconfigured" }, 503);
      }
      console.error("[OAuth] Callback failed", error);
      return c.json({ error: "OAuth callback failed" }, 500);
    }
  };
}

export { exchangeAuthCode, verifyAccessToken };
