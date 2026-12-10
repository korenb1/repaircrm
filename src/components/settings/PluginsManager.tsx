"use client";
import { useActionState, useMemo, useState } from "react";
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
  DialogTitle,
  Divider,
  FormControlLabel,
  IconButton,
  MenuItem,
  Select,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import DeleteIcon from "@mui/icons-material/Delete";
import EditIcon from "@mui/icons-material/Edit";
import SaveIcon from "@mui/icons-material/Save";
import type { ColumnDef } from "@tanstack/react-table";
import DataTable from "@/components/ui/DataTable";
import { createClient } from "@/lib/supabase/client";
import { useT, useMoney } from "@/lib/i18n/context";
import { fmt as interpolate } from "@/lib/i18n";
import { saveTurboSmsConfig } from "@/app/(app)/settings/plugin-actions";
import type {
  SmsTemplate,
  StatusSmsTemplate,
  TicketStatusRow,
  TurboSmsPlugin,
} from "@/lib/types";

// Most useful ticket tokens, one click away in the template editor. Full list
// lives in src/lib/document-variables.ts; unknown tokens render as empty text.
const SMS_TOKENS = [
  "order.number",
  "order.status",
  "order.due_date",
  "client.first_name",
  "client.last_name",
  "client.phone",
  "device.brand",
  "device.model",
  "device.sn_imei",
  "finance.due",
  "staff.technician",
  "company.name",
  "date.today",
];

