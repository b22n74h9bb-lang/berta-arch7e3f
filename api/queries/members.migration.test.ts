import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("members migration", () => {
  it("creates the members table and is not applied from a request path", () => {
    const file = readFileSync(new URL("../../db/migrations/0002_members.sql", import.meta.url), "utf8");
    const statement = file
      .split("\n")
      .filter((line) => !line.trim().startsWith("--"))
      .join("\n")
      .replaceAll(";", "")
      .replace(/\s+/g, " ")
      .trim();
    expect(statement).toContain("CREATE TABLE IF NOT EXISTS `members`");
    expect(statement).toContain("`githubId` varchar(32) NOT NULL");
    expect(statement).toContain("`status` enum('pending','approved','rejected','revoked') NOT NULL DEFAULT 'pending'");
    expect(statement).toContain("`role` enum('admin','member') NOT NULL DEFAULT 'member'");
    expect(statement).toContain("CONSTRAINT `members_github_idx` UNIQUE(`githubId`)");
    const source = readFileSync(new URL("./members.ts", import.meta.url), "utf8");
    expect(source).not.toContain("CREATE TABLE");
    expect(source).not.toContain("ensureMembersTable");
  });
});
