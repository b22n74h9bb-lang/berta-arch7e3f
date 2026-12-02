import "dotenv/config";

/**
 * True only inside the test runner. Tests import modules that read env at load
 * time and supply their own stub values, so they must not need real secrets.
 */
const isTestRun = process.env.NODE_ENV === "test" || process.env.VITEST === "true" || process.env.VITEST === "1";

/**
 * A required value, or the process refuses to start.
 *
 * This used to throw only when `NODE_ENV === "production"`. A build started
 * without `NODE_ENV` therefore came up with `APP_SECRET = ""` and signed session
 * tokens with an empty HS256 key — a signature anyone can produce. Production is
 * not a variable we can trust to be set (it is exactly the variable that was
 * missing), so the check is now unconditional.
 */
function required(name: string, minLength = 1): string {
  const value = (process.env[name] ?? "").trim();
  if (isTestRun) return value;
  if (!value) {
    throw new Error(
      `Refusing to start: ${name} is not set. `
      + "An empty secret here would sign sessions that anyone can forge.",
    );
  }
  if (value.length < minLength) {
    throw new Error(`Refusing to start: ${name} is shorter than the required ${minLength} characters.`);
  }
  return value;
}

/** Shortest session signing key we accept. HS256 keys below this are guessable. */
const APP_SECRET_MIN_LENGTH = 32;

export const env = {
  appId: required("APP_ID"),
  appSecret: required("APP_SECRET", APP_SECRET_MIN_LENGTH),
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
