import "dotenv/config";

function required(name: string): string {
  const value = process.env[name];
  if (!value && process.env.NODE_ENV === "production") throw new Error(`Missing required environment variable: ${name}`);
  return value ?? "";
}

export const env = {
  appId: required("APP_ID"),
  appSecret: required("APP_SECRET"),
  isProduction: process.env.NODE_ENV === "production",
  databaseUrl: required("DATABASE_URL"),
  kimiAuthUrl: required("KIMI_AUTH_URL"),
  kimiOpenUrl: required("KIMI_OPEN_URL"),
  ownerUnionId: process.env.OWNER_UNION_ID ?? "",
  githubClientId: (process.env.GITHUB_CLIENT_ID ?? "").trim(),
  githubClientSecret: (process.env.GITHUB_CLIENT_SECRET ?? "").trim(),
  /** Exact GitHub OAuth callback. Prefer reading live via this getter. */
  get githubOAuthRedirectUrl() {
    return (process.env.GITHUB_OAUTH_REDIRECT_URL ?? "").trim();
  },
  /** Exact Kimi OAuth callback. Falls back to the shared GitHub callback URL. Prefer reading live via this getter. */
  get kimiOAuthRedirectUrl() {
    const dedicated = (process.env.KIMI_OAUTH_REDIRECT_URL ?? "").trim();
    if (dedicated) return dedicated;
    return (process.env.GITHUB_OAUTH_REDIRECT_URL ?? "").trim();
  },
  ownerGithubId: (process.env.OWNER_GITHUB_ID ?? "").trim(),
  /** GitHub webhook HMAC secret. Prefer reading live via githubWebhookSecret(). */
  get githubWebhookSecret() {
    return (process.env.GITHUB_WEBHOOK_SECRET ?? "").trim();
  },
  /** Incoming Slack webhook. Prefer reading live via slackWebhookUrl. Never log the value. */
  get slackWebhookUrl() {
    return (process.env.SLACK_WEBHOOK_URL ?? "").trim();
  },
};
