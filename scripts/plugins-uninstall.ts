// Drops a plugin's objects and forgets its migration history.
//
//   npm run plugins:uninstall -- turbosms --yes
//
// Irreversible: the plugin's tables and their rows are deleted. Requires an
// explicit --yes so it cannot run by accident.

import { loadDotenv } from "./load-env";
import { uninstallPlugin } from "../src/lib/plugins/installer";

async function main(): Promise<void> {
  loadDotenv();

  const args = process.argv.slice(2);
  const key = args.find((a) => !a.startsWith("-"));
  const confirmed = args.includes("--yes");

  if (!key) {
    console.error("Usage: npm run plugins:uninstall -- <plugin-key> --yes");
    process.exitCode = 1;
    return;
  }
  if (!confirmed) {
    console.error(
      `Refusing to uninstall "${key}" without --yes. This deletes the plugin's tables and data.`,
    );
    process.exitCode = 1;
    return;
  }

  await uninstallPlugin(key);
  console.log(`✓ ${key} uninstalled`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
