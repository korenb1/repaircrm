// Applies pending plugin migrations against DATABASE_URL and records each
// plugin's manifest in the `plugins` table.
//
//   npm run plugins:sync              all plugins under src/plugins
//   npm run plugins:sync -- turbosms  one plugin
//
// Safe to run repeatedly and in a deploy step. Exits non-zero if any plugin
// failed, so CI stops on a broken migration.

import { loadDotenv } from "./load-env";
import { syncPlugins } from "../src/lib/plugins/installer";

async function main(): Promise<void> {
  loadDotenv();

  const keys = process.argv.slice(2).filter((a) => !a.startsWith("-"));
  const results = await syncPlugins({ keys: keys.length ? keys : undefined });

  if (!results.length) {
    console.log("No plugins found under src/plugins.");
    return;
  }
  for (const r of results) {
    if (r.error) {
      console.error(`✗ ${r.key} ${r.version}: ${r.error}`);
      continue;
    }
    const detail = r.applied.length
      ? `applied ${r.applied.join(", ")}`
      : `up to date (${r.skipped} applied)`;
    console.log(`✓ ${r.key} ${r.version}: ${detail}`);
  }

  if (results.some((r) => r.error)) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
