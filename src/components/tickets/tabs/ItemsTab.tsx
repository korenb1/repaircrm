"use client";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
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
  Paper,
  type PaperProps,
  Stack,
  TextField,
  Typography,
  createFilterOptions,
} from "@mui/material";
import NumberField from "@/components/NumberField";
import DeleteIcon from "@mui/icons-material/Delete";
import EditIcon from "@mui/icons-material/Edit";
import AddIcon from "@mui/icons-material/Add";
import KeyboardArrowDownIcon from "@mui/icons-material/KeyboardArrowDown";
import KeyboardArrowRightIcon from "@mui/icons-material/KeyboardArrowRight";
import type { ColumnDef } from "@tanstack/react-table";
import DataTable from "@/components/ui/DataTable";
import {
  ItemDialog,
  buildTree,
  type CatalogKind,
  type CatalogNode,
} from "@/components/settings/CatalogManager";
import UserAvatar from "@/components/ui/UserAvatar";
import { createClient } from "@/lib/supabase/client";
import { useT, useMoney } from "@/lib/i18n/context";
import type { Profile, ServiceCatalogItem, ServiceCategory, TicketItem } from "@/lib/types";

// A visible row of the picker's category tree.
type Opt = { node: CatalogNode; depth: number };

const searchCatalog = createFilterOptions<ServiceCatalogItem>({
  trim: true,
  // Newlines keep a query from matching across two fields.
  stringify: (i) => [i.name, i.sku, i.barcode].filter(Boolean).join("\n"),
});

// Dropdown paper with a footer fixed below the scrolling list.
function PickerPaper({ footer, children, ...props }: PaperProps & { footer?: ReactNode }) {
  return (
    <Paper {...props}>
      {children}
      {footer}
    </Paper>
  );
}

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
  const [query, setQuery] = useState("");
  const [pickerOpen, setPickerOpen] = useState(false);
  // Top-level categories start open, everything below them collapsed.
  const [expanded, setExpanded] = useState(
    () => new Set(categories.filter((c) => c.parent_id == null).map((c) => c.id)),
  );
  const [newKind, setNewKind] = useState<CatalogKind | null>(null);
  // The closing dialog hands focus back to the picker before this effect runs,
  // so that focus still sees `true` and does not reopen the list.
  const dialogOpen = useRef(false);
  useEffect(() => {
    dialogOpen.current = newKind !== null;
  }, [newKind]);
  const [addFailed, setAddFailed] = useState(false);
  const [concl, setConcl] = useState(conclusion ?? "");
  const [editing, setEditing] = useState<TicketItem | null>(null);

  const subtotal = useMemo(
    () => items.reduce((s, i) => s + Number(i.price) * Number(i.qty), 0),
    [items],
  );

  const profileById = useMemo(
    () => new Map(profiles.map((p) => [p.id, p])),
    [profiles],
  );

  const options = useMemo<Opt[]>(() => {
    if (query.trim()) {
      return searchCatalog(catalog, { inputValue: query, getOptionLabel: (i) => i.name }).map(
        (item) => ({ node: { rowType: "item", key: `i${item.id}`, item }, depth: 0 }),
      );
    }
    const walk = (nodes: CatalogNode[], depth: number): Opt[] =>
      nodes.flatMap((node) => [
        { node, depth },
        ...(node.rowType === "category" && expanded.has(node.category.id)
          ? walk(node.subRows, depth + 1)
          : []),
      ]);
    return walk(
      [...buildTree("service", categories, catalog), ...buildTree("product", categories, catalog)],
      0,
    );
  }, [query, catalog, categories, expanded]);

  function toggleCategory(id: number) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  async function addItem(item: ServiceCatalogItem) {
    setPickerOpen(false);
    if (!technician) {
      setTechnicianError(true);
      return;
    }
    setAddFailed(false);
    const { error } = await supabase.from("ticket_items").insert({
      ticket_id: ticketId,
      technician_id: technician.id,
      kind: item.kind,
      name: item.name,
      price: item.price,
      qty: 1,
    });
    if (error) {
      setAddFailed(true);
      return;
    }
    setQuery("");
    router.refresh();
  }

  function openNewItem(kind: CatalogKind) {
    setPickerOpen(false);
    // Checked up front: the created item goes straight onto the ticket.
    if (technician) setNewKind(kind);
    else setTechnicianError(true);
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
      {addFailed && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {T.common.saveError}
        </Alert>
      )}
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
        <Grid size={{ xs: 12, sm: 9 }}>
          <Autocomplete<Opt>
            options={options}
            filterOptions={(o) => o}
            getOptionLabel={({ node }) =>
              node.rowType === "category" ? node.category.name : node.item.name
            }
            getOptionKey={(o) => o.node.key}
            disabled={locked}
            open={pickerOpen}
            openOnFocus
            disableCloseOnSelect
            onOpen={() => {
              if (!dialogOpen.current) setPickerOpen(true);
            }}
            onClose={() => setPickerOpen(false)}
            value={null}
            inputValue={query}
            // Ignore the resets on select and blur, so the search text survives them.
            onInputChange={(_, v, reason) => {
              if (reason === "input" || reason === "clear") setQuery(v);
            }}
            onChange={(_, o) => {
              if (!o) return;
              if (o.node.rowType === "category") toggleCategory(o.node.category.id);
              else addItem(o.node.item);
            }}
            renderOption={({ key, ...props }, { node, depth }) => (
              <li key={key} {...props} style={{ paddingLeft: 12 + depth * 20 }}>
                {node.rowType === "item" ? (
                  <Box sx={{ pl: query.trim() ? 0 : 3.5 }}>{node.item.name}</Box>
                ) : (
                  <>
                    {expanded.has(node.category.id) ? (
                      <KeyboardArrowDownIcon fontSize="small" sx={{ mr: 1 }} />
                    ) : (
                      <KeyboardArrowRightIcon fontSize="small" sx={{ mr: 1 }} />
                    )}
                    {node.category.name}
                  </>
                )}
              </li>
            )}
            slots={{ paper: PickerPaper }}
            slotProps={{
              paper: {
                footer: (
                  <Stack
                    direction="row"
                    spacing={1}
                    // Keep focus in the input: its blur would close the list before the click lands.
                    onMouseDown={(e) => e.preventDefault()}
                    sx={{ p: 1, borderTop: 1, borderColor: "divider" }}
                  >
                    <Button startIcon={<AddIcon />} onClick={() => openNewItem("service")}>
                      {T.settings.services.newService}
                    </Button>
                    <Button startIcon={<AddIcon />} onClick={() => openNewItem("product")}>
                      {T.settings.products.newProduct}
                    </Button>
                  </Stack>
                ),
              } as PaperProps,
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

      {newKind && (
        <ItemDialog
          kind={newKind}
          categories={categories}
          items={catalog}
          initial={null}
          presetCategory={null}
          defaultName={query.trim()}
          onClose={() => setNewKind(null)}
          onCreated={addItem}
        />
      )}

      {editing && (
        <EditItemDialog item={editing} profiles={profiles} onClose={() => setEditing(null)} />
      )}
    </Box>
  );
}
