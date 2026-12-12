import "server-only";
import { readFile, writeFile, open } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import {
  isBusy,
  type UpdateAction,
  type UpdateErrorCode,
  type UpdateJob,
  type UpdateState,
} from "@/lib/updater-types";

// Bridge to deploy/update.sh. The app never runs the update itself, since it
// would restart itself mid-job. It reads the runner's state files and drops a
// request file, which repaircrm-update@<env>.path picks up.
//
// Enabled by UPDATER_DIR in .env.production (prod only, set by install.sh).
// Unset in dev and staging, where the banner does not render.

const LOG_TAIL_BYTES = 16 * 1024;

export function updaterDir(): string | null {
  return process.env.UPDATER_DIR || null;
}

async function readJson<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as T;
  } catch {
    return null;
  }
}

async function tail(file: string, bytes: number): Promise<string> {
  let fh;
  try {
    fh = await open(file, "r");
    const { size } = await fh.stat();
    const start = Math.max(0, size - bytes);
    const buf = Buffer.alloc(size - start);
    await fh.read(buf, 0, buf.length, start);
    let text = buf.toString("utf8");
    // Drop the partial first line of a cut-off tail.
    if (start > 0) text = text.slice(text.indexOf("\n") + 1);
    // deploy.sh colours its headings.
    return text.replace(/\x1b\[[0-9;]*m/g, "");
  } catch {
    return "";
  } finally {
    await fh?.close();
  }
}

export async function readUpdateState(): Promise<UpdateState | null> {
  const dir = updaterDir();
  if (!dir) return null;

  type Status = Pick<
    UpdateState,
    | "current"
    | "latest"
    | "available"
    | "count"
    | "commits"
    | "releases"
    | "plugins"
    | "checkedAt"
  >;
  const [status, job, rollback, request, log] = await Promise.all([
    readJson<Status>(path.join(dir, "status.json")),
    readJson<UpdateJob>(path.join(dir, "job.json")),
    readJson<{ sha: string; toSha: string; backupAt?: string }>(
      path.join(dir, "rollback.json"),
    ),
    readJson<{ action?: string }>(path.join(dir, "request")),
    tail(path.join(dir, "job.log"), LOG_TAIL_BYTES),
  ]);

  const pending =
    request?.action === "update" ||
    request?.action === "plugins" ||
    request?.action === "rollback"
      ? request.action
      : null;

  return {
    current: status?.current ?? null,
    latest: status?.latest ?? null,
    available: Boolean(status?.available),
    count: status?.count ?? 0,
    commits: status?.commits ?? [],
    releases: status?.releases ?? [],
    plugins: status?.plugins ?? {},
    checkedAt: status?.checkedAt ?? null,
    job,
    pending,
    rollback: rollback?.sha
      ? {
          sha: rollback.sha,
          toSha: rollback.toSha,
          backupAt: rollback.backupAt ?? null,
        }
      : null,
    log,
  };
}

export async function requestUpdateAction(
  action: UpdateAction,
  requestedBy: string,
): Promise<{ ok: true } | { ok: false; code: UpdateErrorCode }> {
  const dir = updaterDir();
  if (!dir) return { ok: false, code: "invalid" };

  const state = await readUpdateState();
  if (!state || isBusy(state)) return { ok: false, code: "busy" };
  if (action === "update" && !state.available) {
    return { ok: false, code: "noUpdate" };
  }
  if (action === "rollback" && !state.rollback) {
    return { ok: false, code: "noRollback" };
  }

  try {
    // wx fails if a request is already waiting, so two admins clicking at
    // once start one job.
    await writeFile(
      path.join(dir, "request"),
      JSON.stringify({ action, requestedBy, id: randomUUID() }),
      { flag: "wx", mode: 0o600 },
    );
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "EEXIST") {
      return { ok: false, code: "busy" };
    }
    throw e;
  }
  return { ok: true };
}
