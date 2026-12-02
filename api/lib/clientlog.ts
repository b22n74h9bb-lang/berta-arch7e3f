import type { Context } from "hono";
import * as cookie from "cookie";
import { Session } from "@contracts/constants";
import { verifySessionToken } from "../kimi/session";
import { appendLine } from "./logger";
import { scrubCtx, scrubValue } from "./scrub";

const LOG_BODY_MAX = 64 * 1024;
const LOG_MAX_LINES_PER_REQUEST = 50;
const LOG_MAX_LINES_PER_MINUTE = 600;
const LOG_MAX_LINES_PER_MINUTE_ANONYMOUS = 30;
const LOG_MAX_LINES_PER_MINUTE_GLOBAL = 3000;
const WINDOW_MAX_KEYS = 1024;
const WINDOW_MS = 60_000;
const LOG_VALUE_MAX = 1024;

type ClientLine = { level?: string; msg?: string; ctx?: Record<string, unknown> };
type Window = { at: number; count: number };
const windowStart = new Map<string, Window>();
let globalWindow: Window = { at: 0, count: 0 };

/**
 * Who is writing, and how much they may write.
 *
 * The key never comes from a request header. `x-forwarded-for` and
 * `cf-connecting-ip` are set by the client unless a proxy overwrites them, so a
 * limiter keyed on either is a limiter the caller can reset at will. The TCP
 * peer address is the only unspoofable thing we hold, and a verified session is
 * better still; a header is trusted for neither.
 *
 * Anonymous writes are off unless `CLIENT_LOG_ALLOW_ANONYMOUS=1`, in which case
 * they are held to a small per-peer budget. Nothing here needs to know whether
 * the host sits behind Caddy or Cloudflare.
 */
export function clientLogBucket(identity: {
  unionId?: string;
  peerAddress: string;
  allowAnonymous: boolean;
}): { key: string; perMinute: number } | null {
  if (identity.unionId) {
    return { key: `u:${identity.unionId}`, perMinute: LOG_MAX_LINES_PER_MINUTE };
  }
  if (!identity.allowAnonymous) return null;
  return { key: `p:${identity.peerAddress}`, perMinute: LOG_MAX_LINES_PER_MINUTE_ANONYMOUS };
}

function allowAnonymousWrites(): boolean {
  return process.env.CLIENT_LOG_ALLOW_ANONYMOUS === "1";
}

/** Peer address from the node adapter; "unknown" when the seat has no socket. */
function peerAddress(c: Context): string {
  const env = c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined;
  const address = env?.incoming?.socket?.remoteAddress;
  return typeof address === "string" && address ? address : "unknown";
}

/** Session identity without a database read: the signed token alone is enough for a rate-limit key. */
async function sessionUnionId(c: Context): Promise<string | undefined> {
  try {
    const cookies = cookie.parse(c.req.header("cookie") ?? "");
    const token = cookies[Session.cookieName];
    if (!token) return undefined;
    const claim = await verifySessionToken(token);
    return claim?.unionId;
  } catch {
    return undefined;
  }
}

function evictStale(now: number): void {
  if (windowStart.size < WINDOW_MAX_KEYS) return;
  for (const [k, v] of windowStart) if (now - v.at > WINDOW_MS) windowStart.delete(k);
  while (windowStart.size >= WINDOW_MAX_KEYS) {
    const oldest = windowStart.keys().next();
    if (oldest.done) break;
    windowStart.delete(oldest.value);
  }
}

function underRateLimit(key: string, perMinute: number): boolean {
  const now = Date.now();
  if (now - globalWindow.at > WINDOW_MS) globalWindow = { at: now, count: 0 };
  if (globalWindow.count >= LOG_MAX_LINES_PER_MINUTE_GLOBAL) return false;
  const cur = windowStart.get(key);
  if (!cur || now - cur.at > WINDOW_MS) {
    evictStale(now);
    windowStart.set(key, { at: now, count: 1 });
    globalWindow.count += 1;
    return true;
  }
  if (cur.count >= perMinute) return false;
  cur.count += 1;
  globalWindow.count += 1;
  return true;
}

function clampValue(value: unknown): unknown {
  return typeof value === "string" && value.length > LOG_VALUE_MAX ? value.slice(0, LOG_VALUE_MAX) + "…[truncated]" : value;
}
function clampRecord(record: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(record).map(([k, v]) => [k, clampValue(v)]));
}
const RESERVED_KEYS = new Set(["ts", "source", "level", "msg"]);
function reservedFiltered(ctx: Record<string, unknown> | undefined): Record<string, unknown> {
  if (!ctx) return {};
  return Object.fromEntries(Object.entries(ctx).filter(([k]) => !RESERVED_KEYS.has(k)));
}

export async function handleClientLog(c: Context): Promise<Response> {
  const bucket = clientLogBucket({
    unionId: await sessionUnionId(c),
    peerAddress: peerAddress(c),
    allowAnonymous: allowAnonymousWrites(),
  });
  // Not signed in and anonymous writes are off: accept nothing, and answer 204
  // so the browser does not retry in a loop.
  if (!bucket) return c.body(null, 204);

  const declared = Number(c.req.header("content-length") ?? "0");
  if (declared > LOG_BODY_MAX) return c.body(null, 413);
  let payload: unknown;
  try {
    const raw = await c.req.text();
    if (raw.length > LOG_BODY_MAX) return c.body(null, 413);
    payload = JSON.parse(raw);
  } catch { return c.body(null, 400); }
  const incoming: ClientLine[] = Array.isArray(payload) ? payload as ClientLine[] : [payload as ClientLine];
  if (incoming.length > LOG_MAX_LINES_PER_REQUEST) incoming.length = LOG_MAX_LINES_PER_REQUEST;
  for (const item of incoming) {
    if (!item || typeof item !== "object") continue;
    if (!underRateLimit(bucket.key, bucket.perMinute)) break;
    const level = typeof item.level === "string" ? item.level.slice(0, 16) : "info";
    const msg = typeof item.msg === "string" ? item.msg : "";
    const ctx = scrubCtx(item.ctx);
    const line = JSON.stringify(clampRecord({
      ts: new Date().toISOString(), source: "client", level, msg: scrubValue(msg), ...reservedFiltered(ctx),
    }));
    appendLine(line);
  }
  return c.body(null, 204);
}
