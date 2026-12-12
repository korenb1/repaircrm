// Generic plugin installer.
//
// A plugin is a directory under `src/plugins/<key>/` containing:
//
//   plugin.json          manifest (see PluginManifest)
//   migrations/NNN_*.sql numbered SQL, applied in manifest order
//   uninstall.sql        optional teardown script
//
// Migrations are numbered, never timestamped, and their order comes from the
// manifest. They are applied by this module and tracked in
// `app_plugin_migrations` -- they must NOT be copied into
// `supabase/migrations`, which is a single CLI-owned timeline keyed by the
// filename prefix. Two plugins would collide there, and a plugin shipped with
// an older timestamp makes `supabase db push` refuse the out-of-order file.
//
// Server-only: DDL cannot go through PostgREST, so this talks to Postgres
// directly through DATABASE_URL.

import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { Client } from "pg";

/** Host plugin API version. A manifest asking for a different one is refused. */
export const PLUGIN_API_VERSION = 1;

const KEY_RE = /^[a-z][a-z0-9-]{1,39}$/;
const MIGRATION_RE = /^[0-9]{3}_[A-Za-z0-9_]+\.sql$/;

export interface PluginManifest {
  key: string;
  name: string;
  version: string;
  /** Host API version the plugin was written against. */
  api: number;
  /** Minimum app version, e.g. ">=0.1.0". Informational for now. */
  app?: string;
  description?: string;
  migrations: string[];
  uninstall?: string;
}

export interface PluginSyncResult {
  key: string;
  version: string;
  /** Migration files applied by this run. */
  applied: string[];
  /** Already applied and checksum-matched. */
  skipped: number;
  error?: string;
}

export function pluginRoot(): string {
  return join(process.cwd(), "src", "plugins");
}

function pluginDir(key: string): string {
  if (!KEY_RE.test(key)) throw new Error(`Invalid plugin key: ${key}`);
  return join(pluginRoot(), key);
}

/** Reads and validates `src/plugins/<key>/plugin.json`. Null when absent. */
export function loadManifest(key: string): PluginManifest | null {
  const file = join(pluginDir(key), "plugin.json");
  if (!existsSync(file)) return null;

  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch (err) {
    throw new Error(`plugin.json for "${key}" is not valid JSON: ${String(err)}`);
  }
  const m = raw as Partial<PluginManifest>;

  for (const field of ["key", "name", "version"] as const) {
    if (typeof m[field] !== "string" || !m[field]!.trim()) {
      throw new Error(`plugin.json for "${key}" is missing "${field}"`);
    }
  }
  if (m.key !== key) {
    throw new Error(`plugin.json for "${key}" declares key "${m.key}"`);
  }
  if (m.api !== PLUGIN_API_VERSION) {
    throw new Error(
      `Plugin "${key}" targets plugin API ${String(m.api)}; this host provides ${PLUGIN_API_VERSION}`,
    );
  }
  for (const file of m.migrations ?? []) {
    if (!MIGRATION_RE.test(file)) {
      throw new Error(
        `Plugin "${key}" migration "${file}" must be named NNN_name.sql (three digits, no timestamps)`,
      );
    }
  }

  return {
    key: m.key,
    name: m.name!,
    version: m.version!,
    api: m.api,
    app: m.app,
    description: m.description,
    migrations: m.migrations ?? [],
    uninstall: m.uninstall,
  };
}

/** Keys of every plugin directory that carries a manifest. */
export function listPluginKeys(): string[] {
  const root = pluginRoot();
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(join(root, d.name, "plugin.json")))
    .map((d) => d.name)
    .sort();
}

export function listManifests(): PluginManifest[] {
  const out: PluginManifest[] = [];
  for (const key of listPluginKeys()) {
    const manifest = loadManifest(key);
    if (manifest) out.push(manifest);
  }
  return out;
}

function readSql(key: string, file: string): string {
  if (file.includes("/") || file.includes("\\") || file.includes("..")) {
    throw new Error(`Refusing path traversal in plugin file name: ${file}`);
  }
  const path = join(pluginDir(key), "migrations", file);
  if (!existsSync(path)) {
    throw new Error(`Plugin "${key}" is missing migrations/${file}`);
  }
  return readFileSync(path, "utf8");
}

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function connectionString(): string {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) {
    throw new Error(
      "DATABASE_URL is not set; the plugin installer needs a direct Postgres connection",
    );
  }
  return url;
}

// Created here as well as in the core migration so `plugins:sync` still works
// on a database that has not picked up the latest core migrations yet.
const LEDGER_DDL = `
create table if not exists app_plugin_migrations (
  plugin_key text not null,
  file       text not null,
  checksum   text not null,
  applied_at timestamptz not null default now(),
  primary key (plugin_key, file)
)`;

