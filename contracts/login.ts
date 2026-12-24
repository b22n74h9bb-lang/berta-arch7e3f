/** Login surface constants shared by the phone-first owner console and tests. */
export const OWNER_GATEWAY_CONSOLE_URL = "https://app.bertapp.life:8443";

export interface LoginProviderOption {
  id: "kimi" | "github";
  label: string;
  pendingLabel: string;
  href: string;
  roleLabel: string;
  hint: string;
  primary: boolean;
}

export const LOGIN_PROVIDERS: readonly LoginProviderOption[] = [
  {
    id: "kimi",
    label: "Sign in with Kimi",
    pendingLabel: "Opening Kimi sign-in…",
    href: "/api/oauth/kimi",
    roleLabel: "OWNER",
    hint: "Primary owner console session.",
    primary: true,
  },
  {
    id: "github",
    label: "Sign in with GitHub",
    pendingLabel: "Opening GitHub sign-in…",
    href: "/api/oauth/github",
    roleLabel: "TEAM",
    hint: "Team member access — requires owner approval.",
    primary: false,
  },
] as const;

export function oauthReasonFromSearch(search: string): string | null {
  if (!search) return null;
  const value = new URLSearchParams(search).get("oauth");
  return value && value.trim().length > 0 ? value.trim() : null;
}
