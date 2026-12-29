"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Alert, Autocomplete, Box, Grid, Stack, TextField, Typography } from "@mui/material";
import CatalogItemPicker from "@/components/catalog/CatalogItemPicker";
import ItemsTable from "@/components/catalog/ItemsTable";
import { createClient } from "@/lib/supabase/client";
import { itemsProfit } from "@/lib/money";
import { useT, useMoney } from "@/lib/i18n/context";
import type {
  Bundle,
  BundleItem,
  Profile,
  ServiceCatalogItem,
  ServiceCategory,
  TicketItem,
} from "@/lib/types";

export default function ItemsTab({
  ticketId,
  items,
  profiles,
  catalog,
  bundles,
  categories,
  conclusion,
  registerSave,
  locked = false,
}: {
  ticketId: number;
  items: TicketItem[];
  profiles: Profile[];
  catalog: ServiceCatalogItem[];
  bundles: Bundle[];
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
  const [addFailed, setAddFailed] = useState(false);
  const [concl, setConcl] = useState(conclusion ?? "");

  function hasTechnician() {
    if (!technician) setTechnicianError(true);
    return Boolean(technician);
  }

  async function addItems(lines: BundleItem[]) {
    if (!technician) return false;
    setAddFailed(false);
    const { error } = await supabase.from("ticket_items").insert(
      lines.map(({ kind, name, price, cost_price, qty }) => ({
        ticket_id: ticketId,
        technician_id: technician.id,
        kind,
        name,
        price,
        cost_price,
        qty,
      })),
    );
    if (error) {
      setAddFailed(true);
      return false;
    }
    router.refresh();
    return true;
  }

  async function saveItem(item: TicketItem, patch: Partial<TicketItem>) {
    const { error } = await supabase.from("ticket_items").update(patch).eq("id", item.id);
    if (!error) router.refresh();
    return !error;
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
          <CatalogItemPicker
            catalog={catalog}
            bundles={bundles}
            categories={categories}
            disabled={locked}
            canAdd={hasTechnician}
            onPick={addItems}
          />
        </Grid>
      </Grid>
      <ItemsTable
        items={items}
        profiles={profiles}
        locked={locked}
        storageKey="ticket-items"
        onSave={saveItem}
        onDelete={removeItem}
      />
      <Typography variant="body2" sx={{ textAlign: "right", mt: 0.5 }}>
        {T.ticket.items.estProfit}: <b>{money(itemsProfit(items))}</b>
      </Typography>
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
    </Box>
  );
}