/**
 * Applies a plugin's pending migrations and records its manifest, in one
 * transaction with a cross-process advisory lock.
 *
 * Re-running is always safe: applied files are skipped. A file that changed
 * after being applied aborts the whole run -- ship a new numbered migration
 * instead of editing history.
 */
async function applyPlugin(
  client: Client,
  manifest: PluginManifest,
): Promise<PluginSyncResult> {
  const applied: string[] = [];
  let skipped = 0;

  await client.query("begin");
  try {
    await client.query("select pg_advisory_xact_lock(hashtext($1))", [
      "app_plugin_migrations",
    ]);
    await client.query(LEDGER_DDL);

    const { rows } = await client.query<{ file: string; checksum: string }>(
      "select file, checksum from app_plugin_migrations where plugin_key = $1",
      [manifest.key],
    );
    const already = new Map(rows.map((r) => [r.file, r.checksum]));

    for (const file of manifest.migrations) {
      const sql = readSql(manifest.key, file);
      const checksum = sha256(sql);
      const previous = already.get(file);

      if (previous !== undefined) {
        if (previous !== checksum) {
          throw new Error(
            `Plugin "${manifest.key}" changed migration ${file} after it was applied. ` +
              "Migrations are append-only; add the next numbered file instead.",
          );
        }
        skipped++;
        continue;
      }

      await client.query(sql);
      await client.query(
        "insert into app_plugin_migrations (plugin_key, file, checksum) values ($1, $2, $3)",
        [manifest.key, file, checksum],
      );
      applied.push(file);
    }

    // Distribution metadata only: never touches `config` or `enabled`, which
    // belong to the settings UI.
    await client.query(
      `insert into plugins (key, version, manifest, installed_at)
       values ($1, $2, $3::jsonb, now())
       on conflict (key) do update
         set version      = excluded.version,
             manifest     = excluded.manifest,
             installed_at = coalesce(plugins.installed_at, now()),
             updated_at   = now()`,
      [manifest.key, manifest.version, JSON.stringify(manifest)],
    );

    await client.query("commit");
  } catch (err) {
    await client.query("rollback").catch(() => {});
    throw err;
  }

  return { key: manifest.key, version: manifest.version, applied, skipped };
}

/**
 * Runs pending migrations for every plugin (or the given keys) against
 * DATABASE_URL. One failing plugin does not stop the others; the failure is
 * reported in its result and the caller decides the exit code.
 */
export async function syncPlugins(opts?: {
  keys?: string[];
  connection?: string;
}): Promise<PluginSyncResult[]> {
  const keys = opts?.keys?.length ? opts.keys : listPluginKeys();
  const manifests: PluginManifest[] = [];
  for (const key of keys) {
    const manifest = loadManifest(key);
    if (!manifest) throw new Error(`No plugin.json found for "${key}"`);
    manifests.push(manifest);
  }
  if (!manifests.length) return [];

  const client = new Client({ connectionString: opts?.connection ?? connectionString() });
  await client.connect();
  try {
    const results: PluginSyncResult[] = [];
    for (const manifest of manifests) {
      try {
        results.push(await applyPlugin(client, manifest));
      } catch (err) {
        results.push({
          key: manifest.key,
          version: manifest.version,
          applied: [],
          skipped: 0,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    return results;
  } finally {
    await client.end();
  }
}

/**
 * Drops a plugin's objects. Irreversible -- the caller must confirm.
 * The migration ledger rows are removed too, so a later reinstall replays
 * from scratch.
 */
export async function uninstallPlugin(
  key: string,
  opts?: { connection?: string },
): Promise<void> {
  const manifest = loadManifest(key);
  if (!manifest) throw new Error(`No plugin.json found for "${key}"`);
  if (!manifest.uninstall) {
    throw new Error(`Plugin "${key}" ships no uninstall script`);
  }
  const file = manifest.uninstall;
  if (file.includes("/") || file.includes("\\") || file.includes("..")) {
    throw new Error(`Refusing path traversal in uninstall script: ${file}`);
  }
  const path = join(pluginDir(key), file);
  if (!existsSync(path)) {
    throw new Error(`Plugin "${key}" is missing ${file}`);
  }

  const client = new Client({ connectionString: opts?.connection ?? connectionString() });
  await client.connect();
  try {
    await client.query("begin");
    await client.query(readFileSync(path, "utf8"));
    await client.query("delete from app_plugin_migrations where plugin_key = $1", [key]);
    await client.query("commit");
  } catch (err) {
    await client.query("rollback").catch(() => {});
    throw err;
  } finally {
    await client.end();
  }
}
