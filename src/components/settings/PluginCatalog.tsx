"use client";
// Settings → Plugins: one card per plugin in the repo's index. A card carries
// the enable switch, a gear that reveals the plugin's own settings panel, the
// install / remove controls and the pending-state chip. A click records the
// request; the environment's deploy path applies it (updater job on prod,
// autodeploy on staging). Clicking the update chip installs the newest release.

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  Divider,
  IconButton,
  Stack,
  Tooltip,
  Typography,
} from "@mui/material";
import DeleteIcon from "@mui/icons-material/Delete";
import SettingsIcon from "@mui/icons-material/Settings";
import { DEFAULT_LOCALE, fmt } from "@/lib/i18n";
import { useLocale, useT } from "@/lib/i18n/context";
import { clientPlugins } from "@/lib/plugins/registry.client";
import type { PluginPanelData } from "@/lib/plugins/hooks";
import type { CatalogRow, PluginApplyMode } from "@/lib/plugins/sdk";

type Action = "install" | "remove" | "cancel";

export default function PluginCatalog({ panels = [] }: { panels?: PluginPanelData[] }) {
  const T = useT();
  const C = T.settings;
  const locale = useLocale();
  const router = useRouter();
  const [rows, setRows] = useState<CatalogRow[] | null>(null);
  const [mode, setMode] = useState<PluginApplyMode>("manual");
  const [failed, setFailed] = useState(false);
  const [confirm, setConfirm] = useState<{ row: CatalogRow; action: Action } | null>(null);
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Plugin key whose settings panel is open; none by default. */
  const [openKey, setOpenKey] = useState<string | null>(null);
  /** Plugin key whose enable switch is being written. */
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/plugins/catalog", { cache: "no-store" });
      const data = res.ok ? await res.json() : null;
      if (!data || !Array.isArray(data.entries)) throw new Error();
      setRows(data.entries as CatalogRow[]);
      setMode(data.mode as PluginApplyMode);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  async function submit() {
    if (!confirm) return;
    setSending(true);
    setError(null);
    try {
      const res = await fetch("/api/plugins/manage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: confirm.row.key, action: confirm.action }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setError(data?.error === "no_release" ? C.pluginNoRelease : C.pluginError);
        return;
      }
      if (confirm.action !== "cancel") {
        setNotice(
          mode === "updater"
            ? data?.queued ? C.pluginApplyUpdater : C.pluginApplyBusy
            : mode === "autodeploy"
              ? C.pluginApplyAutodeploy
              : C.pluginApplyManual,
        );
      }
      if (confirm.action === "remove") setOpenKey(null);
      setConfirm(null);
      await load();
      router.refresh();
    } finally {
      setSending(false);
    }
  }

  // A runtime switch, not a deploy: only plugins.enabled changes.
  async function toggleEnabled(row: CatalogRow, enabled: boolean) {
    setBusyKey(row.key);
    setError(null);
    setRows((prev) =>
      prev?.map((r) => (r.key === row.key ? { ...r, enabled } : r)) ?? prev,
    );
    try {
      const res = await fetch("/api/plugins/manage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: row.key, action: enabled ? "enable" : "disable" }),
      });
      if (!res.ok) {
        setError(C.pluginError);
        setRows((prev) =>
          prev?.map((r) => (r.key === row.key ? { ...r, enabled: !enabled } : r)) ?? prev,
        );
        return;
      }
      // Panels render the stored config, so refresh the server data too.
      router.refresh();
    } finally {
      setBusyKey(null);
    }
  }

  function settingsFor(row: CatalogRow) {
    const plugin = clientPlugins.find((p) => p.key === row.key);
    const Settings = plugin?.settings;
    const panel = panels.find((p) => p.key === row.key);
    if (!Settings || !panel) return null;
    return {
      Settings,
      data: panel.data,
      messages: plugin?.messages?.[locale] ?? plugin?.messages?.[DEFAULT_LOCALE] ?? {},
    };
  }

  function status(row: CatalogRow) {
    if (row.pending === "install") {
      return <Chip size="small" color="info" label={C.pluginPendingInstall} />;
    }
    if (row.pending === "remove") {
      return <Chip size="small" color="warning" label={C.pluginPendingRemove} />;
    }
    if (row.updateAvailable) {
      return (
        <Chip
          size="small"
          color="warning"
          label={`${C.pluginCatalogUpdate}: ${row.latestVersion}`}
          onClick={() => setConfirm({ row, action: "install" })}
        />
      );
    }
    if (row.installed) {
      return <Chip size="small" color="success" label={C.pluginCatalogInstalled} />;
    }
    return <Chip size="small" label={C.pluginCatalogNotInstalled} />;
  }

  function controls(row: CatalogRow) {
    if (row.pending) {
      return (
        <Button size="small" onClick={() => setConfirm({ row, action: "cancel" })}>
          {C.pluginCancel}
        </Button>
      );
    }
    if (!row.installed) {
      return (
        <Button size="small" variant="contained" onClick={() => setConfirm({ row, action: "install" })}>
          {C.pluginInstall}
        </Button>
      );
    }
    const settings = settingsFor(row);
    const open = openKey === row.key;
    return (
      <Stack direction="row" spacing={0.5} sx={{ alignItems: "center" }}>
        <Tooltip title={row.enabled ? C.pluginDisable : C.pluginEnable}>
          <Checkbox
            size="small"
            checked={row.enabled}
            disabled={busyKey === row.key}
            onChange={(e) => toggleEnabled(row, e.target.checked)}
            slotProps={{ input: { "aria-label": C.pluginEnable } }}
          />
        </Tooltip>
        {settings && (
          <Tooltip title={C.pluginSettings}>
            <IconButton
              size="small"
              aria-expanded={open}
              onClick={() => setOpenKey(open ? null : row.key)}
            >
              <SettingsIcon fontSize="small" />
            </IconButton>
          </Tooltip>
        )}
        <Tooltip title={C.pluginRemove}>
          <IconButton
            size="small"
            color="error"
            onClick={() => setConfirm({ row, action: "remove" })}
          >
            <DeleteIcon fontSize="small" />
          </IconButton>
        </Tooltip>
      </Stack>
    );
  }

  const target = confirm?.row;
  const version = target?.latestVersion ?? target?.version ?? "";

  return (
    <Box sx={{ mt: 4 }}>
      <Divider sx={{ mb: 3 }} />
      <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
        {C.pluginCatalog}
      </Typography>
      <Typography variant="caption" sx={{ color: "text.secondary" }}>
        {C.pluginCatalogHint}
      </Typography>

      {notice && (
        <Alert severity="info" sx={{ mt: 1.5 }} onClose={() => setNotice(null)}>
          {notice}
        </Alert>
      )}

      {error && (
        <Alert severity="error" sx={{ mt: 1.5 }} onClose={() => setError(null)}>
          {error}
        </Alert>
      )}

      {(failed || (rows && rows.length === 0)) && (
        <Typography variant="body2" sx={{ mt: 1.5, color: "text.secondary" }}>
          {C.pluginCatalogEmpty}
        </Typography>
      )}

      <Stack spacing={1.5} sx={{ mt: 1.5 }}>
        {(rows ?? []).map((row) => {
          const settings = row.installed ? settingsFor(row) : null;
          const open = Boolean(settings) && openKey === row.key;
          return (
            <Box
              key={row.key}
              sx={{
                p: 1.5,
                border: "1px solid #e0e0e0",
                borderRadius: 1,
              }}
            >
              <Box sx={{ display: "flex", alignItems: "center", gap: 1.5 }}>
                <Box sx={{ flexGrow: 1, minWidth: 0 }}>
                  <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
                    <Typography variant="body2" sx={{ fontWeight: 600 }}>
                      {row.name}
                    </Typography>
                    <Typography variant="caption" sx={{ color: "text.secondary" }}>
                      {row.installedVersion ?? row.latestVersion ?? row.version}
                    </Typography>
                  </Stack>
                  {row.description && (
                    <Typography variant="caption" sx={{ color: "text.secondary" }}>
                      {row.description}
                    </Typography>
                  )}
                </Box>
                {status(row)}
                {controls(row)}
              </Box>

              {open && settings && (
                <Box sx={{ mt: 2 }}>
                  <Divider sx={{ mb: 2 }} />
                  <settings.Settings
                    key={row.key}
                    pluginKey={row.key}
                    data={settings.data}
                    messages={settings.messages}
                  />
                </Box>
              )}
            </Box>
          );
        })}
      </Stack>

      <Dialog open={confirm !== null} onClose={() => !sending && setConfirm(null)} maxWidth="sm" fullWidth>
        <DialogTitle>
          {confirm?.action === "install"
            ? fmt(C.pluginInstallTitle, { name: target?.name ?? "", version })
            : confirm?.action === "remove"
              ? fmt(C.pluginRemoveTitle, { name: target?.name ?? "" })
              : C.pluginCancel}
        </DialogTitle>
        <DialogContent dividers>
          <DialogContentText>
            {confirm?.action === "install"
              ? mode === "updater" ? C.pluginInstallBodyUpdater : C.pluginInstallBody
              : confirm?.action === "remove"
                ? C.pluginRemoveBody
                : C.pluginCancelBody}
          </DialogContentText>
          {confirm?.action === "install" && target?.notes && (
            <>
              <Typography variant="subtitle2" sx={{ mt: 2 }}>
                {C.pluginChangelog}
              </Typography>
              <Typography
                variant="body2"
                sx={{ whiteSpace: "pre-wrap", mt: 0.5, maxHeight: 260, overflow: "auto" }}
              >
                {target.notes}
              </Typography>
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
            color={confirm?.action === "remove" ? "error" : "primary"}
            disabled={sending}
            onClick={submit}
          >
            {confirm?.action === "install"
              ? C.pluginInstall
              : confirm?.action === "remove"
                ? C.pluginRemove
                : C.pluginCancel}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
