"use client";
import { useMemo, useState } from "react";
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import DeleteIcon from "@mui/icons-material/Delete";
import EditIcon from "@mui/icons-material/Edit";
import type { ColumnDef } from "@tanstack/react-table";
import NumberField from "@/components/NumberField";
import DataTable from "@/components/ui/DataTable";
import UserAvatar from "@/components/ui/UserAvatar";
import { useT, useMoney } from "@/lib/i18n/context";
import { itemsTotal } from "@/lib/money";
import type { Profile, TicketItem } from "@/lib/types";

type Item = Pick<TicketItem, "kind" | "name" | "price" | "qty"> & {
  technician_id?: string | null;
};
type ItemPatch = Partial<Item>;

function EditItemDialog({
  item,
  profiles,
  onSave,
  onClose,
}: {
  item: Item;
  profiles?: Profile[];
  onSave: (patch: ItemPatch) => boolean | Promise<boolean>;
  onClose: () => void;
}) {
  const T = useT();

  const [technician, setTechnician] = useState<Profile | null>(
    profiles?.find((p) => p.id === item.technician_id) ?? null,
  );
  const [name, setName] = useState(item.name);
  const [price, setPrice] = useState<number | null>(item.price);
  const [qty, setQty] = useState<number | null>(item.qty);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  const valid = (!profiles || technician) && name.trim() && price != null && qty != null;

  async function save() {
    if (!valid) return;
    setSaving(true);
    setFailed(false);
    const ok = await onSave({
      ...(technician && { technician_id: technician.id }),
      name: name.trim(),
      price,
      qty,
    });
    setSaving(false);
    if (ok) onClose();
    else setFailed(true);
  }

  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{T.ticket.items.editTitle}</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2} sx={{ pt: 1 }}>
          {failed && <Alert severity="error">{T.common.saveError}</Alert>}
          {profiles && (
            <Autocomplete
              options={profiles}
              getOptionLabel={(o) => o.full_name}
              value={technician}
              onChange={(_, o) => setTechnician(o)}
              renderInput={(p) => (
                <TextField {...p} label={T.ticket.items.technician} required error={!technician} />
              )}
            />
          )}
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

// Labor/service/product lines with totals, on a ticket or in a bundle.
export default function ItemsTable<T extends Item>({
  items,
  profiles,
  locked = false,
  storageKey,
  onSave,
  onDelete,
}: {
  items: T[];
  /** when set, each line has a technician. */
  profiles?: Profile[];
  locked?: boolean;
  storageKey: string;
  /** resolves to whether the change was saved. */
  onSave: (item: T, patch: ItemPatch) => boolean | Promise<boolean>;
  onDelete: (item: T) => void;
}) {
  const T = useT();
  const money = useMoney();
  const [editing, setEditing] = useState<T | null>(null);
  const total = itemsTotal(items);

  // Sizes add up to less than the ticket dialog's left pane (~770px), so the
  // edit/delete buttons are visible without scrolling.
  const cols = useMemo<ColumnDef<T, any>[]>(() => {
    const profileById = new Map(profiles?.map((p) => [p.id, p]));
    const technicianCol: ColumnDef<T, any> = {
      id: "technician",
      header: T.ticket.items.technician,
      size: 115,
      cell: (c) => {
        const t = profileById.get(c.row.original.technician_id ?? "");
        return t ? <UserAvatar name={t.full_name} avatarPath={t.avatar_path} /> : "—";
      },
    };
    return [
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
        cell: (c) => money(itemsTotal([c.row.original])),
      },
      ...(profiles ? [technicianCol] : []),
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
              onClick={() => onDelete(c.row.original)}
            >
              <DeleteIcon fontSize="small" />
            </IconButton>
          </Stack>
        ),
      },
    ];
    // onDelete is a new function every render; depending on it would remount every cell.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profiles, locked, T, money]);

  return (
    <>
      <DataTable data={items} columns={cols} dense maxHeight={360} emptyText={T.ticket.items.empty} storageKey={storageKey} />
      <Stack
        spacing={0.5}
        sx={{
          alignItems: "flex-end",
          mt: 1.5
        }}>
        <Typography variant="body2">
          {T.ticket.items.subtotal}: <b>{money(total)}</b>
        </Typography>
        <Typography variant="subtitle1">
          {T.ticket.items.total}: <b>{money(total)}</b>
        </Typography>
      </Stack>
      {editing && (
        <EditItemDialog
          item={editing}
          profiles={profiles}
          onSave={(patch) => onSave(editing, patch)}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}
