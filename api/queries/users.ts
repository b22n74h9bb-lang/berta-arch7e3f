import { eq } from "drizzle-orm";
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
  const { role: _role, ...fields } = data;
  const updateSet: Partial<InsertUser> = { lastSignInAt: new Date(), ...fields };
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

export async function setUserRole(userId: number, role: "user" | "admin") {
  await getDb().update(schema.users).set({ role }).where(eq(schema.users.id, userId));
}