function TemplateDialog({
  initial,
  onClose,
}: {
  initial: SmsTemplate | null;
  onClose: () => void;
}) {
  const router = useRouter();
  const supabase = createClient();
  const T = useT();
  const P = T.settings.plugins;
  const [name, setName] = useState(initial?.name ?? "");
  const [message, setMessage] = useState(initial?.message ?? "");
  const [saving, setSaving] = useState(false);

  async function submit() {
    if (!name.trim() || !message.trim()) return;
    setSaving(true);
    const row = { name: name.trim(), message: message.trim() };
    const { error } = initial
      ? await supabase.from("sms_templates").update(row).eq("id", initial.id)
      : await supabase.from("sms_templates").insert(row);
    setSaving(false);
    if (error) {
      window.alert(error.message);
      return;
    }
    onClose();
    router.refresh();
  }

  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{initial ? P.editTemplate : P.newTemplate}</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <TextField
            label={P.templateName}
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            fullWidth
          />
          <TextField
            label={P.message}
            required
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            multiline
            minRows={4}
            fullWidth
            helperText={P.messageHint}
          />
          <Box>
            <Typography variant="caption" sx={{ color: "text.secondary" }}>
              {P.variables}
            </Typography>
            <Stack
              direction="row"
              spacing={0.5}
              useFlexGap
              sx={{ flexWrap: "wrap", mt: 0.5 }}
            >
              {SMS_TOKENS.map((token) => (
                <Chip
                  key={token}
                  label={`{{${token}}}`}
                  size="small"
                  onClick={() =>
                    setMessage((m) =>
                      (m && !m.endsWith(" ") ? `${m} ` : m) + `{{${token}}}`,
                    )
                  }
                  sx={{ fontFamily: "monospace", cursor: "pointer" }}
                />
              ))}
            </Stack>
          </Box>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{T.common.cancel}</Button>
        <Button
          variant="contained"
          onClick={submit}
          disabled={saving || !name.trim() || !message.trim()}
        >
          {T.common.save}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function StatusMapping({
  statuses,
  templates,
  mappings,
}: {
  statuses: TicketStatusRow[];
  templates: SmsTemplate[];
  mappings: StatusSmsTemplate[];
}) {
  const router = useRouter();
  const supabase = createClient();
  const T = useT();
  const P = T.settings.plugins;

  const byStatus = useMemo(
    () => new Map(mappings.map((m) => [m.status_key, m.template_id])),
    [mappings],
  );

  async function assign(statusKey: string, templateId: number | null) {
    if (templateId == null) {
      await supabase.from("status_sms_templates").delete().eq("status_key", statusKey);
    } else {
      const { error } = await supabase
        .from("status_sms_templates")
        .upsert({ status_key: statusKey, template_id: templateId }, { onConflict: "status_key" });
      if (error) {
        window.alert(error.message);
        return;
      }
    }
    router.refresh();
  }

  return (
    <Box>
      <Typography variant="subtitle2" sx={{ fontWeight: 700, mt: 3 }}>
        {P.statusMessages}
      </Typography>
      <Typography variant="caption" sx={{ color: "text.secondary" }}>
        {P.statusHint}
      </Typography>
      <Stack spacing={1} sx={{ mt: 1.5, maxWidth: 520 }}>
        {statuses.map((s) => (
          <Stack key={s.key} direction="row" spacing={1.5} sx={{ alignItems: "center" }}>
            <Chip
              label={s.label}
              size="small"
              sx={{ bgcolor: s.bg, color: s.color, fontWeight: 600, minWidth: 130 }}
            />
            <Select
              size="small"
              fullWidth
              displayEmpty
              value={byStatus.get(s.key) ?? ""}
              onChange={(e) => {
                const value = String(e.target.value);
                assign(s.key, value === "" ? null : Number(value));
              }}
            >
              <MenuItem value="">
                <em>{P.noTemplate}</em>
              </MenuItem>
              {templates.map((t) => (
                <MenuItem key={t.id} value={t.id}>
                  {t.name}
                </MenuItem>
              ))}
            </Select>
          </Stack>
        ))}
      </Stack>
    </Box>
  );
}

export default function PluginsManager({
  plugin,
  templates,
  mappings,
  statuses,
}: {
  plugin: TurboSmsPlugin | null;
  templates: SmsTemplate[];
  mappings: StatusSmsTemplate[];
  statuses: TicketStatusRow[];
}) {
  const router = useRouter();
  const supabase = createClient();
  const T = useT();
  const P = T.settings.plugins;
  const money = useMoney();

  const [state, formAction, pending] = useActionState(saveTurboSmsConfig, {
    ok: false,
    error: null,
  });
  const [editing, setEditing] = useState<SmsTemplate | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [balance, setBalance] = useState<number | null>(null);
  const [balanceError, setBalanceError] = useState(false);

  const errorText =
    state.error === "required"
      ? P.required
      : state.error === "forbidden"
        ? T.settings.users.errors.forbidden
        : state.error;

  async function checkBalance() {
    setBalanceError(false);
    const res = await fetch("/api/plugins/turbosms", { cache: "no-store" });
    const data = await res.json().catch(() => null);
    if (res.ok && data && typeof data.balance === "number") {
      setBalance(data.balance);
    } else {
      setBalance(null);
      setBalanceError(true);
    }
  }

  async function removeTemplate(row: SmsTemplate) {
    if (!window.confirm(interpolate(P.deleteConfirm, { name: row.name }))) return;
    const { error } = await supabase.from("sms_templates").delete().eq("id", row.id);
    if (error) {
      window.alert(error.message);
      return;
    }
    router.refresh();
  }

  const cols = useMemo<ColumnDef<SmsTemplate, any>[]>(
    () => [
      {
        accessorKey: "name",
        header: P.templateName,
        cell: (c) => (
          <Typography variant="body2" sx={{ fontWeight: 600 }}>
            {c.row.original.name}
          </Typography>
        ),
      },
      {
        accessorKey: "message",
        header: P.message,
        cell: (c) => (
          <Typography
            variant="body2"
            sx={{
              whiteSpace: "pre-wrap",
              display: "-webkit-box",
              WebkitLineClamp: 2,
              WebkitBoxOrient: "vertical",
              overflow: "hidden",
            }}
          >
            {c.row.original.message}
          </Typography>
        ),
      },
      {
        id: "actions",
        header: "",
        enableSorting: false,
        cell: (c) => (
          <Stack direction="row" spacing={0.5}>
            <IconButton
              size="small"
              onClick={() => {
                setEditing(c.row.original);
                setDialogOpen(true);
              }}
            >
              <EditIcon fontSize="small" />
            </IconButton>
            <IconButton size="small" onClick={() => removeTemplate(c.row.original)}>
              <DeleteIcon fontSize="small" />
            </IconButton>
          </Stack>
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [P, templates],
  );

  return (
    <Box>
      <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
        {P.turbosms}
      </Typography>
      <Typography variant="caption" sx={{ color: "text.secondary" }}>
        {P.turbosmsHint}
      </Typography>

      <Box component="form" action={formAction} sx={{ mt: 2, maxWidth: 520 }}>
        <Stack spacing={2}>
          <FormControlLabel
            control={
              <Checkbox
                name="enabled"
                value="on"
                defaultChecked={plugin?.enabled ?? false}
              />
            }
            label={P.enabled}
          />
          <TextField
            name="sender"
            label={P.sender}
            required
            defaultValue={plugin?.config.sender ?? ""}
            helperText={P.senderHint}
            fullWidth
          />
          <TextField
            name="apiKey"
            label={P.apiKey}
            required
            type="password"
            defaultValue={plugin?.config.api_key ?? ""}
            helperText={P.apiKeyHint}
            fullWidth
            sx={{ "& input": { fontFamily: "monospace" } }}
          />
          <FormControlLabel
            control={
              <Checkbox
                name="showBalance"
                value="on"
                defaultChecked={Boolean(plugin?.config.show_balance)}
              />
            }
            label={P.showBalance}
          />

          {state.ok && <Alert severity="success">{P.saved}</Alert>}
          {errorText && <Alert severity="error">{errorText}</Alert>}

          <Stack direction="row" spacing={1.5}>
            <Button
              type="submit"
              variant="contained"
              startIcon={<SaveIcon />}
              disabled={pending}
            >
              {T.common.save}
            </Button>
            <Button variant="outlined" onClick={checkBalance} disabled={!plugin?.enabled}>
              {P.checkBalance}
            </Button>
            {balance != null && (
              <Typography variant="body2" sx={{ alignSelf: "center", fontWeight: 600 }}>
                {P.balance}: {money(balance)}
              </Typography>
            )}
            {balanceError && (
              <Typography variant="body2" sx={{ alignSelf: "center", color: "error.main" }}>
                {P.balanceError}
              </Typography>
            )}
          </Stack>
        </Stack>
      </Box>

      <Divider sx={{ my: 3 }} />

      <Stack direction="row" sx={{ alignItems: "center", mb: 1.5 }}>
        <Box>
          <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
            {P.templates}
          </Typography>
          <Typography variant="caption" sx={{ color: "text.secondary" }}>
            {P.templatesHint}
          </Typography>
        </Box>
        <Box sx={{ flexGrow: 1 }} />
        <Button
          variant="contained"
          startIcon={<AddIcon />}
          onClick={() => {
            setEditing(null);
            setDialogOpen(true);
          }}
        >
          {P.newTemplate}
        </Button>
      </Stack>

      <DataTable data={templates} columns={cols} storageKey="settings-sms-templates" />

      <StatusMapping statuses={statuses} templates={templates} mappings={mappings} />

      {dialogOpen && (
        <TemplateDialog
          key={editing?.id ?? "new"}
          initial={editing}
          onClose={() => setDialogOpen(false)}
        />
      )}
    </Box>
  );
}
