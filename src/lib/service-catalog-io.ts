// Import / export of the Catalog page as .xlsx sheets.
//
//   services — Name | Cost price | Margin | Margin type | Price | Category…
//   products — Name | SKU | Barcode | Cost price | Margin | Margin type | Price | Category…
//   bundles  — Bundle | Type | Item | Qty | Price | Category…
//              one row per line of the bundle; a blank Bundle continues the one above
//
// The category path comes last, one column per level, because the tree has no
// fixed depth. It starts below the default root ("All services"), so a blank
// path means the root. An empty category gets a row with only its path.
//
// Import is MERGE-only, like catalog-io.ts: names already in the catalog are
// left as they are, and nothing is updated or deleted.

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  childKey,
  fetchAllRows,
  insertChunked,
  norm,
  stripHeader,
  type ImportResult,
} from "@/lib/catalog-io";
import { ITEM_KINDS } from "@/lib/constants";
import { LOCALES, getDict } from "@/lib/i18n";
import { CURRENCIES } from "@/lib/i18n/currencies";
import { priceWithMargin } from "@/lib/money";
import type {
  Bundle,
  BundleItem,
  ItemKind,
  MarginType,
  ServiceCatalogItem,
  ServiceCategory,
} from "@/lib/types";

type Client = SupabaseClient<any, any, any>;
type Kind = ServiceCategory["kind"];

// Columns before the category path.
const WIDTH: Record<Kind, number> = { service: 5, product: 7, bundle: 5 };

interface Tree {
  rootId: number;
  // Everything but the default root.
  categories: { id: number; name: string; parent: number; sort_order: number }[];
}

async function fetchTree(supabase: Client, kind: Kind): Promise<Tree> {
  const all = (await fetchAllRows(
    supabase,
    "service_categories",
    "id,kind,parent_id,name,is_default,sort_order",
  )) as unknown as ServiceCategory[];
  const own = all.filter((c) => c.kind === kind);
  const root = own.find((c) => c.is_default && c.parent_id == null);
  if (!root) throw new Error(`No default ${kind} category`);
  return {
    rootId: root.id,
    categories: own
      .filter((c) => c !== root)
      .map((c) => ({ ...c, parent: c.parent_id ?? root.id })),
  };
}

// Services and labor are listed together, and share one namespace of names.
async function fetchItems(supabase: Client): Promise<ServiceCatalogItem[]> {
  return (await fetchAllRows(supabase, "service_catalog", "*")) as unknown as ServiceCatalogItem[];
}
const itemKey = (kind: ItemKind, name: string) =>
  `${kind === "product" ? "product" : "service"}\0${norm(name)}`;

// ------------------------------------------------------------------
// Export
// ------------------------------------------------------------------

// Rows in the order the page shows them.
function treeRows<T extends { name: string; category_id: number | null }>(
  { rootId, categories }: Tree,
  items: T[],
  width: number,
  toRows: (item: T) => string[][],
): string[][] {
  const known = new Set(categories.map((c) => c.id));
  const categoryOf = (i: T) =>
    i.category_id != null && known.has(i.category_id) ? i.category_id : rootId;

  const out: string[][] = [];
  const walk = (id: number, path: string[]) => {
    const children = categories
      .filter((c) => c.parent === id)
      .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));
    const own = items
      .filter((i) => categoryOf(i) === id)
      .sort((a, b) => a.name.localeCompare(b.name));
    if (path.length > 0 && children.length === 0 && own.length === 0) {
      out.push([...Array<string>(width).fill(""), ...path]);
    }
    for (const c of children) walk(c.id, [...path, c.name]);
    for (const i of own) for (const row of toRows(i)) out.push([...row, ...path]);
  };
  walk(rootId, []);
  return out;
}

export async function exportCatalogItems(
  supabase: Client,
  kind: "service" | "product",
  currencySymbol: string,
): Promise<string[][]> {
  const [tree, items] = await Promise.all([fetchTree(supabase, kind), fetchItems(supabase)]);
  const isProduct = kind === "product";
  return treeRows(
    tree,
    items.filter((i) => (i.kind === "product") === isProduct),
    WIDTH[kind],
    (i) => [
      [
        i.name,
        ...(isProduct ? [i.sku ?? "", i.barcode ?? ""] : []),
        String(i.cost_price),
        i.margin == null ? "" : String(i.margin),
        i.margin == null ? "" : i.margin_type === "percent" ? "%" : currencySymbol,
        String(i.price),
      ],
    ],
  );
}

