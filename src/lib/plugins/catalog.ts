// Plugins page data: the plugins repo's index merged with what this build
// contains (generated registry), what the admin asked for (plugins.desired),
// and the newest release of each plugin.
//
// Listing never installs anything and a plugin that is not installed never
// counts as an update -- updates are only offered for installed plugins.

import type { SupabaseClient } from "@supabase/supabase-js";
import { installedPlugins } from "@/lib/plugins/registry.server";
import {
  compareVersions,
  listRemoteReleases,
  pluginsRepo,
  trackedBranch,
} from "@/lib/plugins/source";
import type { CatalogEntry, CatalogRow, PluginApplyMode } from "@/lib/plugins/sdk";
import { readUpdateState, updaterDir } from "@/lib/updater";

const REVALIDATE_SECONDS = 300;

export function applyMode(): PluginApplyMode {
  if (updaterDir()) return "updater";
  if (trackedBranch()) return "autodeploy";
  return "manual";
}

function isEntry(value: Partial<CatalogEntry>): value is CatalogEntry {
  return Boolean(
    typeof value.key === "string" && value.key.trim() &&
      typeof value.name === "string" && value.name.trim() &&
      typeof value.version === "string" && value.version.trim(),
  );
}

/** index.json from the branch this environment follows (main by default). */
export async function readIndex(): Promise<CatalogEntry[]> {
  const override = process.env.PLUGIN_CATALOG_URL?.trim();
  const url =
    override ||
    `https://raw.githubusercontent.com/${pluginsRepo()}/${trackedBranch() ?? "main"}/index.json`;
  try {
    const res = await fetch(url, {
      next: { revalidate: REVALIDATE_SECONDS },
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return [];
    const raw = (await res.json()) as { plugins?: Partial<CatalogEntry>[] };
    return (raw.plugins ?? []).filter(isEntry);
  } catch {
    return [];
  }
}

type Releases = Awaited<ReturnType<typeof listRemoteReleases>>;

interface Latest {
  version: string;
  tag: string | null;
  notes: string | null;
}

// Prod: the updater's check already resolved tags and their changelogs.
// Without it (local), ask git for tag names. Staging: the branch's version, or
// the newest tag when index.json was not bumped for it.
async function latestFor(
  entry: CatalogEntry,
  statusPlugins: Record<string, any>,
  branchReleases: Releases,
): Promise<Latest | null> {
  if (trackedBranch()) {
    const tagged = branchReleases[0]?.version;
    const version = tagged && compareVersions(tagged, entry.version) > 0 ? tagged : entry.version;
    return { version, tag: null, notes: null };
  }
  const fromStatus = statusPlugins[entry.key]?.latest;
  if (fromStatus?.version) {
    return { version: fromStatus.version, tag: fromStatus.tag, notes: fromStatus.notes || null };
  }
  try {
    const [newest] = await listRemoteReleases(pluginsRepo(), entry.key);
    return newest ? { version: newest.version, tag: newest.tag, notes: null } : null;
  } catch {
    return null;
  }
}

export async function readCatalog(admin: SupabaseClient): Promise<CatalogRow[]> {
  const entries = await readIndex();
  if (!entries.length) return [];

  const [{ data: rows }, status] = await Promise.all([
    admin.from("plugins").select("key, desired, enabled, pinned_ref"),
    updaterDir() ? readUpdateState() : Promise.resolve(null),
  ]);
  const desired = new Map((rows ?? []).map((r: any) => [r.key as string, Boolean(r.desired)]));
  const enabled = new Map((rows ?? []).map((r: any) => [r.key as string, Boolean(r.enabled)]));
  const pinned = new Map((rows ?? []).map((r: any) => [r.key as string, r.pinned_ref as string | null]));
  const statusPlugins = (status?.plugins ?? {}) as Record<string, any>;

  const out = await Promise.all(
    entries.map(async (entry): Promise<CatalogRow> => {
      const built = installedPlugins[entry.key] ?? null;
      const wants = desired.get(entry.key) ?? false;
      const branchReleases = trackedBranch()
        ? await listRemoteReleases(pluginsRepo(), entry.key).catch((): Releases => [])
        : [];
      const latest = await latestFor(entry, statusPlugins, branchReleases);
      // Branch builds carry no tag; a tag on the built commit names the version.
      const builtVersion =
        branchReleases.find((r) => r.commit === built?.commit)?.version ?? built?.version ?? null;
      const pin = pinned.get(entry.key);
      const updating = Boolean(!trackedBranch() && pin && built?.ref && pin !== built.ref);
      return {
        ...entry,
        installed: Boolean(built),
        installedVersion: builtVersion,
        desired: wants,
        enabled: enabled.get(entry.key) ?? false,
        pending: wants && (!built || updating) ? "install" : !wants && built ? "remove" : null,
        latestVersion: latest?.version ?? null,
        latestTag: latest?.tag ?? null,
        notes: latest?.notes ?? null,
        updateAvailable: Boolean(
          built && latest && !trackedBranch() && compareVersions(latest.version, built.version) > 0,
        ),
      };
    }),
  );
  return out.sort((a, b) => a.name.localeCompare(b.name));
}
