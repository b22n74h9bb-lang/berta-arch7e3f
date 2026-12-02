import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

function migrationStatement(name: string): string {
  const file = readFileSync(new URL(`../../db/migrations/${name}`, import.meta.url), "utf8");
  return file
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n")
    .replaceAll(";", "")
    .replace(/\s+/g, " ")
    .trim();
}

function applicationSources(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules") continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      found.push(...applicationSources(full));
      continue;
    }
    if (!entry.endsWith(".ts") || entry.endsWith(".test.ts") || entry.endsWith(".spec.ts")) continue;
    found.push(full);
  }
  return found;
}

describe("plugins migration", () => {
  it("creates both tables and keeps tokens hashed", () => {
    const statement = migrationStatement("0003_plugins.sql");
    expect(statement).toContain("CREATE TABLE IF NOT EXISTS `plugins`");
    expect(statement).toContain("CONSTRAINT `plugins_name_version_idx` UNIQUE(`name`, `version`)");
    expect(statement).toContain("CREATE TABLE IF NOT EXISTS `plugin_tokens`");
    expect(statement).toContain("CONSTRAINT `plugin_tokens_hash_idx` UNIQUE(`tokenHash`)");
    expect(statement).not.toMatch(/`token`\s/);
  });

  it("is no longer created from a request path", () => {
    const source = readFileSync(new URL("./plugins.ts", import.meta.url), "utf8");
    expect(source).not.toContain("CREATE TABLE");
    expect(source).not.toContain("ensurePluginTables");
  });
});

describe("schema changes live in db/migrations", () => {
  it("no application module executes DDL at runtime", () => {
    const apiDir = new URL("../", import.meta.url);
    const executesDdl = /execute\s*\(\s*sql\.raw\s*\(\s*[`"'\s]*CREATE\s+TABLE/i;
    const offenders = applicationSources(apiDir.pathname)
      .filter((file) => executesDdl.test(readFileSync(file, "utf8")))
      .map((file) => file.replace(apiDir.pathname, ""));
    expect(offenders).toEqual([]);
  });

  it("keeps the charter and plugin query modules free of DDL text", () => {
    for (const name of ["charter.ts", "plugins.ts"]) {
      const source = readFileSync(new URL(`./${name}`, import.meta.url), "utf8");
      expect(source).not.toContain("CREATE TABLE");
    }
  });
});
