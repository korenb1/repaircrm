// Makes src/plugins/ match the desired plugins recorded in the database.
//
//   npm run plugins:fetch
//
// Tag mode (prod, default): each desired plugin must be pinned (plugins:pin);
//   the download is verified against the pinned integrity.
// Tracking mode (staging, PLUGINS_TRACK=<branch>): each desired plugin comes
//   from that branch's head, like staging tracks core's develop.
// Local plugin development: PLUGINS_SOURCE_DIR=<checkout of the plugins repo>
//   copies directories instead of downloading. Never set it on a server.
//
// Fetched plugins that are no longer desired are removed, so removing a
// plugin on the Plugins page removes its code from the next build. Its data
// stays (`npm run plugins:uninstall` drops it).

import { existsSync } from "node:fs";
import { cp, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { loadDotenv } from "./load-env";
import { readDesired, withDb, type DesiredRow } from "./plugins-db";
import {
  KEY_RE,
  SOURCE_MARKER,
  pluginsDir,
  pluginsRepo,
  trackedBranch,
} from "../src/lib/plugins/source";
import {
  downloadPlugin,
  readMarker,
  resolveCommit,
  treeIntegrity,
  type SourceMarker,
} from "../src/lib/plugins/source-files";

async function install(key: string, sourceDir: string, marker: SourceMarker): Promise<void> {
  const target = join(pluginsDir(), key);
  const staging = `${target}.incoming`;
  await rm(staging, { recursive: true, force: true });
  await cp(sourceDir, staging, { recursive: true });
  await writeFile(join(staging, SOURCE_MARKER), JSON.stringify(marker, null, 2) + "\n");
  await rm(target, { recursive: true, force: true });
  await rename(staging, target);
}

async function fetchOne(row: DesiredRow): Promise<string> {
  const repo = pluginsRepo();
  const key = row.key;

  const localSource = process.env.PLUGINS_SOURCE_DIR?.trim();
  if (localSource) {
    const dir = join(localSource, key);
    if (!existsSync(join(dir, "plugin.json"))) throw new Error(`${dir}/plugin.json missing`);
    await install(key, dir, { local: dir });
    return `copied from ${dir} (PLUGINS_SOURCE_DIR, unverified)`;
  }

  const branch = trackedBranch();
  let commit: string;
  let ref: string;
  let expected: string | null = null;
  if (branch) {
    ref = branch;
    commit = await resolveCommit(repo, branch);
  } else {
    if (!row.pinned_ref || !row.pinned_commit || !row.pinned_integrity) {
      throw new Error("not pinned (run `npm run plugins:pin`)");
    }
    ref = row.pinned_ref;
    commit = row.pinned_commit;
    expected = row.pinned_integrity;
  }

  const target = join(pluginsDir(), key);
  const marker = await readMarker(target);
  if (
    marker?.commit === commit &&
    existsSync(join(target, "plugin.json")) &&
    marker.integrity &&
    (await treeIntegrity(target)) === marker.integrity &&
    (!expected || marker.integrity === expected)
  ) {
    return `up to date (${ref} @ ${commit.slice(0, 12)})`;
  }

  const { dir, cleanup } = await downloadPlugin(repo, commit, key);
  try {
    const integrity = await treeIntegrity(dir);
    if (expected && integrity !== expected) {
      throw new Error(`integrity mismatch (pinned ${expected}, download ${integrity})`);
    }
    await install(key, dir, { repo, ref, commit, integrity });
  } finally {
    await cleanup();
  }
  return `fetched ${ref} @ ${commit.slice(0, 12)}`;
}

// Removes fetched plugins (they carry a source marker) that are not desired.
async function prune(keep: Set<string>): Promise<string[]> {
  if (!existsSync(pluginsDir())) return [];
  const removed: string[] = [];
  for (const entry of await readdir(pluginsDir(), { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dir = join(pluginsDir(), entry.name);
    if (entry.name.endsWith(".incoming")) {
      await rm(dir, { recursive: true, force: true });
      continue;
    }
    if (keep.has(entry.name) || !existsSync(join(dir, SOURCE_MARKER))) continue;
    await rm(dir, { recursive: true, force: true });
    removed.push(entry.name);
  }
  return removed;
}

async function main(): Promise<void> {
  loadDotenv();
  const rows = await withDb(readDesired);
  let failed = false;

  for (const row of rows) {
    try {
      if (!KEY_RE.test(row.key)) throw new Error(`invalid plugin key "${row.key}"`);
      console.log(`✓ ${row.key}: ${await fetchOne(row)}`);
    } catch (err) {
      failed = true;
      console.error(`✗ ${row.key}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // Never prune after a failure: a half-applied state must not delete code.
  if (!failed) {
    for (const key of await prune(new Set(rows.map((r) => r.key)))) {
      console.log(`- ${key}: removed (no longer desired)`);
    }
  }
  if (!rows.length) console.log("no plugins desired");
  if (failed) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
