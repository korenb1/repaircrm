"use client";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  MenuItem,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import EditIcon from "@mui/icons-material/Edit";
import DeleteIcon from "@mui/icons-material/Delete";
import CreateNewFolderIcon from "@mui/icons-material/CreateNewFolder";
import KeyboardArrowRightIcon from "@mui/icons-material/KeyboardArrowRight";
import KeyboardArrowDownIcon from "@mui/icons-material/KeyboardArrowDown";
import type { ColumnDef } from "@tanstack/react-table";
import NumberField from "@/components/NumberField";
import DataTable from "@/components/ui/DataTable";
import { createClient } from "@/lib/supabase/client";
import { useCurrency, useMoney, useT } from "@/lib/i18n/context";
import { fmt } from "@/lib/i18n";
import { currencyDef } from "@/lib/i18n/currencies";
import { itemsTotal } from "@/lib/money";
import CatalogIoButtons from "@/components/settings/CatalogIoButtons";
import BundleDialog from "@/components/catalog/BundleDialog";
import {
  ItemDialog,
  buildTree,
  flattenCategories,
  type CatalogNode,
} from "@/components/catalog/ItemDialog";
import {
  exportBundles,
  exportCatalogItems,
  importBundles,
  importCatalogItems,
} from "@/lib/service-catalog-io";
import type { Bundle, ServiceCatalogItem, ServiceCategory } from "@/lib/types";

type Kind = ServiceCategory["kind"];
type Row = ServiceCatalogItem | Bundle;
type Node = CatalogNode<Row>;

// The service or product in a row; null for categories and bundles.
function catalogItem(node: Node): ServiceCatalogItem | null {
  return node.rowType === "item" && !("items" in node.item) ? node.item : null;
}

// Ids of a category and everything beneath it — forbidden as a new parent.
function descendantIds(categories: ServiceCategory[], rootId: number): Set<number> {
  const childCats = new Map<number | null, ServiceCategory[]>();
  for (const c of categories) {
    const list = childCats.get(c.parent_id) ?? [];
    list.push(c);
    childCats.set(c.parent_id, list);
  }
  const ids = new Set<number>([rootId]);
  const stack = [rootId];
  while (stack.length) {
    const id = stack.pop()!;
    for (const c of childCats.get(id) ?? []) {
      ids.add(c.id);
      stack.push(c.id);
    }
  }
  return ids;
}

