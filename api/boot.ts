import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { HttpBindings } from "@hono/node-server";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { appRouter } from "./router";
import { createContext } from "./context";
import { env } from "./lib/env";
import { healthReport, listenHostname } from "./lib/health";
import { pingDb } from "./queries/connection";
import { createKimiAuthorizeHandler, createOAuthCallbackHandler } from "./kimi/auth";
import { createGithubAuthorizeHandler } from "./github/auth";
import { createGithubWebhookHandler } from "./bridge/github-webhook";
import { Paths } from "@contracts/constants";
import { log } from "./lib/logger";
import { handleClientLog } from "./lib/clientlog";
import { REQUEST_ID_HEADER, runWithRequestId } from "./lib/requestcontext";

const app = new Hono<{ Bindings: HttpBindings }>();


function isMutatingMethod(method: string): boolean {
  return method !== "GET" && method !== "HEAD" && method !== "OPTIONS";
}

function originMatchesHost(origin: string, host: string): boolean {
  try {
    return new URL(origin).host.toLowerCase() === host.trim().toLowerCase();
  } catch {
    return false;
  }
}

// Origin guard on non-GET. Does not add CORS headers. The GitHub webhook is
// verified by HMAC instead and is not a browser request.
app.use("*", async (c, next) => {
  if (!isMutatingMethod(c.req.method) || c.req.path === Paths.githubWebhook) {
    return next();
  }
  const origin = c.req.header("origin");
  if (!origin) return next();
  const host = c.req.header("host") || "";
  if (!originMatchesHost(origin, host)) {
    return c.json({ error: "Forbidden" }, 403);
  }
  return next();
});


app.use("*", async (c, next) => {
  const requestId = crypto.randomUUID();
  if (c.req.path === "/api/log") {
    await next();
    return;
  }
  const start = Date.now();
  await runWithRequestId(requestId, async () => {
    await next();
    c.res.headers.set(REQUEST_ID_HEADER, requestId);
    if (!c.req.path.startsWith("/api/")) return;
    log.info("request", {
      method: c.req.method,
      path: c.req.path,
      status: c.res.status,
      durationMs: Date.now() - start,
    });
  });
});

// Keep body limits route-scoped so bodyless requests work through the dev server.
app.use("/api/trpc/*", bodyLimit({ maxSize: 50 * 1024 * 1024 }));
app.get(Paths.kimiAuthorize, createKimiAuthorizeHandler());
app.get(Paths.githubAuthorize, createGithubAuthorizeHandler());
app.get(Paths.oauthCallback, createOAuthCallbackHandler());
app.post(Paths.githubWebhook, bodyLimit({ maxSize: 1024 * 1024 }), createGithubWebhookHandler());
app.get("/api/health", async (c) => {
  let dbUp = false;
  try {
    dbUp = await pingDb();
  } catch {
    dbUp = false;
  }
  const report = healthReport(dbUp);
  return c.json(report.body, report.status);
});
app.use("/api/trpc/*", async (c) => {
  return fetchRequestHandler({ endpoint: "/api/trpc", req: c.req.raw, router: appRouter, createContext });
});
app.post("/api/log", bodyLimit({ maxSize: 64 * 1024, onError: (c) => c.body(null, 413) }), handleClientLog);
app.all("/api/*", (c) => c.json({ error: "Not Found" }, 404));

app.onError((err, c) => {
  log.error("unhandled request error", {
    method: c.req.method,
    path: c.req.path,
    error: err instanceof Error ? err.message : String(err),
    stack: err instanceof Error ? err.stack : undefined,
  });
  return c.json({ error: "Internal Server Error" }, 500);
});

export default app;

if (env.isProduction) {
  const { serve } = await import("@hono/node-server");
  const { serveStaticFiles } = await import("./lib/vite");
  serveStaticFiles(app);
  const port = parseInt(process.env.PORT || "3000");
  const hostname = listenHostname(process.env.HOST);
  serve({ fetch: app.fetch, hostname, port }, () => log.info(`Server running on http://${hostname}:${port}/`));
}
