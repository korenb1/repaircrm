// Plugin sources: the plugins repo, its tags and version helpers.
//
// Imported by the app's server code (catalog, manage route) as well as the
// deploy scripts, so this module stays free of filesystem access: anything
// that reads or writes plugin files at deploy time lives in source-files.ts.
// A dynamic fs path here would make Next trace the whole project into the
// server bundle.
//
// Versioning: a plugin release is an annotated tag `<key>-v<semver>` in the
// plugins repo; the tag message is its changelog. Core releases are `v<semver>`
// tags in the core repo.

import { spawn } from "node:child_process";
import { join } from "node:path";

export const DEFAULT_PLUGINS_REPO = "korenb1/repaircrm-plugins";
export const KEY_RE = /^[a-z][a-z0-9-]{1,39}$/;
export const REPO_RE = /^[\w.-]+\/[\w.-]+$/;
// SHA-1 (40) or SHA-256 (64) object ids.
export const COMMIT_RE = /^[0-9a-f]{40}([0-9a-f]{24})?$/;
// Written next to a fetched plugin; excluded from the integrity hash.
export const SOURCE_MARKER = ".source.json";

export function pluginsRepo(): string {
  const repo = process.env.PLUGINS_REPO?.trim() || DEFAULT_PLUGINS_REPO;
  if (!REPO_RE.test(repo)) throw new Error(`bad PLUGINS_REPO "${repo}"`);
  return repo;
}

/** Branch staging tracks (PLUGINS_TRACK), or null for tag-pinned installs. */
export function trackedBranch(): string | null {
  const branch = process.env.PLUGINS_TRACK?.trim();
  if (!branch) return null;
  if (!/^[\w./-]+$/.test(branch) || branch.includes("..")) {
    throw new Error(`bad PLUGINS_TRACK "${branch}"`);
  }
  return branch;
}

export function pluginsDir(root = process.cwd()): string {
  return join(root, "src", "plugins");
}

export function capture(cmd: string, args: string[], cwd?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
      // Never prompt for credentials: the plugins repo is public.
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    });
    let out = "";
    let err = "";
    child.stdout.on("data", (c) => (out += String(c)));
    child.stderr.on("data", (c) => (err += String(c)));
    child.on("error", reject);
    child.on("close", (code) =>
      code === 0 ? resolve(out) : reject(new Error(`${cmd} exited ${code}: ${err.trim()}`)),
    );
  });
}

// ------------------------------------------------------------------ versions

export function parseVersion(v: string): number[] | null {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(v.trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

export function compareVersions(a: string, b: string): number {
  const pa = parseVersion(a) ?? [0, 0, 0];
  const pb = parseVersion(b) ?? [0, 0, 0];
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
  return 0;
}

/** "turbosms-v1.2.0" -> "1.2.0" for key "turbosms"; null if not a release tag. */
export function versionFromTag(tag: string, key: string | null): string | null {
  const prefix = key ? `${key}-v` : "v";
  if (!tag.startsWith(prefix)) return null;
  const version = tag.slice(prefix.length);
  return parseVersion(version) ? version : null;
}

/** Version of a fetched plugin: its release tag wins over an unbumped plugin.json. */
export function installedVersion(key: string, ref: unknown, manifestVersion: string): string {
  return (typeof ref === "string" && versionFromTag(ref, key)) || manifestVersion;
}

// ---------------------------------------------------------------------- tags

export interface ReleaseTag {
  tag: string;
  version: string;
  commit: string;
  /** Annotated tag message (the changelog); commit message for lightweight tags. */
  notes: string;
  date: string | null;
}

/** Release tags for one plugin, newest first, via `git ls-remote` (no notes). */
export async function listRemoteReleases(
  repo: string,
  key: string,
): Promise<Omit<ReleaseTag, "notes" | "date">[]> {
  const out = await capture("git", [
    "ls-remote",
    "--tags",
    `https://github.com/${repo}.git`,
    `refs/tags/${key}-v*`,
  ]);
  const byTag = new Map<string, string>();
  for (const line of out.split("\n").filter(Boolean)) {
    const [sha, ref] = line.split(/\s+/);
    const peeled = ref.endsWith("^{}");
    const tag = ref.replace(/^refs\/tags\//, "").replace(/\^\{\}$/, "");
    // Annotated tags list the tag object and the peeled commit; keep the commit.
    if (peeled || !byTag.has(tag)) byTag.set(tag, sha);
  }
  return [...byTag.entries()]
    .map(([tag, commit]) => ({ tag, commit, version: versionFromTag(tag, key) }))
    .filter((t): t is { tag: string; commit: string; version: string } => Boolean(t.version))
    .sort((a, b) => compareVersions(b.version, a.version));
}

/**
 * Blobless bare mirror of a repo, refreshed on each call. Used where tag
 * messages (changelogs) are needed -- `ls-remote` cannot return them.
 */
