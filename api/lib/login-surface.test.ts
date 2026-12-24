import { describe, expect, it } from "vitest";
import {
  LOGIN_PROVIDERS,
  OWNER_GATEWAY_CONSOLE_URL,
  oauthReasonFromSearch,
} from "@contracts/login";
import { OAUTH_LOGIN_REASONS, oauthMessage } from "@contracts/oauth";

describe("owner console login surface contract", () => {
  it("exposes Kimi as the primary owner sign-in and GitHub as team sign-in", () => {
    expect(LOGIN_PROVIDERS).toHaveLength(2);
    const [owner, team] = LOGIN_PROVIDERS;
    expect(owner).toMatchObject({
      id: "kimi",
      href: "/api/oauth/kimi",
      roleLabel: "OWNER",
      primary: true,
    });
    expect(team).toMatchObject({
      id: "github",
      href: "/api/oauth/github",
      roleLabel: "TEAM",
      primary: false,
    });
  });

  it("points direct gateway link to the owner gateway console over HTTPS", () => {
    expect(OWNER_GATEWAY_CONSOLE_URL).toBe("https://app.bertapp.life:8443");
  });

  it("parses oauth notice reason safely from query string", () => {
    expect(oauthReasonFromSearch("")).toBeNull();
    expect(oauthReasonFromSearch("?foo=bar")).toBeNull();
    expect(oauthReasonFromSearch("?oauth=")).toBeNull();
    expect(oauthReasonFromSearch("?oauth=invalid_state")).toBe("invalid_state");
    expect(oauthReasonFromSearch("?oauth=denied&extra=1")).toBe("denied");
  });

  it("maps every declared OAuth failure reason to a non-empty user message", () => {
    for (const reason of OAUTH_LOGIN_REASONS) {
      const msg = oauthMessage(reason);
      expect(typeof msg).toBe("string");
      expect((msg ?? "").length).toBeGreaterThan(10);
    }
    expect(oauthMessage("unknown_reason")).toBeNull();
    expect(oauthMessage(null)).toBeNull();
  });
});
