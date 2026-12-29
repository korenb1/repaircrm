"use client";
import { useMemo, useState } from "react";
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
import NumberField from "@/components/NumberField";
import { createClient } from "@/lib/supabase/client";
import { useCurrency, useT } from "@/lib/i18n/context";
import { currencyDef } from "@/lib/i18n/currencies";
import { priceWithMargin } from "@/lib/money";
import type { ItemKind, MarginType, ServiceCatalogItem, ServiceCategory } from "@/lib/types";

export type CatalogKind = "service" | "product";
type CategoryKind = ServiceCategory["kind"];

// A row in the tree: either a category (expandable, holds children) or a leaf
// catalog item or bundle nested inside its category.
export type CatalogNode<T = ServiceCatalogItem> =
  | { rowType: "category"; key: string; category: ServiceCategory; subRows: CatalogNode<T>[] }
  | { rowType: "item"; key: string; item: T };

function byOrder<T extends { sort_order?: number; name: string }>(a: T, b: T) {
  const so = (a.sort_order ?? 0) - (b.sort_order ?? 0);
  return so !== 0 ? so : a.name.localeCompare(b.name);
}

// Build the category -> subcategory -> item tree for one kind.
export function buildTree<
  T extends { id: number; name: string; category_id: number | null; kind?: ItemKind },
>(kind: CategoryKind, categories: ServiceCategory[], items: T[]): CatalogNode<T>[] {
  const cats = categories.filter((c) => c.kind === kind);
  const defaultRoot = cats.find((c) => c.is_default && c.parent_id == null);

  const childCats = new Map<number | null, ServiceCategory[]>();
  for (const c of cats) {
    const list = childCats.get(c.parent_id) ?? [];
    list.push(c);
    childCats.set(c.parent_id, list);
  }

  const kindItems = items.filter((i) =>
    kind === "product" ? i.kind === "product" : i.kind !== "product",
  );
  const itemsByCat = new Map<number, T[]>();
  for (const i of kindItems) {
    const cid = i.category_id ?? defaultRoot?.id;
    if (cid == null) continue;
    const list = itemsByCat.get(cid) ?? [];
    list.push(i);
    itemsByCat.set(cid, list);
  }

  const build = (c: ServiceCategory): CatalogNode<T> => ({
    rowType: "category",
    key: `c${c.id}`,
    category: c,
    subRows: [
      ...(childCats.get(c.id) ?? []).sort(byOrder).map(build),
      ...(itemsByCat.get(c.id) ?? [])
        .slice()
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((i) => ({ rowType: "item", key: `${kind === "bundle" ? "b" : "i"}${i.id}`, item: i }) as CatalogNode<T>),
    ],
  });

  return (childCats.get(null) ?? []).sort(byOrder).map(build);
}

