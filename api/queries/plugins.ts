import { eq } from "drizzle-orm";
import * as schema from "@db/schema";
import { getDb } from "./connection";
import {
  hashPluginToken,
  mintPluginToken,
  parsePluginScopes,
  reviewPluginDecision,
  serializePluginScopes,
  type PluginDecision,
  type PluginStatus,
} from "../bridge/plugins";
import type { PluginAction } from "../bridge/security";

/*
 * The tables are created by db/migrations/0003_plugins.sql, not here. The
 * request path must never need DDL rights, and a create-on-first-use raced
 * with itself on a cold start.
 */

export async function listPlugins() {
  const rows = await getDb().select().from(schema.plugins);
  return rows
    .slice()
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
    .map((row) => ({
      id: row.id,
      name: row.name,
      version: row.version,
      scopes: parsePluginScopes(row.scopes),
      status: row.status as PluginStatus,
      tokenGeneration: row.tokenGeneration,
      createdAt: row.createdAt,
      decidedAt: row.decidedAt,
    }));
}

export async function findPluginById(id: number) {
  const rows = await getDb()
    .select()
    .from(schema.plugins)
    .where(eq(schema.plugins.id, id))
    .limit(1);
  return rows.at(0);
}

export async function registerPlugin(input: {
  name: string;
  version: string;
  scopes: readonly PluginAction[];
}) {
  const name = input.name.trim().slice(0, 120);
  const version = input.version.trim().slice(0, 64);
  if (!name || !version) {
    throw new Error("Plugin name and version are required.");
  }
  const scopes = serializePluginScopes(input.scopes);
  if (!scopes) {
    throw new Error("At least one explicit plugin action scope is required.");
  }
  const [inserted] = await getDb()
    .insert(schema.plugins)
    .values({
      name,
      version,
      scopes,
      status: "pending",
      tokenGeneration: 1,
    })
    .$returningId();
  const saved = await findPluginById(inserted.id);
  if (!saved) throw new Error("Plugin record was not stored.");
  return {
    id: saved.id,
    name: saved.name,
    version: saved.version,
    scopes: parsePluginScopes(saved.scopes),
    status: saved.status as PluginStatus,
  };
}

export async function applyPluginDecision(input: {
  pluginId: number;
  action: PluginDecision;
}): Promise<
  | { ok: true; status: PluginStatus; token: string | null }
  | { ok: false; reason: "not_found" | "already_revoked" | "already_approved" }
> {
  const existing = await findPluginById(input.pluginId);
  if (!existing) return { ok: false, reason: "not_found" };

  const decision = reviewPluginDecision({
    action: input.action,
    status: existing.status as PluginStatus,
    tokenGeneration: existing.tokenGeneration,
  });
  if (!decision.ok) return decision;

  let token: string | null = null;
  if (input.action === "approve") {
    const minted = mintPluginToken();
    token = minted.token;
    await getDb().insert(schema.pluginTokens).values({
      pluginId: existing.id,
      tokenHash: minted.tokenHash,
      generation: decision.next.tokenGeneration,
    });
  } else {
    await getDb()
      .update(schema.pluginTokens)
      .set({ revokedAt: new Date() })
      .where(eq(schema.pluginTokens.pluginId, existing.id));
  }

  await getDb()
    .update(schema.plugins)
    .set({
      status: decision.next.status,
      tokenGeneration: decision.next.tokenGeneration,
      decidedAt: new Date(),
    })
    .where(eq(schema.plugins.id, existing.id));

  return { ok: true, status: decision.next.status, token };
}

export async function findPluginByToken(token: string) {
  const tokenHash = hashPluginToken(token);
  const rows = await getDb()
    .select({
      plugin: schema.plugins,
      tokenRow: schema.pluginTokens,
    })
    .from(schema.pluginTokens)
    .innerJoin(schema.plugins, eq(schema.pluginTokens.pluginId, schema.plugins.id))
    .where(eq(schema.pluginTokens.tokenHash, tokenHash))
    .limit(1);
  const hit = rows.at(0);
  if (!hit) return null;
  if (hit.tokenRow.revokedAt) return null;
  if (hit.tokenRow.generation !== hit.plugin.tokenGeneration) return null;
  return hit.plugin;
}
