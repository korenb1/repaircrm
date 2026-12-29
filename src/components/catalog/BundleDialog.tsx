"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Stack,
  TextField,
} from "@mui/material";
import CatalogItemPicker from "@/components/catalog/CatalogItemPicker";
import ItemsTable from "@/components/catalog/ItemsTable";
import { flattenCategories } from "@/components/catalog/ItemDialog";
import { createClient } from "@/lib/supabase/client";
import { useT } from "@/lib/i18n/context";
import type { Bundle, BundleItem, ServiceCatalogItem, ServiceCategory } from "@/lib/types";

export default function BundleDialog({
  categories,
  catalog,
  initial,
  onClose,
}: {
  categories: ServiceCategory[];
  catalog: ServiceCatalogItem[];
  initial: Bundle | null;
  onClose: () => void;
}) {
  const T = useT();
  const router = useRouter();
  const supabase = createClient();
  const L = T.settings.bundles;

  const options = flattenCategories("bundle", categories);
  const [name, setName] = useState(initial?.name ?? "");
  const [categoryId, setCategoryId] = useState<number | null>(
    initial?.category_id ??
      options.find(({ cat }) => cat.is_default && cat.parent_id == null)?.cat.id ??
      null,
  );
  const [items, setItems] = useState<BundleItem[]>(initial?.items ?? []);
  const [saving, setSaving] = useState(false);
  const [dbError, setDbError] = useState<string | null>(null);

  const valid = name.trim() && categoryId != null && items.length > 0;

  async function submit() {
    if (!valid) return;
    setSaving(true);
    const row = { name: name.trim(), category_id: categoryId, items };
    const { error } = initial
      ? await supabase.from("bundles").update(row).eq("id", initial.id)
      : await supabase.from("bundles").insert(row);
    setSaving(false);
    if (error) {
      // 23505 = unique_violation: bundle names are unique, ignoring case.
      setDbError(error.code === "23505" ? L.duplicateName : T.common.saveError);
      return;
    }
    onClose();
    router.refresh();
  }

  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>{initial ? L.editBundle : L.newBundle}</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2} sx={{ pt: 1 }}>
          {dbError && <Alert severity="error">{dbError}</Alert>}
          <TextField
            label={T.settings.services.name}
            required
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setDbError(null);
            }}
            fullWidth
          />
          <TextField
            select
            label={T.settings.services.category}
            required
            value={categoryId == null ? "" : String(categoryId)}
            onChange={(e) => setCategoryId(Number(e.target.value))}
            fullWidth
          >
            {options.map(({ cat, depth }) => (
              <MenuItem key={cat.id} value={String(cat.id)}>
                {"  ".repeat(depth)}
                {cat.name}
              </MenuItem>
            ))}
          </TextField>
          <CatalogItemPicker
            catalog={catalog}
            categories={categories}
            required
            onPick={(picked) => {
              setItems((prev) => [...prev, ...picked]);
              return true;
            }}
          />
          <div>
            <ItemsTable
              items={items}
              storageKey="bundle-items"
              onSave={(item, patch) => {
                setItems((prev) => prev.map((i) => (i === item ? { ...i, ...patch } : i)));
                return true;
              }}
              onDelete={(item) => setItems((prev) => prev.filter((i) => i !== item))}
            />
          </div>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{T.common.cancel}</Button>
        <Button variant="contained" onClick={submit} disabled={saving || !valid}>
          {T.common.save}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
