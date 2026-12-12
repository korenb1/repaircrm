// Pins desired plugins to exact commits (prod / tag mode).
//
//   npm run plugins:pin                    resolve pending pins (deploy.sh)
//   npm run plugins:pin -- --latest        move installed plugins to their newest tag
//   npm run plugins:pin -- <key> [tag]     request one plugin (default: newest tag)
//
// A pin is ref + commit + integrity. Once set it is kept even if the tag is
// later moved; only a new request (a different ref) re-resolves it. In
// tracking mode (PLUGINS_TRACK, staging) there is nothing to pin.

import { loadDotenv } from "./load-env";
import { readDesired, withDb } from "./plugins-db";
import {
  KEY_RE,
  listRemoteReleases,
  pluginsRepo,
  trackedBranch,
} from "../src/lib/plugins/source";
import {
  downloadPlugin,
  readManifest,
  resolveCommit,
  treeIntegrity,
} from "../src/lib/plugins/source-files";

async function pin(key: string, ref: string) {
  const repo = pluginsRepo();
  const commit = await resolveCommit(repo, ref);
  const { dir, cleanup } = await downloadPlugin(repo, commit, key);
  try {
    const manifest = await readManifest(dir);
    if (manifest.key !== key) {
      throw new Error(`${key}/plugin.json declares key "${manifest.key}"`);
    }
    return { commit, integrity: await treeIntegrity(dir), version: manifest.version };
  } finally {
    await cleanup();
  }
}

async function latestTag(key: string): Promise<string> {
  const [newest] = await listRemoteReleases(pluginsRepo(), key);
  if (!newest) throw new Error(`no ${key}-v<version> tag in ${pluginsRepo()}`);
  return newest.tag;
}

async function main(): Promise<void> {
  loadDotenv();
  const args = process.argv.slice(2);
  const latest = args.includes("--latest");
  const [key, ref] = args.filter((a) => !a.startsWith("--"));

  if (trackedBranch()) {
    console.log(`tracking ${pluginsRepo()}@${trackedBranch()}: nothing to pin`);
    return;
  }

  await withDb(async (db) => {
    if (key) {
      if (!KEY_RE.test(key)) throw new Error(`invalid plugin key "${key}"`);
      const tag = ref ?? (await latestTag(key));
      await db.query(
        `insert into plugins (key, desired, pinned_ref, pinned_commit, pinned_integrity,
                              requested_by, requested_at)
         values ($1, true, $2, null, null, 'cli', now())
         on conflict (key) do update
           set desired = true, pinned_ref = excluded.pinned_ref,
               pinned_commit = null, pinned_integrity = null,
               requested_by = 'cli', requested_at = now()`,
        [key, tag],
      );
    }

    let failed = false;
    for (const row of await readDesired(db)) {
      try {
        let tag = row.pinned_ref ?? (await latestTag(row.key));
        if (latest) {
          const newest = await latestTag(row.key);
          if (newest !== row.pinned_ref) tag = newest;
        }
        if (tag === row.pinned_ref && row.pinned_commit && row.pinned_integrity) {
          console.log(`✓ ${row.key}: ${tag} (pinned)`);
          continue;
        }
        const p = await pin(row.key, tag);
        await db.query(
          `update plugins set pinned_ref = $2, pinned_commit = $3, pinned_integrity = $4
           where key = $1`,
          [row.key, tag, p.commit, p.integrity],
        );
        console.log(`✓ ${row.key}: ${tag} -> ${p.commit.slice(0, 12)} (${p.version})`);
      } catch (err) {
        failed = true;
        console.error(`✗ ${row.key}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    if (failed) process.exitCode = 1;
  });
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
