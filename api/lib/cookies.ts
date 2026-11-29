import type { CookieOptions } from "hono/utils/cookie";
import * as cookie from "cookie";
import { Session } from "@contracts/constants";

function isLocalhost(headers: Headers): boolean {
  const host = (headers.get("host") || "").trim().toLowerCase();
  return (
    host === "localhost"
    || host === "127.0.0.1"
    || host === "[::1]"
    || host.startsWith("localhost:")
    || host.startsWith("127.0.0.1:")
    || host.startsWith("[::1]:")
  );
}

/**
 * Session cookies follow the app's same-origin model: the API serves the
 * frontend and there is no CORS allowlist. SameSite=Lax (always) and Secure
 * off-localhost keep the cookie from being sent on cross-site requests.
 * SameSite=None would be silently unsafe without a matching Origin policy.
 */
export function getSessionCookieOptions(headers: Headers): CookieOptions {
  const production = process.env.NODE_ENV === "production";
  const localhost = !production && isLocalhost(headers);
  return { httpOnly: true, path: "/", sameSite: "Lax", secure: !localhost };
}

/** Short-lived OAuth state cookies share the session cookie's Lax/Secure policy. */
export function getStateCookieOptions(headers: Headers, maxAge = 600): CookieOptions {
  return { ...getSessionCookieOptions(headers), maxAge };
}

export function clearedSessionCookie(headers: Headers): string {
  const opts = getSessionCookieOptions(headers);
  return cookie.serialize(Session.cookieName, "", {
    httpOnly: opts.httpOnly,
    path: opts.path,
    sameSite: "lax",
    secure: opts.secure,
    maxAge: 0,
  });
}
