// Plugin files: cloning, downloading, extracting and hashing plugin sources.
//
// Deploy-time only (scripts/plugins-*.ts under tsx). Kept out of source.ts so
// the app's server bundle never contains filesystem code that Next would have
// to trace -- see the note at the top of source.ts.

import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import {
  capture,
  COMMIT_RE,
  compareVersions,
  REPO_RE,
  SOURCE_MARKER,
  versionFromTag,
  type ReleaseTag,
} from "./source";

export async function refreshMirror(repo: string, dir: string): Promise<void> {
  const url = `https://github.com/${repo}.git`;
  if (!existsSync(join(dir, "HEAD"))) {
    await mkdir(dir, { recursive: true });
    await capture("git", ["clone", "--quiet", "--bare", "--filter=blob:none", url, dir]);
  }
  await capture("git", [
    "-C", dir, "fetch", "--quiet", "--prune", "--prune-tags", "--force", "--tags",
    "origin", "+refs/heads/*:refs/heads/*",
  ]);
}

/** Release tags matching `<prefix><semver>` in a local repo, newest first. */
export async function listLocalReleases(
  gitDir: string,
  key: string | null,
): Promise<ReleaseTag[]> {
  const prefix = key ? `${key}-v` : "v";
  const fmt = [
    "%(refname:short)",
    "%(if)%(*objectname)%(then)%(*objectname)%(else)%(objectname)%(end)",
    "%(creatordate:iso-strict)",
    "%(contents)",
  ].join("%1f") + "%1e";
  const out = await capture("git", [
    "-C", gitDir, "for-each-ref", `--format=${fmt}`, `refs/tags/${prefix}*`,
  ]);
  return out
    .split("\x1e")
    .map((r) => r.replace(/^\n/, ""))
    .filter(Boolean)
    .map((r) => {
      const [tag, commit, date, notes = ""] = r.split("\x1f");
      return { tag, commit, date: date || null, notes: notes.trim(), version: versionFromTag(tag, key) };
    })
    .filter((t): t is ReleaseTag => Boolean(t.version))
    .sort((a, b) => compareVersions(b.version, a.version));
}

/** Resolves a tag/branch to its commit id via `git ls-remote` (no clone). */
export async function resolveCommit(repo: string, ref: string): Promise<string> {
  if (!REPO_RE.test(repo)) throw new Error(`bad repo "${repo}"`);
  if (COMMIT_RE.test(ref)) return ref;
  const out = await capture("git", [
    "ls-remote", `https://github.com/${repo}.git`,
    `refs/tags/${ref}^{}`, `refs/tags/${ref}`, `refs/heads/${ref}`,
  ]);
  const lines = out.trim().split("\n").filter(Boolean);
  const line = lines.find((l) => l.endsWith("^{}")) ?? lines[0];
  const commit = line?.split(/\s+/)[0];
  if (!commit || !COMMIT_RE.test(commit)) throw new Error(`ref "${ref}" not found in ${repo}`);
  return commit;
}

// ----------------------------------------------------------------- integrity

async function listFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  async function walk(current: string) {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const full = join(current, entry.name);
      if (entry.isSymbolicLink()) {
        throw new Error(`symlinks are not allowed in plugins: ${relative(dir, full)}`);
      }
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile()) out.push(full);
    }
  }
  await walk(dir);
  return out;
}

/**
 * "sha256-<hex>" over every file in a plugin directory: sorted relative paths,
 * each with the sha256 of its contents. Independent of archive format and
 * timestamps -- GitHub does not promise byte-stable tarballs.
 */
export async function treeIntegrity(dir: string): Promise<string> {
  const files = (await listFiles(dir))
    .map((f) => relative(dir, f).split(sep).join("/"))
    .filter((f) => f !== SOURCE_MARKER && !f.endsWith(".DS_Store"))
    .sort();
  const hash = createHash("sha256");
  for (const file of files) {
    const body = await readFile(join(dir, file));
    hash.update(`${file}\0${createHash("sha256").update(body).digest("hex")}\n`);
  }
  return `sha256-${hash.digest("hex")}`;
}

// ------------------------------------------------------------------ download

function assertSafeArchivePath(name: string): void {
  const n = name.replace(/\\/g, "/");
  if (n.startsWith("/") || n.split("/").includes("..")) {
    throw new Error(`unsafe path in archive: ${name}`);
  }
}

/**
 * Downloads <repo>@<commit> and extracts <path> into a temp dir. The caller
 * verifies and moves it into place, then calls cleanup().
 */
export async function downloadPlugin(
  repo: string,
  commit: string,
  path: string,
): Promise<{ dir: string; cleanup: () => Promise<void> }> {
  if (!REPO_RE.test(repo)) throw new Error(`bad repo "${repo}"`);
  if (!COMMIT_RE.test(commit)) throw new Error(`bad commit "${commit}"`);
  if (!path || path.startsWith("/") || path.split("/").includes("..")) {
    throw new Error(`bad path "${path}"`);
  }

  const work = await mkdtemp(join(tmpdir(), "repaircrm-plugin-"));
  const cleanup = () => rm(work, { recursive: true, force: true });
  try {
    const res = await fetch(`https://codeload.github.com/${repo}/tar.gz/${commit}`, {
      redirect: "follow",
    });
    if (!res.ok) throw new Error(`GitHub returned ${res.status} for ${repo}@${commit}`);
    const archive = join(work, "src.tar.gz");
    await writeFile(archive, Buffer.from(await res.arrayBuffer()));

    const names = (await capture("tar", ["-tzf", archive])).split("\n").filter(Boolean);
    names.forEach(assertSafeArchivePath);
    const top = names[0]?.split("/")[0];
    if (!top) throw new Error("empty archive");

    const extracted = join(work, "x");
    await mkdir(extracted);
    await capture("tar", ["-xzf", archive, "-C", extracted]);

    const source = join(extracted, top, path);
    if (!existsSync(join(source, "plugin.json"))) {
      throw new Error(`${path}/plugin.json not found in ${repo}@${commit.slice(0, 12)}`);
    }
    const dir = join(work, "plugin");
    await cp(source, dir, { recursive: true });
    return { dir, cleanup };
  } catch (err) {
    await cleanup();
    throw err;
  }
}

export async function readManifest(dir: string): Promise<{ key: string; version: string; name?: string }> {
  const m = JSON.parse(await readFile(join(dir, "plugin.json"), "utf8"));
  if (typeof m.key !== "string" || typeof m.version !== "string") {
    throw new Error("plugin.json lacks key/version");
  }
  return { key: m.key, version: m.version, name: typeof m.name === "string" ? m.name : undefined };
}

export interface SourceMarker {
  repo?: string;
  ref?: string | null;
  commit?: string;
  integrity?: string;
  version?: string;
  local?: string;
}

export async function readMarker(dir: string): Promise<SourceMarker | null> {
  try {
    return JSON.parse(await readFile(join(dir, SOURCE_MARKER), "utf8")) as SourceMarker;
  } catch {
    return null;
  }
}
