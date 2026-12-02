import { desc, eq, sql } from "drizzle-orm";
import * as schema from "@db/schema";
import type { InsertUser } from "@db/schema";
import { githubIdFromUnion, isOwnerGithubId } from "../github/membership";
import { getDb } from "./connection";
import { env } from "../lib/env";

function isOwnerUnion(unionId: string | undefined): boolean {
  if (!unionId) return false;
  if (env.ownerUnionId && unionId === env.ownerUnionId) return true;
  const githubId = githubIdFromUnion(unionId);
  return githubId !== null && isOwnerGithubId(githubId, env.ownerGithubId);
}

export async function findUserByUnionId(unionId: string) {
  const rows = await getDb()
    .select()
    .from(schema.users)
    .where(eq(schema.users.unionId, unionId))
    .limit(1);
  return rows.at(0);
}

/** Omit role from the update set so a stored role survives re-login. Promote a verified owner only. */
export function userSignInWrite(data: InsertUser, isOwner: boolean): {
  values: InsertUser;
  updateSet: Partial<InsertUser>;
} {
  const values: InsertUser = { ...data };
  const updateSet: Partial<InsertUser> = { lastSignInAt: new Date(), ...data };
  delete updateSet.role;
  if (isOwner) {
    values.role = "admin";
    updateSet.role = "admin";
  }
  return { values, updateSet };
}

export async function upsertUser(data: InsertUser) {
  const { values, updateSet } = userSignInWrite(data, isOwnerUnion(data.unionId));
  await getDb().insert(schema.users).values(values).onDuplicateKeyUpdate({ set: updateSet });
}

/**
 * Bumps the session generation. Every token issued before this call stops
 * verifying on the next request — which is what logout has to mean when the
 * token itself cannot be taken back from whoever copied it.
 */
export async function rotateUserSession(userId: number): Promise<number> {
  const db = getDb();
  await db
    .update(schema.users)
    .set({ sessionGeneration: sql`${schema.users.sessionGeneration} + 1` })
    .where(eq(schema.users.id, userId));
  const rows = await db
    .select({ sessionGeneration: schema.users.sessionGeneration })
    .from(schema.users)
    .where(eq(schema.users.id, userId))
    .limit(1);
  return rows.at(0)?.sessionGeneration ?? 1;
}

export async function setUserRole(userId: number, role: "user" | "admin") {
  await getDb().update(schema.users).set({ role }).where(eq(schema.users.id, userId));
}
