// Desired plugin state, read/written by the deploy scripts over DATABASE_URL.

import { Client } from "pg";

export interface DesiredRow {
  key: string;
  desired: boolean;
  pinned_ref: string | null;
  pinned_commit: string | null;
  pinned_integrity: string | null;
}

export async function withDb<T>(fn: (db: Client) => Promise<T>): Promise<T> {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) throw new Error("DATABASE_URL is not set");
  const db = new Client({ connectionString: url });
  await db.connect();
  try {
    return await fn(db);
  } finally {
    await db.end();
  }
}

export async function readDesired(db: Client): Promise<DesiredRow[]> {
  // Before the desired-state migration there is nothing to install.
  const { rows: cols } = await db.query(
    `select 1 from information_schema.columns
     where table_name = 'plugins' and column_name = 'desired'`,
  );
  if (!cols.length) return [];
  const { rows } = await db.query<DesiredRow>(
    `select key, desired, pinned_ref, pinned_commit, pinned_integrity
     from plugins where desired order by key`,
  );
  return rows;
}
