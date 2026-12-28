"use client";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Grid,
  IconButton,
  Stack,
  TextField,
  Typography,
  createFilterOptions,
} from "@mui/material";
import NumberField from "@/components/NumberField";
import DeleteIcon from "@mui/icons-material/Delete";
import EditIcon from "@mui/icons-material/Edit";
import AddIcon from "@mui/icons-material/Add";
import type { ColumnDef } from "@tanstack/react-table";
import DataTable from "@/components/ui/DataTable";
import { ItemDialog } from "@/components/settings/CatalogManager";
import UserAvatar from "@/components/ui/UserAvatar";
import { createClient } from "@/lib/supabase/client";
import { useT, useMoney } from "@/lib/i18n/context";
import type { Profile, ServiceCatalogItem, ServiceCategory, TicketItem } from "@/lib/types";

// Synthetic option that opens the new-service dialog prefilled with the typed name.
interface CreateOption {
  __create: true;
  name: string;
}
type Opt = ServiceCatalogItem | CreateOption;
const isCreate = (o: Opt): o is CreateOption => "__create" in o;
const filterCatalog = createFilterOptions<Opt>();

function EditItemDialog({
  item,
  profiles,
  onClose,
}: {
  item: TicketItem;
  profiles: Profile[];
  onClose: () => void;
}) {
  const router = useRouter();
  const supabase = createClient();
  const T = useT();

  const [technician, setTechnician] = useState<Profile | null>(
    profiles.find((p) => p.id === item.technician_id) ?? null,
  );
  const [name, setName] = useState(item.name);
  const [price, setPrice] = useState<number | null>(item.price);
  const [qty, setQty] = useState<number | null>(item.qty);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  const valid = technician && name.trim() && price != null && qty != null;

  async function save() {
    if (!valid) return;
    setSaving(true);
    setFailed(false);
    const { error } = await supabase
      .from("ticket_items")
      .update({ technician_id: technician.id, name: name.trim(), price, qty })
      .eq("id", item.id);
    setSaving(false);
    if (error) {
      setFailed(true);
      return;
    }
    onClose();
    router.refresh();
  }

  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{T.ticket.items.editTitle}</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2} sx={{ pt: 1 }}>
          {failed && <Alert severity="error">{T.common.saveError}</Alert>}
          <Autocomplete
            options={profiles}
            getOptionLabel={(o) => o.full_name}
            value={technician}
            onChange={(_, o) => setTechnician(o)}
            renderInput={(p) => (
              <TextField {...p} label={T.ticket.items.technician} required error={!technician} />
            )}
          />
          <TextField
            label={T.ticket.items.name}
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            fullWidth
          />
          <NumberField
            label={T.ticket.items.price}
            required
            value={price}
            onValueChange={(v) => setPrice(v)}
            fullWidth
          />
          <NumberField
            label={T.ticket.items.qty}
            required
            value={qty}
            onValueChange={(v) => setQty(v)}
            min={1}
            fullWidth
          />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{T.common.cancel}</Button>
        <Button variant="contained" onClick={save} disabled={saving || !valid}>
          {T.common.save}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