export async function exportBundles(
  supabase: Client,
  kindLabels: Record<ItemKind, string>,
): Promise<string[][]> {
  const [tree, bundles] = await Promise.all([
    fetchTree(supabase, "bundle"),
    fetchAllRows(supabase, "bundles", "id,name,category_id,items") as Promise<unknown> as Promise<
      Bundle[]
    >,
  ]);
  return treeRows(tree, bundles, WIDTH.bundle, (b) =>
    b.items.map((i) => [b.name, kindLabels[i.kind], i.name, String(i.qty), String(i.price)]),
  );
}

// ------------------------------------------------------------------
// Import
// ------------------------------------------------------------------

// "1 200,50" → 1200.5; null when blank, NaN when unreadable. "1,200" is
// refused rather than guessed: it can mean 1.2 or 1200.
function parseNumber(cell: string): number | null {
  const s = cell.replace(/\s/g, "");
  if (!s) return null;
  return /^-?\d+(\.\d+|,\d{1,2})?$/.test(s) ? Number(s.replace(",", ".")) : NaN;
}

function parseMarginType(cell: string): MarginType | null {
  if (cell === "" || cell === "%") return "percent";
  return CURRENCIES.some((c) => c.symbol === cell) ? "fixed" : null;
}

const hasGap = (path: string[]) => path.some((name) => !name);
const pathKey = (path: string[]) => path.map(norm).join("\0");

// Splits the sheet into item rows and category paths, dropping blank rows.
function parseRows(matrix: string[][], width: number) {
  const { rows, offset } = stripHeader(matrix);
  return rows
    .map((row, i) => ({
      rowNumber: i + offset,
      cells: Array.from({ length: width }, (_, c) => row[c] ?? ""),
      path: row.slice(width),
    }))
    .filter(({ cells, path }) => cells.some(Boolean) || path.some(Boolean));
}

// Creates the categories missing from `paths`, one level at a time so each
// level knows its parents' ids.
async function importCategories(
  supabase: Client,
  kind: Kind,
  { rootId, categories }: Tree,
  paths: string[][],
): Promise<{ idOf: (path: string[]) => number; inserted: number }> {
  const ids = new Map(categories.map((c) => [childKey(c.parent, c.name), c.id]));
  const idOf = (path: string[]) =>
    path.reduce((parent, name) => ids.get(childKey(parent, name))!, rootId);

  let sortOrder = categories.length + 1;
  let inserted = 0;
  const depth = paths.reduce((max, p) => Math.max(max, p.length), 0);
  for (let level = 0; level < depth; level++) {
    const pending = new Map<string, Record<string, unknown>>();
    for (const path of paths) {
      if (path.length <= level) continue;
      const parentId = idOf(path.slice(0, level));
      const key = childKey(parentId, path[level]);
      if (ids.has(key) || pending.has(key)) continue;
      pending.set(key, { kind, name: path[level], parent_id: parentId, sort_order: ++sortOrder });
    }
    const created = await insertChunked<{ id: number; name: string; parent_id: number }>(
      supabase,
      "service_categories",
      [...pending.values()],
      "id,name,parent_id",
    );
    for (const c of created) ids.set(childKey(c.parent_id, c.name), c.id);
    inserted += created.length;
  }
  return { idOf, inserted };
}