// Flatten categories into a depth-indented list for the parent <Select>.
export function flattenCategories(
  kind: CategoryKind,
  categories: ServiceCategory[],
): { cat: ServiceCategory; depth: number }[] {
  const cats = categories.filter((c) => c.kind === kind);
  const childCats = new Map<number | null, ServiceCategory[]>();
  for (const c of cats) {
    const list = childCats.get(c.parent_id) ?? [];
    list.push(c);
    childCats.set(c.parent_id, list);
  }
  const out: { cat: ServiceCategory; depth: number }[] = [];
  const walk = (parent: number | null, depth: number) => {
    for (const c of (childCats.get(parent) ?? []).sort(byOrder)) {
      out.push({ cat: c, depth });
      walk(c.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

export function ItemDialog({
  kind,
  categories,
  items,
  initial,
  presetCategory,
  defaultName = "",
  onClose,
  onCreated,
}: {
  kind: CatalogKind;
  categories: ServiceCategory[];
  items: ServiceCatalogItem[];
  initial: ServiceCatalogItem | null;
  presetCategory: number | null;
  defaultName?: string;
  onClose: () => void;
  onCreated?: (item: ServiceCatalogItem) => void;
}) {
  const T = useT();
  const router = useRouter();
  const supabase = createClient();
  const currency = currencyDef(useCurrency());
  const isProduct = kind === "product";
  const L = isProduct ? T.settings.products : T.settings.services;
  const isEdit = Boolean(initial);

  // Existing names within this kind (excluding the row being edited), for the
  // duplicate check. Case-insensitive.
  const takenNames = useMemo(() => {
    const kindItems = items.filter((i) =>
      isProduct ? i.kind === "product" : i.kind !== "product",
    );
    return new Set(
      kindItems
        .filter((i) => i.id !== initial?.id)
        .map((i) => i.name.trim().toLowerCase()),
    );
  }, [items, isProduct, initial]);

  const options = useMemo(() => flattenCategories(kind, categories), [kind, categories]);
  const defaultRoot = categories.find(
    (c) => c.kind === kind && c.is_default && c.parent_id == null,
  );

  const [categoryId, setCategoryId] = useState<number | null>(
    initial?.category_id ?? presetCategory ?? defaultRoot?.id ?? null,
  );
  const [name, setName] = useState(initial?.name ?? defaultName);
  const [price, setPrice] = useState<number | null>(initial?.price ?? 0);
  const [costPrice, setCostPrice] = useState<number | null>(initial?.cost_price ?? 0);
  const [margin, setMargin] = useState<number | null>(initial?.margin ?? null);
  const [marginType, setMarginType] = useState<MarginType>(
    initial?.margin_type ?? "percent",
  );
  const [sku, setSku] = useState(initial?.sku ?? "");
  const [barcode, setBarcode] = useState(initial?.barcode ?? "");
  const [saving, setSaving] = useState(false);
  const [dbError, setDbError] = useState<string | null>(null);

  // Runs only on edits, so opening an item never changes its stored price.
  function reprice(cost: number | null, m: number | null, type: MarginType) {
    if (m != null) setPrice(priceWithMargin(cost ?? 0, m, type, currency.fractionDigits));
  }

  const isDuplicate = takenNames.has(name.trim().toLowerCase());

  // Products require an explicit category; services fall back to the default root.
  // Price is mandatory for both. Name must be unique within the kind.
  const valid =
    name.trim() && price != null && (!isProduct || categoryId != null) && !isDuplicate;

  async function submit() {
    if (!valid) return;
    setSaving(true);
    const payload: {
      kind: CatalogKind;
      name: string;
      category_id: number | null;
      price: number;
      cost_price: number;
      margin: number | null;
      margin_type: MarginType;
      sku: string | null;
      barcode: string | null;
    } = isProduct
      ? {
          kind: "product",
          name: name.trim(),
          category_id: categoryId,
          price: price ?? 0,
          cost_price: costPrice ?? 0,
          margin,
          margin_type: marginType,
          sku: sku.trim() || null,
          barcode: barcode.trim() || null,
        }
      : {
          kind: "service",
          name: name.trim(),
          category_id: categoryId ?? defaultRoot?.id ?? null,
          price: price ?? 0,
          cost_price: costPrice ?? 0,
          margin,
          margin_type: marginType,
          sku: null,
          barcode: null,
        };
    const { data: created, error } = isEdit
      ? await supabase.from("service_catalog").update(payload).eq("id", initial!.id)
      : await supabase.from("service_catalog").insert(payload).select().single();
    setSaving(false);
    if (error) {
      // 23505 = unique_violation (lost the race against a concurrent insert).
      setDbError(error.code === "23505" ? L.duplicateName : L.saveError);
      return;
    }
    if (created) onCreated?.(created);
    onClose();
    router.refresh();
  }

  const title = isEdit
    ? isProduct
      ? T.settings.products.editProduct
      : T.settings.services.editService
    : isProduct
      ? T.settings.products.newProduct
      : T.settings.services.newService;

  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{title}</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2} sx={{ pt: 1 }}>
          {dbError && <Alert severity="error">{dbError}</Alert>}
          <TextField
            select
            label={L.category}
            required={isProduct}
            value={categoryId == null ? "" : String(categoryId)}
            onChange={(e) =>
              setCategoryId(e.target.value === "" ? null : Number(e.target.value))
            }
            fullWidth
          >
            {!isProduct && <MenuItem value="">{L.rootCategory}</MenuItem>}
            {options.map(({ cat, depth }) => (
              <MenuItem key={cat.id} value={String(cat.id)}>
                {"  ".repeat(depth)}
                {cat.name}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            label={L.name}
            required
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setDbError(null);
            }}
            error={isDuplicate}
            helperText={isDuplicate ? L.duplicateName : undefined}
            fullWidth
          />
          {isProduct && (
            <>
              <TextField
                label={T.settings.products.article}
                value={sku}
                onChange={(e) => setSku(e.target.value)}
                fullWidth
              />
              <TextField
                label={T.settings.products.barcode}
                value={barcode}
                onChange={(e) => setBarcode(e.target.value)}
                fullWidth
              />
            </>
          )}
          <NumberField
            label={T.settings.services.costPrice}
            value={costPrice}
            onValueChange={(v) => {
              setCostPrice(v);
              reprice(v, margin, marginType);
            }}
            fullWidth
          />
          <Stack direction="row" spacing={1}>
            <NumberField
              label={T.settings.services.margin}
              min={0}
              value={margin}
              onValueChange={(v) => {
                setMargin(v);
                reprice(costPrice, v, marginType);
              }}
              fullWidth
            />
            <TextField
              select
              label={T.settings.services.marginType}
              value={marginType}
              onChange={(e) => {
                const type = e.target.value as MarginType;
                setMarginType(type);
                reprice(costPrice, margin, type);
              }}
              sx={{ width: 150, flexShrink: 0 }}
            >
              <MenuItem value="percent">%</MenuItem>
              <MenuItem value="fixed">{currency.symbol}</MenuItem>
            </TextField>
          </Stack>
          <NumberField
            label={L.price}
            required
            value={price}
            onValueChange={(v) => setPrice(v)}
            // Derived from the margin; clear the margin to set it by hand.
            disabled={margin != null}
            fullWidth
          />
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
