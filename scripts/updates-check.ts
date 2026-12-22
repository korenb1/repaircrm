// Release-based update check (prod). Run by deploy/update.sh `check` from the
// app checkout, after it fetched origin's tags:
//
//   tsx scripts/updates-check.ts --mirror <dir> --out <status.json>
//
// Core: a release is a `v<semver>` tag; one is pending when its commit is not
//   in HEAD yet. Commits on main without a tag are never offered.
// Plugins: a release is a `<key>-v<semver>` tag in the plugins repo; one is
//   pending for a plugin that is installed at an older version. New plugins
//   that are not installed never raise the banner.
// The annotated tag message is shown as the release's changelog.

import { existsSync, readdirSync } from "node:fs";
import { writeFile, rename } from "node:fs/promises";
import { join } from "node:path";
import {
  capture,
  compareVersions,
  installedVersion,
  pluginsDir,
  pluginsRepo,
  type ReleaseTag,
} from "../src/lib/plugins/source";
import {
  listLocalReleases,
  readManifest,
  readMarker,
  refreshMirror,
} from "../src/lib/plugins/source-files";

interface Release {
  scope: string; // "core" or a plugin key
  name: string;
  tag: string;
  version: string;
  notes: string;
  date: string | null;
}

function arg(name: string): string {
  const i = process.argv.indexOf(name);
  const v = i >= 0 ? process.argv[i + 1] : undefined;
  if (!v) throw new Error(`missing ${name}`);
  return v;
}

async function isAncestor(commit: string): Promise<boolean> {
  try {
    await capture("git", ["merge-base", "--is-ancestor", commit, "HEAD"]);
    return true;
  } catch {
    return false;
  }
}

async function installedPlugins(): Promise<Map<string, { version: string; name: string }>> {
  const out = new Map<string, { version: string; name: string }>();
  const dir = pluginsDir();
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (!e.isDirectory() || e.name.endsWith(".incoming")) continue;
    try {
      const m = await readManifest(join(dir, e.name));
      const marker = await readMarker(join(dir, e.name));
      out.set(m.key, {
        version: installedVersion(m.key, marker?.ref, m.version),
        name: m.name ?? m.key,
      });
    } catch {
      /* not a plugin */
    }
  }
  return out;
}

async function main(): Promise<void> {
  const mirror = arg("--mirror");
  const outFile = arg("--out");

  // ----- core
  const head = (await capture("git", ["rev-parse", "HEAD"])).trim();
  const coreTags = await listLocalReleases(".", null);
  const corePending: ReleaseTag[] = [];
  let coreCurrent: ReleaseTag | null = null;
  for (const t of coreTags) {
    if (await isAncestor(t.commit)) {
      coreCurrent ??= t; // newest tag already contained in HEAD
    } else {
      corePending.push(t);
    }
  }
  corePending.sort((a, b) => compareVersions(a.version, b.version));
  const coreTarget = corePending.at(-1) ?? null;

  // ----- plugins
  const installed = await installedPlugins();
  const plugins: Record<string, unknown> = {};
  const pluginReleases: Release[] = [];
  let pluginError: string | null = null;
  try {
    await refreshMirror(pluginsRepo(), mirror);
    const refs = await capture("git", ["-C", mirror, "for-each-ref", "--format=%(refname:short)", "refs/tags/"]);
    const keys = new Set(
      refs.split("\n").map((t) => /^([a-z][a-z0-9-]*)-v\d+\.\d+\.\d+$/.exec(t)?.[1]).filter(Boolean) as string[],
    );
    for (const key of [...keys].sort()) {
      const tags = await listLocalReleases(mirror, key);
      const current = installed.get(key) ?? null;
      const newer = current
        ? tags.filter((t) => compareVersions(t.version, current.version) > 0)
        : [];
      newer.sort((a, b) => compareVersions(a.version, b.version));
      plugins[key] = {
        installed: current?.version ?? null,
        latest: tags[0] ? { tag: tags[0].tag, version: tags[0].version, notes: tags[0].notes, date: tags[0].date } : null,
        releases: newer.map((t) => ({ tag: t.tag, version: t.version, notes: t.notes, date: t.date })),
      };
      for (const t of newer) {
        pluginReleases.push({
          scope: key, name: current?.name ?? key, tag: t.tag, version: t.version, notes: t.notes, date: t.date,
        });
      }
    }
  } catch (err) {
    // Core updates must still be offered when the plugins repo is unreachable.
    pluginError = err instanceof Error ? err.message : String(err);
  }

  const releases: Release[] = [
    ...corePending.map((t) => ({
      scope: "core", name: "RepairCRM", tag: t.tag, version: t.version, notes: t.notes, date: t.date,
    })),
    ...pluginReleases,
  ];

  // `latest` doubles as the banner's dismiss key: any new release changes it.
  const latest = releases.length ? releases.map((r) => r.tag).join(",") : coreCurrent?.tag ?? head;

  const status = {
    current: coreCurrent?.tag ?? head.slice(0, 8),
    latest,
    available: releases.length > 0,
    count: releases.length,
    commits: [],
    releases,
    coreTarget: coreTarget?.tag ?? null,
    plugins,
    pluginError,
    checkedAt: new Date().toISOString(),
  };
  await writeFile(`${outFile}.tmp`, JSON.stringify(status, null, 2));
  await rename(`${outFile}.tmp`, outFile);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
