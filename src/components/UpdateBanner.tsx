"use client";
// "New version available" banner at the top of every page. Admins only, and
// only where the updater is enabled (UPDATER_DIR, prod). Polls /api/updates;
// the update itself runs in deploy/update.sh, outside the app.

import { useEffect, useRef, useState } from "react";
import {
  Alert,
  AlertTitle,
  Box,
  Button,
  Collapse,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  LinearProgress,
  List,
  ListItem,
  ListItemText,
  Typography,
} from "@mui/material";
import { useT } from "@/lib/i18n/context";
import { fmt } from "@/lib/i18n";
import { formatDateTime } from "@/lib/money";
import {
  isBusy,
  type UpdateAction,
  type UpdateErrorCode,
  type UpdateState,
} from "@/lib/updater-types";

const POLL_IDLE_MS = 60_000;
const POLL_BUSY_MS = 3_000;
const DISMISS_KEY = "upd:dismissed";

async function fetchState(): Promise<UpdateState | null> {
  try {
    const res = await fetch("/api/updates", { cache: "no-store" });
    return res.ok ? ((await res.json()) as UpdateState) : null;
  } catch {
    // The app restarts during an update; keep the last state and retry.
    return null;
  }
}

export default function UpdateBanner() {
  const T = useT();
  const U = T.updates;
  const [state, setState] = useState<UpdateState | null>(null);
  const [confirm, setConfirm] = useState<UpdateAction | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showLog, setShowLog] = useState(false);
  // Read once on mount. Safe without a hydration mismatch: nothing renders
  // until the first fetch returns, which only happens client-side.
  const [dismissed, setDismissed] = useState<string | null>(() =>
    typeof window === "undefined"
      ? null
      : window.localStorage.getItem(DISMISS_KEY),
  );
  // Set while this tab watches a job, so the job's end reloads the page onto
  // the new (or restored) build.
  const watched = useRef<string | null>(null);

  const busy = isBusy(state);

  useEffect(() => {
    let alive = true;
    const tick = () =>
      fetchState().then((s) => {
        if (alive && s) setState(s);
      });
    tick();
    const id = window.setInterval(tick, busy ? POLL_BUSY_MS : POLL_IDLE_MS);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [busy]);

  useEffect(() => {
    const job = state?.job;
    if (!job) return;
    if (job.status === "queued" || job.status === "running") {
      watched.current = job.id;
    } else if (watched.current === job.id) {
      watched.current = null;
      window.location.reload();
    }
  }, [state?.job]);

  async function send(action: UpdateAction) {
    setSending(true);
    setError(null);
    try {
      const res = await fetch("/api/updates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as {
          error?: UpdateErrorCode;
        };
        setError(
          (body.error && U.errors[body.error as keyof typeof U.errors]) ||
            U.errors.generic,
        );
        return;
      }
      setState((await res.json()) as UpdateState);
      setConfirm(null);
    } catch {
      setError(U.errors.generic);
    } finally {
      setSending(false);
    }
  }

  function dismiss(key: string) {
    window.localStorage.setItem(DISMISS_KEY, key);
    setDismissed(key);
  }

  if (!state) return null;

  const job = state.job;
  const backupDate = formatDateTime(state.rollback?.backupAt ?? null);
  const logToggle = state.log ? (
    <Button color="inherit" size="small" onClick={() => setShowLog((v) => !v)}>
      {showLog ? U.hideLog : U.showLog}
    </Button>
  ) : null;
  // MUI's Alert drops its own close icon once `action` is set.
  const hideButton = job ? (
    <Button color="inherit" size="small" onClick={() => dismiss(`job:${job.id}`)}>
      {U.hide}
    </Button>
  ) : null;
  // Releases are sorted oldest first, so the last core one is the target.
  const coreRelease = state.releases.findLast((r) => r.scope === "core");
  const pluginReleases = state.releases.filter((r) => r.scope !== "core");
  const log = (
    <Collapse in={showLog} unmountOnExit>
      <Box
        component="pre"
        sx={{
          mt: 1,
          mb: 0,
          p: 1,
          maxHeight: 280,
          overflow: "auto",
          fontSize: 12,
          bgcolor: "rgba(0,0,0,0.04)",
          borderRadius: 1,
          whiteSpace: "pre-wrap",
          wordBreak: "break-word",
        }}
      >
        {state.log}
      </Box>
    </Collapse>
  );

  let banner: React.ReactNode = null;

  if (busy) {
    const action = state.pending ?? job?.action ?? "update";
    const step =
      state.pending || job?.status === "queued"
        ? U.queued
        : job?.step === "backup"
          ? U.stepBackup
          : job?.step === "restore"
            ? U.stepRestore
            : U.stepDeploy;
    banner = (
      <Alert severity="info" action={logToggle}>
        <AlertTitle>{action === "rollback" ? U.rollingBack : U.running}</AlertTitle>
        {step}
        <LinearProgress sx={{ mt: 1 }} />
        {log}
      </Alert>
    );
  } else if (job?.finishedAt && dismissed !== `job:${job.id}`) {
    if (job.status === "success") {
      const canRollback = job.action === "update" && state.rollback !== null;
      banner = (
        <Alert
          severity="success"
          action={
            <>
              {canRollback && (
                <Button
                  color="inherit"
                  size="small"
                  onClick={() => setConfirm("rollback")}
                >
                  {U.rollback}
                </Button>
              )}
              {logToggle}
              {hideButton}
            </>
          }
        >
          <AlertTitle>
            {job.action === "rollback" ? U.rollbackDone : U.success}
          </AlertTitle>
          {canRollback && fmt(U.rollbackAvailable, { date: backupDate })}
          {log}
        </Alert>
      );
    } else {
      banner = (
        <Alert
          severity={job.status === "rolled_back" ? "warning" : "error"}
          action={
            <>
              {logToggle}
              {hideButton}
            </>
          }
        >
          <AlertTitle>
            {job.status === "rolled_back" ? U.rolledBack : U.failed}
          </AlertTitle>
          {job.error}
          {log}
        </Alert>
      );
    }
  }

  // Shown next to a finished-job banner, which must not hide a waiting update.
  let available: React.ReactNode = null;
  if (!busy && state.available && dismissed !== `avail:${state.latest}`) {
    available = (
      <Alert
        severity="info"
        onClose={() => dismiss(`avail:${state.latest}`)}
        action={
          <Button
            color="inherit"
            size="small"
            variant="outlined"
            onClick={() => setConfirm("update")}
          >
            {U.update}
          </Button>
        }
      >
        {state.releases.length === 0 && fmt(U.available, { count: state.count })}
        {coreRelease && fmt(U.availableCore, { version: coreRelease.version })}{" "}
        {pluginReleases.length > 0 &&
          fmt(U.availableReleases, {
            list: pluginReleases.map((r) => `${r.name} ${r.version}`).join(", "),
          })}
      </Alert>
    );
  }

  return (
    <>
      {available && <Box sx={{ mb: { xs: 1, sm: 2 } }}>{available}</Box>}
      {banner && <Box sx={{ mb: { xs: 1, sm: 2 } }}>{banner}</Box>}

      <Dialog
        open={confirm !== null}
        onClose={() => !sending && setConfirm(null)}
        maxWidth="sm"
        fullWidth
      >
        <DialogTitle>
          {confirm === "rollback" ? U.rollbackTitle : U.confirmTitle}
        </DialogTitle>
        <DialogContent dividers>
          <DialogContentText>
            {confirm === "rollback"
              ? fmt(U.rollbackBody, { date: backupDate })
              : U.confirmBody}
          </DialogContentText>
          {confirm === "update" && state.releases.length > 0 && (
            <>
              <Typography variant="subtitle2" sx={{ mt: 2 }}>
                {U.changes}
              </Typography>
              <Box sx={{ maxHeight: 320, overflow: "auto" }}>
                {state.releases.map((r) => (
                  <Box key={r.tag} sx={{ mt: 1.5 }}>
                    <Typography variant="body2" sx={{ fontWeight: 600 }}>
                      {r.name} {r.version}
                      {r.date && (
                        <Typography
                          component="span"
                          variant="caption"
                          sx={{ color: "text.secondary", ml: 1 }}
                        >
                          {formatDateTime(r.date)}
                        </Typography>
                      )}
                    </Typography>
                    <Typography
                      variant="body2"
                      sx={{ whiteSpace: "pre-wrap", color: "text.secondary" }}
                    >
                      {r.notes || U.noNotes}
                    </Typography>
                  </Box>
                ))}
              </Box>
            </>
          )}
          {confirm === "update" && state.releases.length === 0 && state.commits.length > 0 && (
            <>
              <Typography variant="subtitle2" sx={{ mt: 2 }}>
                {U.changes}
              </Typography>
              <List dense disablePadding sx={{ maxHeight: 260, overflow: "auto" }}>
                {state.commits.map((c) => (
                  <ListItem key={c.sha} disableGutters>
                    <ListItemText
                      primary={c.subject}
                      secondary={`${c.sha.slice(0, 7)} · ${c.author} · ${formatDateTime(c.date)}`}
                    />
                  </ListItem>
                ))}
              </List>
            </>
          )}
          {error && (
            <Alert severity="error" sx={{ mt: 2 }}>
              {error}
            </Alert>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirm(null)} disabled={sending}>
            {T.common.cancel}
          </Button>
          <Button
            variant="contained"
            color={confirm === "rollback" ? "warning" : "primary"}
            disabled={sending}
            onClick={() => confirm && send(confirm)}
          >
            {confirm === "rollback" ? U.rollback : U.update}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
