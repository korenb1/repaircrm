// Shapes shared by the updater API route and the update banner. The files
// behind them are written by deploy/update.sh; see src/lib/updater.ts.

export type UpdateAction = "update" | "rollback";

export type UpdateJobStatus =
  | "queued"
  | "running"
  | "success"
  | "failed"
  | "rolled_back";

export type UpdateStep = "backup" | "deploy" | "restore";

export interface UpdateCommit {
  sha: string;
  subject: string;
  author: string;
  date: string;
}

export interface UpdateJob {
  id: string;
  action: UpdateAction;
  status: UpdateJobStatus;
  step?: UpdateStep;
  error?: string;
  requestedBy?: string;
  requestedAt?: string;
  startedAt?: string;
  finishedAt?: string;
  from?: string;
  to?: string;
  backup?: string;
  backupAt?: string;
}

export interface UpdateState {
  current: string | null;
  latest: string | null;
  available: boolean;
  count: number;
  commits: UpdateCommit[];
  checkedAt: string | null;
  job: UpdateJob | null;
  /** an update/rollback was requested and the runner has not picked it up yet */
  pending: UpdateAction | null;
  /** set while the last successful update can still be undone */
  rollback: { sha: string; toSha: string; backupAt: string | null } | null;
  /** tail of the last job's output */
  log: string;
}

export type UpdateErrorCode = "busy" | "noUpdate" | "noRollback" | "invalid";

export function isBusy(s: UpdateState | null): boolean {
  if (!s) return false;
  return (
    s.pending !== null ||
    s.job?.status === "queued" ||
    s.job?.status === "running"
  );
}
