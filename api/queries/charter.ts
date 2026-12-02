import { desc, eq, sql } from "drizzle-orm";
import {
  CHARTER_HISTORY_LIMIT,
  type CharterHistoryItem,
  type CharterVersion,
} from "@contracts/charter";
import { charters } from "@db/schema";
import { log } from "../lib/logger";
import { getDb } from "./connection";
import { CharterStorageError } from "../charter/errors";

/*
 * The table is created by db/migrations/0001_charters.sql, not from a request
 * path. Creating it here meant the application needed DDL rights in production
 * and that a missing migration looked like a transient error instead of a
 * deployment mistake.
 */

/** Keeps the storage-error contract while the DDL lives in the migration. */
async function charterQuery<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    log.error("charters query failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    throw error instanceof CharterStorageError ? error : new CharterStorageError();
  }
}

function toVersion(row: {
  version: number;
  body: string;
  authorUserId: number;
  createdAt: Date;
  restoredFromVersion: number | null;
}): CharterVersion {
  return {
    version: row.version,
    body: row.body,
    authorUserId: Number(row.authorUserId),
    createdAt: row.createdAt,
    restoredFromVersion: row.restoredFromVersion,
  };
}

export async function latestCharter(): Promise<CharterVersion | null> {
  const rows = await charterQuery(async () =>
    getDb().select().from(charters).orderBy(desc(charters.version)).limit(1),
  );
  const row = rows.at(0);
  return row ? toVersion(row) : null;
}

export async function charterByVersion(version: number): Promise<CharterVersion | null> {
  const rows = await charterQuery(async () =>
    getDb().select().from(charters).where(eq(charters.version, version)).limit(1),
  );
  const row = rows.at(0);
  return row ? toVersion(row) : null;
}

export async function listCharterHistory(): Promise<CharterHistoryItem[]> {
  const rows = await charterQuery(async () =>
    getDb()
      .select({
        version: charters.version,
        createdAt: charters.createdAt,
        authorUserId: charters.authorUserId,
        restoredFromVersion: charters.restoredFromVersion,
        chars: sql<number>`char_length(${charters.body})`,
      })
      .from(charters)
      .orderBy(desc(charters.version))
      .limit(CHARTER_HISTORY_LIMIT),
  );
  return rows.map((row) => ({
    version: row.version,
    createdAt: row.createdAt,
    authorUserId: Number(row.authorUserId),
    restoredFromVersion: row.restoredFromVersion,
    chars: Number(row.chars),
  }));
}

export async function insertCharterVersion(row: CharterVersion): Promise<void> {
  await charterQuery(async () => {
    await getDb().insert(charters).values({
      version: row.version,
      body: row.body,
      authorUserId: row.authorUserId,
      restoredFromVersion: row.restoredFromVersion,
      createdAt: row.createdAt,
    });
  });
}