export default function ItemsTab({
  ticketId,
  items,
  profiles,
  catalog,
  categories,
  conclusion,
  registerSave,
  locked = false,
}: {
  ticketId: number;
  items: TicketItem[];
  profiles: Profile[];
  catalog: ServiceCatalogItem[];
  categories: ServiceCategory[];
  conclusion: string | null;
  registerSave?: (fn: (() => Promise<void>) | null) => void;
  locked?: boolean;
}) {
  const router = useRouter();
  const supabase = createClient();
  const T = useT();
  const money = useMoney();

  const [technician, setTechnician] = useState<Profile | null>(null);
  const [technicianError, setTechnicianError] = useState(false);
  const [picked, setPicked] = useState<ServiceCatalogItem | null>(null);
  const [name, setName] = useState("");
  const [newServiceName, setNewServiceName] = useState<string | null>(null);
  const [price, setPrice] = useState<number | null>(null);
  const [qty, setQty] = useState<number | null>(1);
  const [concl, setConcl] = useState(conclusion ?? "");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<TicketItem | null>(null);

  const subtotal = useMemo(
    () => items.reduce((s, i) => s + Number(i.price) * Number(i.qty), 0),
    [items],
  );

  const profileById = useMemo(
    () => new Map(profiles.map((p) => [p.id, p])),
    [profiles],
  );

  function pick(o: ServiceCatalogItem) {
    setPicked(o);
    setName(o.name);
    setPrice(o.price);
  }

  async function addItem() {
    if (!name) return;
    if (!technician) {
      setTechnicianError(true);
      return;
    }
    // The text can be edited after picking; then it is no longer that catalog item.
    const item = picked?.name === name ? picked : null;
    setBusy(true);
    await supabase.from("ticket_items").insert({
      ticket_id: ticketId,
      technician_id: technician?.id ?? null,
      kind: item?.kind ?? "labor",
      name,
      price: price ?? item?.price ?? 0,
      qty: qty ?? 1,
    });
    setBusy(false);
    setPicked(null);
    setName("");
    setPrice(null);
    setQty(1);
    router.refresh();
  }

  async function removeItem(i: TicketItem) {
    if (!window.confirm(T.ticket.items.deleteConfirm.replace("{name}", i.name))) return;
    await supabase.from("ticket_items").delete().eq("id", i.id);
    router.refresh();
  }

  async function saveNotes() {
    await supabase
      .from("tickets")
      .update({ conclusion: concl || null })
      .eq("id", ticketId);
    router.refresh();
  }

  // Register notes/conclusion save with the parent's shared SAVE button.
  useEffect(() => {
    registerSave?.(saveNotes);
    return () => registerSave?.(null);
  });

  // Sizes add up to less than the ticket dialog's left pane (~770px), so the
  // edit/delete buttons are visible without scrolling.
  const cols = useMemo<ColumnDef<TicketItem, any>[]>(
    () => [
      {
        accessorKey: "name",
        header: T.ticket.items.name,
        cell: (c) => (
          <Box>
            <Typography variant="body2">{c.row.original.name}</Typography>
            <Typography variant="caption" sx={{
              color: "text.secondary"
            }}>
              {T.itemKinds[c.row.original.kind]}
            </Typography>
          </Box>
        ),
      },
      {
        accessorKey: "price",
        header: T.ticket.items.price,
        size: 110,
        cell: (c) => money(c.row.original.price),
      },
      { accessorKey: "qty", header: T.ticket.items.qty, size: 90 },
      {
        id: "amount",
        header: T.ticket.items.amount,
        size: 120,
        cell: (c) => money(Number(c.row.original.price) * Number(c.row.original.qty)),
      },
      {
        id: "technician",
        header: T.ticket.items.technician,
        size: 115,
        cell: (c) => {
          const t = c.row.original.technician_id
            ? profileById.get(c.row.original.technician_id)
            : null;
          return t ? (
            <UserAvatar name={t.full_name} avatarPath={t.avatar_path} />
          ) : (
            "—"
          );
        },
      },
      {
        id: "actions",
        header: "",
        size: 100,
        enableResizing: false,
        cell: (c) => (
          <Stack direction="row" spacing={0.5}>
            <IconButton
              size="small"
              title={T.common.edit}
              disabled={locked}
              onClick={() => setEditing(c.row.original)}
            >
              <EditIcon fontSize="small" />
            </IconButton>
            <IconButton
              size="small"
              title={T.common.delete}
              disabled={locked}
              onClick={() => removeItem(c.row.original)}
            >
              <DeleteIcon fontSize="small" />
            </IconButton>
          </Stack>
        ),
      },
    ],
    [profileById, locked, T, money],
  );

  return (
    <Box>
      <Grid
        container
        spacing={2}
        sx={{
          alignItems: "center",
          mb: 2
        }}>
        <Grid size={{ xs: 12, sm: 3 }}>
          <Autocomplete
            options={profiles}
            getOptionLabel={(o) => o.full_name}
            value={technician}
            disabled={locked}
            onChange={(_, o) => {
              setTechnician(o);
              if (o) setTechnicianError(false);
            }}
            renderInput={(p) => (
              <TextField
                {...p}
                label={T.ticket.items.technician}
                size="small"
                required
                error={technicianError}
              />
            )}
          />
        </Grid>
        <Grid size={{ xs: 12, sm: 3 }}>
          <Autocomplete<Opt, false, false, true>
            freeSolo
            options={catalog}
            disabled={locked}
            filterOptions={(opts, state) => {
              const matches = filterCatalog(opts, state);
              const typed = state.inputValue.trim();
              const exists = catalog.some(
                (c) => c.name.trim().toLowerCase() === typed.toLowerCase(),
              );
              return typed && !exists
                ? [...matches, { __create: true, name: typed }]
                : matches;
            }}
            getOptionLabel={(o) => (typeof o === "string" ? o : o.name)}
            renderOption={(props, o) => {
              const { key: _key, ...rest } = props as typeof props & { key?: string };
              return (
                <li {...rest} key={isCreate(o) ? "__create" : o.id}>
                  {isCreate(o) ? (
                    <Typography
                      sx={{
                        display: "flex",
                        alignItems: "center",
                        fontWeight: 600,
                        textTransform: "uppercase",
                      }}
                    >
                      <AddIcon fontSize="small" sx={{ mr: 0.5 }} /> {T.settings.services.newService}
                    </Typography>
                  ) : (
                    o.name
                  )}
                </li>
              );
            }}
            value={picked}
            onInputChange={(_, v) => setName(v)}
            onChange={(_, o) => {
              if (!o || typeof o === "string") setPicked(null);
              else if (isCreate(o)) setNewServiceName(o.name);
              else pick(o);
            }}
            renderInput={(p) => (
              <TextField
                {...p}
                label={T.ticket.items.pickItem}
                size="small"
                placeholder={T.ticket.items.pickItemPlaceholder}
              />
            )}
          />
        </Grid>
        <Grid size={{ xs: 6, sm: 2 }}>
          <NumberField
            label={T.ticket.items.price}
            size="small"
            value={price}
            onValueChange={(v) => setPrice(v)}
            disabled={locked}
            fullWidth
          />
        </Grid>
        <Grid size={{ xs: 6, sm: 2 }}>
          <NumberField
            label={T.ticket.items.qty}
            size="small"
            value={qty}
            onValueChange={(v) => setQty(v)}
            min={1}
            disabled={locked}
            fullWidth
          />
        </Grid>
        <Grid size={{ xs: 12, sm: 2 }}>
          <Button
            variant="contained"
            startIcon={<AddIcon />}
            onClick={addItem}
            disabled={busy || locked}
            fullWidth
          >
            {T.common.add}
          </Button>
        </Grid>
      </Grid>
      <DataTable data={items} columns={cols} dense maxHeight={360} emptyText={T.ticket.items.empty} storageKey="ticket-items" />
      <Stack
        spacing={0.5}
        sx={{
          alignItems: "flex-end",
          mt: 1.5
        }}>
        <Typography variant="body2">
          {T.ticket.items.subtotal}: <b>{money(subtotal)}</b>
        </Typography>
        <Typography variant="subtitle1">
          {T.ticket.items.total}: <b>{money(subtotal)}</b>
        </Typography>
      </Stack>
      <Stack spacing={2} sx={{
        mt: 2
      }}>
        <TextField
          label={T.ticket.items.conclusion}
          value={concl}
          onChange={(e) => setConcl(e.target.value)}
          fullWidth
          multiline
          minRows={3}
        />
      </Stack>

      {newServiceName !== null && (
        <ItemDialog
          kind="service"
          categories={categories}
          items={catalog}
          initial={null}
          presetCategory={null}
          defaultName={newServiceName}
          onClose={() => setNewServiceName(null)}
          onCreated={pick}
        />
      )}

      {editing && (
        <EditItemDialog item={editing} profiles={profiles} onClose={() => setEditing(null)} />
      )}
    </Box>
  );
}