export async function importCatalogItems(
  supabase: Client,
  kind: "service" | "product",
  matrix: string[][],
  fractionDigits: number,
): Promise<ImportResult> {
  const rows = parseRows(matrix, WIDTH[kind]);
  const [tree, existing] = await Promise.all([fetchTree(supabase, kind), fetchItems(supabase)]);
  const taken = new Set(existing.map((i) => itemKey(i.kind, i.name)));

  const seen = new Set<string>();
  const paths: string[][] = [];
  const items: { path: string[]; row: Record<string, unknown> }[] = [];
  const skipped: number[] = [];

  for (const { rowNumber, cells, path } of rows) {
    if (!cells.some(Boolean) && !hasGap(path)) {
      paths.push(path);
      continue;
    }
    const name = cells[0];
    const key = itemKey(kind, name);
    if (!name || hasGap(path) || seen.has(key)) {
      skipped.push(rowNumber);
      continue;
    }
    seen.add(key);
    if (taken.has(key)) continue;

    const [costCell, marginCell, typeCell, priceCell] = cells.slice(-4);
    const cost = parseNumber(costCell) ?? 0;
    const margin = parseNumber(marginCell);
    const marginType = parseMarginType(typeCell);
    const price = parseNumber(priceCell);
    if ([cost, margin, price].some(Number.isNaN) || (margin ?? 0) < 0 || !marginType) {
      skipped.push(rowNumber);
      continue;
    }
    const [sku, barcode] = kind === "product" ? cells.slice(1, 3) : [];
    paths.push(path);
    items.push({
      path,
      row: {
        kind,
        name,
        sku: sku || null,
        barcode: barcode || null,
        cost_price: cost,
        margin,
        margin_type: marginType,
        // A blank price follows the margin, or stays 0 as in the new-item dialog.
        price:
          price ?? (margin == null ? 0 : priceWithMargin(cost, margin, marginType, fractionDigits)),
      },
    });
  }

  const categories = await importCategories(supabase, kind, tree, paths);
  await insertChunked(
    supabase,
    "service_catalog",
    items.map(({ path, row }) => ({ ...row, category_id: categories.idOf(path) })),
  );
  return {
    rows: rows.length,
    inserted: { items: items.length, categories: categories.inserted },
    skipped,
  };
}

// A bundle with any bad line is left out whole, since a partial one would
// quietly be wrong. Lines must name a catalog item, which gives them their cost.
export async function importBundles(
  supabase: Client,
  matrix: string[][],
): Promise<ImportResult> {
  const rows = parseRows(matrix, WIDTH.bundle);
  const [tree, catalog, existing] = await Promise.all([
    fetchTree(supabase, "bundle"),
    fetchItems(supabase),
    fetchAllRows(supabase, "bundles", "id,name"),
  ]);
  const taken = new Set(existing.map((b) => norm(b.name as string)));
  const itemByKey = new Map(catalog.map((i) => [itemKey(i.kind, i.name), i]));
  // Files can come from an export in another language.
  const kindByLabel = new Map(
    LOCALES.flatMap(({ code }) =>
      ITEM_KINDS.map((k) => [norm(getDict(code).itemKinds[k]), k] as const),
    ),
  );

  interface Draft {
    name: string;
    path: string[];
    items: BundleItem[];
    bad: boolean;
  }
  const drafts = new Map<string, Draft>();
  const paths: string[][] = [];
  const skipped: number[] = [];
  let current: Draft | undefined;

  for (const { rowNumber, cells, path } of rows) {
    if (!cells.some(Boolean) && !hasGap(path)) {
      paths.push(path);
      continue;
    }
    const [name, kindLabel, itemName, qtyCell, priceCell] = cells;
    if (name) {
      current = drafts.get(norm(name)) ?? { name, path, items: [], bad: false };
      drafts.set(norm(name), current);
    }
    if (current && taken.has(norm(current.name))) continue;

    const kind = kindByLabel.get(norm(kindLabel));
    const item = kind && itemByKey.get(itemKey(kind, itemName));
    const qty = parseNumber(qtyCell) ?? 1;
    const price = parseNumber(priceCell) ?? item?.price ?? NaN;
    // Two categories under one name are two bundles, not one to merge.
    const moved = path.length > 0 && current && pathKey(path) !== pathKey(current.path);
    if (!current || !item || !(qty >= 1) || Number.isNaN(price) || hasGap(path) || moved) {
      if (current) current.bad = true;
      skipped.push(rowNumber);
      continue;
    }
    current.items.push({
      catalog_id: item.id,
      kind: item.kind,
      name: item.name,
      price,
      cost_price: item.cost_price,
      qty,
    });
  }

  const bundles = [...drafts.values()].filter((d) => !d.bad && !taken.has(norm(d.name)));
  const categories = await importCategories(supabase, "bundle", tree, [
    ...paths,
    ...bundles.map((b) => b.path),
  ]);
  await insertChunked(
    supabase,
    "bundles",
    bundles.map(({ name, path, items }) => ({ name, items, category_id: categories.idOf(path) })),
  );
  return {
    rows: rows.length,
    inserted: { items: bundles.length, categories: categories.inserted },
    skipped,
  };
}