function CategoryDialog({
  kind,
  categories,
  initial,
  presetParent,
  count,
  onClose,
}: {
  kind: Kind;
  categories: ServiceCategory[];
  initial: ServiceCategory | null;
  presetParent: number | null;
  count: number;
  onClose: () => void;
}) {
  const T = useT();
  const router = useRouter();
  const supabase = createClient();
  const L = kind === "product" ? T.settings.products : T.settings.services;
  const isEdit = Boolean(initial);
  const defaultRoot = categories.find(
    (c) => c.kind === kind && c.is_default && c.parent_id == null,
  );
  // The seeded "All services"/"All products" root keeps its top-level position;
  // every other category must live under a parent (default: that root).
  const isDefaultRootEdit = isEdit && initial!.is_default && initial!.parent_id == null;

  const [name, setName] = useState(initial?.name ?? "");
  const [parentId, setParentId] = useState<number | null>(
    isEdit ? initial!.parent_id : (presetParent ?? defaultRoot?.id ?? null),
  );
  const [sortOrder, setSortOrder] = useState<number | null>(
    initial?.sort_order ?? count + 1,
  );
  const [saving, setSaving] = useState(false);
  const parentMissing = !isDefaultRootEdit && parentId == null;

  // On edit, exclude the category itself and its descendants as parent options.
  const forbidden = useMemo(
    () =>
      isEdit
        ? descendantIds(categories.filter((c) => c.kind === kind), initial!.id)
        : new Set<number>(),
    [categories, kind, isEdit, initial],
  );
  const parentOptions = useMemo(
    () => flattenCategories(kind, categories).filter((o) => !forbidden.has(o.cat.id)),
    [kind, categories, forbidden],
  );

  async function submit() {
    const clean = name.trim();
    if (!clean || parentMissing) return;
    setSaving(true);
    const row = {
      kind,
      name: clean,
      parent_id: parentId,
      sort_order: sortOrder ?? 0,
    };
    if (isEdit) {
      await supabase.from("service_categories").update(row).eq("id", initial!.id);
    } else {
      await supabase.from("service_categories").insert(row);
    }
    setSaving(false);
    onClose();
    router.refresh();
  }

  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{isEdit ? L.editCategory : L.newCategory}</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <TextField
            label={L.name}
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            fullWidth
          />
          <TextField
            select
            label={L.parentCategory}
            required={!isDefaultRootEdit}
            error={parentMissing}
            value={parentId == null ? "" : String(parentId)}
            onChange={(e) => setParentId(e.target.value === "" ? null : Number(e.target.value))}
            fullWidth
          >
            {isDefaultRootEdit && <MenuItem value="">{L.rootCategory}</MenuItem>}
            {parentOptions.map(({ cat, depth }) => (
              <MenuItem key={cat.id} value={String(cat.id)}>
                {"  ".repeat(depth)}
                {cat.name}
              </MenuItem>
            ))}
          </TextField>
          <NumberField
            label={T.settings.statuses.sortOrder}
            value={sortOrder}
            onValueChange={(v) => setSortOrder(v)}
            sx={{ width: 140 }}
          />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{T.common.cancel}</Button>
        <Button
          variant="contained"
          onClick={submit}
          disabled={saving || !name.trim() || parentMissing}
        >
          {T.common.save}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

export default function CatalogManager({
  kind,
  items,
  bundles,
  categories,
}: {
  kind: Kind;
  items: ServiceCatalogItem[];
  bundles: Bundle[];
  categories: ServiceCategory[];
}) {
  const T = useT();
  const money = useMoney();
  const currency = currencyDef(useCurrency());
  const router = useRouter();
  const supabase = createClient();
  const isProduct = kind === "product";
  const isBundle = kind === "bundle";
  const L = isProduct ? T.settings.products : T.settings.services;
  const IO = T.settings.io;
  const title = isBundle
    ? T.catalog.tabs.bundles
    : isProduct
      ? T.catalog.tabs.products
      : T.catalog.tabs.services;

  const [catDialog, setCatDialog] = useState<
    { initial: ServiceCategory | null; presetParent: number | null } | null
  >(null);
  const [itemDialog, setItemDialog] = useState<
    { initial: Row | null; presetCategory: number | null } | null
  >(null);

  const tree = useMemo(
    () => buildTree<Row>(kind, categories, isBundle ? bundles : items),
    [kind, categories, isBundle, bundles, items],
  );
  const categoryCount = useMemo(
    () => categories.filter((c) => c.kind === kind).length,
    [categories, kind],
  );
  // Open only the default root ("All services"/"All products") on load; every
  // subcategory starts collapsed.
  const defaultExpanded = useMemo(() => {
    const root = categories.find(
      (c) => c.kind === kind && c.is_default && c.parent_id == null,
    );
    return root ? { [`c${root.id}`]: true } : {};
  }, [categories, kind]);

  async function removeCategory(c: ServiceCategory) {
    if (!window.confirm(L.deleteCategoryConfirm.replace("{name}", c.name))) return;
    await supabase.from("service_categories").delete().eq("id", c.id);
    router.refresh();
  }

  async function removeItem(i: Row) {
    if (!window.confirm(L.deleteConfirm.replace("{name}", i.name))) return;
    await supabase.from(isBundle ? "bundles" : "service_catalog").delete().eq("id", i.id);
    router.refresh();
  }

  const cols = useMemo<ColumnDef<Node, any>[]>(() => {
    // First column: the category tree (expand chevrons + category names). Leaf
    // items show nothing here — their name lives in the dedicated Name column.
    const treeCol: ColumnDef<Node, any> = {
      id: "category",
      header: L.category,
      enableSorting: false,
      size: 320,
      cell: (c) => {
        const row = c.row;
        const node = row.original;
        if (node.rowType !== "category") return null;
        return (
          <Box
            sx={{ display: "flex", alignItems: "center", pl: `${row.depth * 16}px` }}
          >
            {row.getCanExpand() ? (
              <IconButton
                size="small"
                onClick={row.getToggleExpandedHandler()}
                sx={{ mr: 0.5 }}
              >
                {row.getIsExpanded() ? (
                  <KeyboardArrowDownIcon fontSize="small" />
                ) : (
                  <KeyboardArrowRightIcon fontSize="small" />
                )}
              </IconButton>
            ) : (
              <Box sx={{ width: 30 }} />
            )}
            <Typography variant="body2" sx={{ fontWeight: 700 }}>
              {node.category.name}
            </Typography>
          </Box>
        );
      },
    };

    const nameCol: ColumnDef<Node, any> = {
      id: "name",
      header: L.name,
      enableSorting: false,
      size: 260,
      cell: (c) => {
        const node = c.row.original;
        if (node.rowType !== "item") return null;
        return (
          <Typography variant="body2" sx={{ pl: `${c.row.depth * 16}px` }}>
            {node.item.name}
          </Typography>
        );
      },
    };

    const priceCol: ColumnDef<Node, any> = {
      id: "price",
      header: L.price,
      enableSorting: false,
      cell: (c) => {
        const node = c.row.original;
        if (node.rowType !== "item") return "";
        return money("items" in node.item ? itemsTotal(node.item.items) : node.item.price);
      },
    };

    const costCols: ColumnDef<Node, any>[] = [
      {
        id: "cost_price",
        header: T.settings.services.costPrice,
        enableSorting: false,
        cell: (c) => {
          const item = catalogItem(c.row.original);
          return item ? money(item.cost_price) : "";
        },
      },
      {
        id: "margin",
        header: T.settings.services.margin,
        enableSorting: false,
        cell: (c) => {
          const item = catalogItem(c.row.original);
          if (!item) return "";
          const { margin, margin_type } = item;
          if (margin == null) return "—";
          return margin_type === "percent" ? `${margin}%` : money(margin);
        },
      },
    ];

    const actionsCol: ColumnDef<Node, any> = {
      id: "actions",
      header: "",
      enableSorting: false,
      size: 132,
      enableResizing: false,
      cell: (c) => {
        const node = c.row.original;
        if (node.rowType === "category") {
          const cat = node.category;
          return (
            <Stack direction="row" spacing={0.5}>
              <Tooltip title={L.newSubcategory}>
                <IconButton
                  size="small"
                  onClick={() => setCatDialog({ initial: null, presetParent: cat.id })}
                >
                  <CreateNewFolderIcon fontSize="small" />
                </IconButton>
              </Tooltip>
              <IconButton
                size="small"
                onClick={() => setCatDialog({ initial: cat, presetParent: cat.parent_id })}
              >
                <EditIcon fontSize="small" />
              </IconButton>
              {!cat.is_default && (
                <IconButton size="small" onClick={() => removeCategory(cat)}>
                  <DeleteIcon fontSize="small" />
                </IconButton>
              )}
            </Stack>
          );
        }
        const item = node.item;
        return (
          <Stack direction="row" spacing={0.5}>
            <IconButton
              size="small"
              onClick={() =>
                setItemDialog({ initial: item, presetCategory: item.category_id })
              }
            >
              <EditIcon fontSize="small" />
            </IconButton>
            <IconButton size="small" onClick={() => removeItem(item)}>
              <DeleteIcon fontSize="small" />
            </IconButton>
          </Stack>
        );
      },
    };

    if (isProduct) {
      return [
        treeCol,
        nameCol,
        {
          id: "sku",
          header: T.settings.products.article,
          enableSorting: false,
          cell: (c) => {
            const item = catalogItem(c.row.original);
            return item ? (item.sku ?? "—") : "";
          },
        },
        {
          id: "barcode",
          header: T.settings.products.barcode,
          enableSorting: false,
          cell: (c) => {
            const item = catalogItem(c.row.original);
            return item ? (item.barcode ?? "—") : "";
          },
        },
        ...costCols,
        priceCol,
        actionsCol,
      ];
    }
    return [treeCol, nameCol, ...(isBundle ? [] : costCols), priceCol, actionsCol];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isProduct, isBundle, L, T, money]);

  return (
    <Box>
      <Stack direction="row" spacing={1} useFlexGap sx={{ mb: 2, flexWrap: "wrap" }}>
        <Box sx={{ flexGrow: 1 }} />
        <CatalogIoButtons
          fileBase={`${kind}s`}
          sheetName={title}
          headers={[
            ...(kind === "bundle"
              ? [
                  T.settings.bundles.newBundle,
                  IO.cols.itemType,
                  IO.cols.item,
                  T.ticket.items.qty,
                  L.price,
                ]
              : [
                  L.name,
                  ...(isProduct
                    ? [T.settings.products.article, T.settings.products.barcode]
                    : []),
                  T.settings.services.costPrice,
                  T.settings.services.margin,
                  T.settings.services.marginType,
                  L.price,
                ]),
            L.category,
            L.newSubcategory,
          ]}
          onExport={() =>
            kind === "bundle"
              ? exportBundles(supabase, T.itemKinds)
              : exportCatalogItems(supabase, kind, currency.symbol)
          }
          onImport={async (matrix) => {
            const result =
              kind === "bundle"
                ? await importBundles(supabase, matrix)
                : await importCatalogItems(supabase, kind, matrix, currency.fractionDigits);
            router.refresh();
            return result;
          }}
          formatImported={({ inserted, skipped }) =>
            inserted.items + inserted.categories + skipped.length === 0
              ? IO.nothingNew
              : fmt(IO.importedCatalog, { title, ...inserted })
          }
          skippedText={isBundle ? IO.skippedBundles : IO.skippedItems}
        />
        <Button
          variant="outlined"
          startIcon={<AddIcon />}
          onClick={() => setCatDialog({ initial: null, presetParent: null })}
        >
          {L.newCategory}
        </Button>
        <Button
          variant="contained"
          startIcon={<AddIcon />}
          onClick={() => setItemDialog({ initial: null, presetCategory: null })}
        >
          {isBundle
            ? T.settings.bundles.newBundle
            : isProduct
              ? T.settings.products.newProduct
              : T.settings.services.newService}
        </Button>
      </Stack>

      <DataTable
        data={tree}
        columns={cols}
        getSubRows={(n) => (n.rowType === "category" ? n.subRows : undefined)}
        getRowId={(n) => n.key}
        defaultExpanded={defaultExpanded}
        storageKey={`settings-${kind}s`}
      />

      {catDialog && (
        <CategoryDialog
          key={catDialog.initial?.id ?? `new-${catDialog.presetParent ?? "root"}`}
          kind={kind}
          categories={categories}
          initial={catDialog.initial}
          presetParent={catDialog.presetParent}
          count={categoryCount}
          onClose={() => setCatDialog(null)}
        />
      )}
      {itemDialog && kind === "bundle" && (
        <BundleDialog
          key={itemDialog.initial?.id ?? "new"}
          categories={categories}
          catalog={items}
          initial={itemDialog.initial as Bundle | null}
          onClose={() => setItemDialog(null)}
        />
      )}
      {itemDialog && kind !== "bundle" && (
        <ItemDialog
          key={itemDialog.initial?.id ?? "new"}
          kind={kind}
          categories={categories}
          items={items}
          initial={itemDialog.initial as ServiceCatalogItem | null}
          presetCategory={itemDialog.presetCategory}
          onClose={() => setItemDialog(null)}
        />
      )}
    </Box>
  );
}
