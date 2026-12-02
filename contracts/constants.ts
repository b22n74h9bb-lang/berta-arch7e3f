export const Session = {
  cookieName: "kimi_sid",
  /** Cookie lifetime. Kept equal to the token lifetime so the cookie cannot outlive the credential it carries. */
  maxAgeMs: 30 * 24 * 60 * 60 * 1000,
  tokenTtlSeconds: 30 * 24 * 60 * 60,
} as const;

export const ErrorMessages = {
  unauthenticated: "Authentication required",
  insufficientRole: "Insufficient permissions",
} as const;

export const Paths = {
  login: "/login",
  oauthCallback: "/api/oauth/callback",
  githubAuthorize: "/api/oauth/github",
  kimiAuthorize: "/api/oauth/kimi",
  githubWebhook: "/api/webhooks/github",
} as const;
