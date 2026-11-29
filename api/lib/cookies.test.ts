import { afterEach, describe, expect, it } from "vitest";
import { clearedSessionCookie, getSessionCookieOptions } from "./cookies";

const originalNodeEnv = process.env.NODE_ENV;

afterEach(() => {
  process.env.NODE_ENV = originalNodeEnv;
});

describe("getSessionCookieOptions", () => {
  it("uses SameSite=Lax and accepts a bare localhost host", () => {
    process.env.NODE_ENV = "development";
    const bare = getSessionCookieOptions(new Headers({ host: "localhost" }));
    expect(bare).toEqual({ httpOnly: true, path: "/", sameSite: "Lax", secure: false });
    const ported = getSessionCookieOptions(new Headers({ host: "localhost:3000" }));
    expect(ported.sameSite).toBe("Lax");
    expect(ported.secure).toBe(false);
  });

  it("uses SameSite=Lax and Secure in production", () => {
    process.env.NODE_ENV = "production";
    const prod = getSessionCookieOptions(new Headers({ host: "app.bertapp.life" }));
    expect(prod).toEqual({ httpOnly: true, path: "/", sameSite: "Lax", secure: true });
    const spoofed = getSessionCookieOptions(new Headers({ host: "localhost" }));
    expect(spoofed.sameSite).toBe("Lax");
    expect(spoofed.secure).toBe(true);
  });

  it("clears the session cookie with the same Lax policy", () => {
    process.env.NODE_ENV = "production";
    const header = clearedSessionCookie(new Headers({ host: "app.bertapp.life" }));
    expect(header.toLowerCase()).toContain("samesite=lax");
    expect(header.toLowerCase()).toContain("secure");
    expect(header.toLowerCase()).toContain("httponly");
    expect(header).not.toMatch(/samesite=none/i);
  });
});
