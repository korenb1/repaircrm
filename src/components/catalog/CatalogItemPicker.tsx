"use client";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Autocomplete,
  Box,
  Button,
  Paper,
  type PaperProps,
  Stack,
  TextField,
  createFilterOptions,
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import KeyboardArrowDownIcon from "@mui/icons-material/KeyboardArrowDown";
import KeyboardArrowRightIcon from "@mui/icons-material/KeyboardArrowRight";
import {
  ItemDialog,
  buildTree,
  type CatalogKind,
  type CatalogNode,
} from "@/components/catalog/ItemDialog";
import { useT } from "@/lib/i18n/context";
import type { Bundle, BundleItem, ServiceCatalogItem, ServiceCategory } from "@/lib/types";

type Row = ServiceCatalogItem | Bundle;

// A visible row of the picker's category tree.
type Opt = { node: CatalogNode<Row>; depth: number };

const NO_BUNDLES: Bundle[] = [];

const searchCatalog = createFilterOptions<Row>({
  trim: true,
  // Newlines keep a query from matching across two fields.
  stringify: (i) =>
    "items" in i ? i.name : [i.name, i.sku, i.barcode].filter(Boolean).join("\n"),
});

// What a picked row adds: a bundle all its lines, a catalog item one line.
function toLines(row: Row): BundleItem[] {
  if ("items" in row) return row.items;
  const { id, kind, name, price, cost_price } = row;
  return [{ catalog_id: id, kind, name, price, cost_price, qty: 1 }];
}

// Dropdown paper with a footer fixed below the scrolling list.
function PickerPaper({ footer, children, ...props }: PaperProps & { footer?: ReactNode }) {
  return (
    <Paper {...props}>
      {children}
      {footer}
    </Paper>
  );
}

export default function CatalogItemPicker({
  catalog,
  bundles = NO_BUNDLES,
  categories,
  disabled,
  required,
  canAdd = () => true,
  onPick,
}: {
  catalog: ServiceCatalogItem[];
  /** when set, bundles are listed after the services and products. */
  bundles?: Bundle[];
  categories: ServiceCategory[];
  disabled?: boolean;
  required?: boolean;
  /** checked before picking or creating an item: a created one is picked right away. */
  canAdd?: () => boolean;
  /** resolves to whether the lines were added; the search text is then cleared. */
  onPick: (lines: BundleItem[]) => boolean | Promise<boolean>;
}) {
  const T = useT();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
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

  const options = useMemo<Opt[]>(() => {
    if (query.trim()) {
      return searchCatalog([...catalog, ...bundles], {
        inputValue: query,
        getOptionLabel: (i) => i.name,
      }).map((item) => ({
        node: { rowType: "item", key: `${"items" in item ? "b" : "i"}${item.id}`, item },
        depth: 0,
      }));
    }
    const walk = (nodes: CatalogNode<Row>[], depth: number): Opt[] =>
      nodes.flatMap((node) => [
        { node, depth },
        ...(node.rowType === "category" && expanded.has(node.category.id)
          ? walk(node.subRows, depth + 1)
          : []),
      ]);
    return walk(
      [
        ...buildTree<Row>("service", categories, catalog),
        ...buildTree<Row>("product", categories, catalog),
        ...(bundles.length > 0 ? buildTree<Row>("bundle", categories, bundles) : []),
      ],
      0,
    );
  }, [query, catalog, bundles, categories, expanded]);

  function toggleCategory(id: number) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  async function pick(row: Row) {
    setOpen(false);
    if (canAdd() && (await onPick(toLines(row)))) setQuery("");
  }

  function openNewItem(kind: CatalogKind) {
    setOpen(false);
    if (canAdd()) setNewKind(kind);
  }

  return (
    <>
      <Autocomplete<Opt>
        options={options}
        filterOptions={(o) => o}
        getOptionLabel={({ node }) =>
          node.rowType === "category" ? node.category.name : node.item.name
        }
        getOptionKey={(o) => o.node.key}
        disabled={disabled}
        open={open}
        openOnFocus
        disableCloseOnSelect
        onOpen={() => {
          if (!dialogOpen.current) setOpen(true);
        }}
        onClose={() => setOpen(false)}
        value={null}
        inputValue={query}
        // Ignore the resets on select and blur, so the search text survives them.
        onInputChange={(_, v, reason) => {
          if (reason === "input" || reason === "clear") setQuery(v);
        }}
        onChange={(_, o) => {
          if (!o) return;
          if (o.node.rowType === "category") toggleCategory(o.node.category.id);
          else pick(o.node.item);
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
            required={required}
            placeholder={T.ticket.items.pickItemPlaceholder}
          />
        )}
      />
      {newKind && (
        <ItemDialog
          kind={newKind}
          categories={categories}
          items={catalog}
          initial={null}
          presetCategory={null}
          defaultName={query.trim()}
          onClose={() => setNewKind(null)}
          onCreated={pick}
        />
      )}
    </>
  );
}
