// Self-check for catalog import/export: npx tsx scripts/service-catalog-io-check.ts
import assert from "node:assert/strict";
import {
  exportBundles,
  exportCatalogItems,
  importBundles,
  importCatalogItems,
} from "../src/lib/service-catalog-io";
import en from "../src/lib/i18n/en";
import ru from "../src/lib/i18n/ru";

// In-memory stand-in for the few supabase calls the module makes.
function fakeDb(): any {
  let id = 3;
  const root = (rootId: number, kind: string) => ({
    id: rootId, kind, name: `All ${kind}s`, parent_id: null, is_default: true, sort_order: 0,
  });
  const tables: Record<string, any[]> = {
    service_categories: [root(1, "service"), root(2, "product"), root(3, "bundle")],
    service_catalog: [],
    bundles: [],
  };
  return {
    tables,
    from: (t: string) => ({
      select: () => ({
        order: () => ({ range: async (a: number, b: number) => ({ data: tables[t].slice(a, b + 1) }) }),
      }),
      insert: (rows: any[]) => ({
        select: async () => {
          const data = rows.map((r) => ({ id: ++id, ...r }));
          tables[t].push(...data);
          return { data };
        },
      }),
    }),
  };
}

async function main() {
  const db = fakeDb();
  const services = [
    ["Name", "Cost price", "Margin", "Margin type", "Price", "Category", "Subcategory"],
    ["Screen", "100", "50", "%", "", "Phones", "12/13"],
    ["Battery", "1 000,50", "20", "₴", ""],
    ["Cleaning", "", "", "", "300", "Phones"],
    ["", "", "", "", "", "Laptops"],
    [],
    ["screen", "", "", "", "1"], // 7: repeated name
    ["Bad price", "", "", "", "1,200"], // 8: 1.2 or 1200?
    ["Bad path", "", "", "", "1", "", "Deep"], // 9: gap
    ["Bad type", "", "5", "x", "1"], // 10
  ];
  let r = await importCatalogItems(db, "service", services, 2);
  assert.deepEqual(r, { rows: 8, inserted: { items: 3, categories: 3 }, skipped: [7, 8, 9, 10] });

  await importCatalogItems(db, "product", [["Glass", "0123", "482", "50", "", "", "150"]], 2);
  const products = await exportCatalogItems(db, "product", "$");
  assert.deepEqual(products, [["Glass", "0123", "482", "50", "", "", "150"]]);

  r = await importBundles(db, [
    ["Bundle", "Type", "Item", "Qty", "Price", "Category"],
    ["Set", "Labor", "screen", "2", "140", "Sets"],
    ["", "Товар", "Glass"], // continues Set; price from the catalog
    ["Broken", "Labor", "Cleaning", "1", "", "Never created"],
    ["Broken", "Labor", "Glass"], // 5: a product, not a service
  ]);
  assert.deepEqual(r, { rows: 4, inserted: { items: 1, categories: 1 }, skipped: [5] });
  assert.equal(db.tables.bundles[0].items[0].cost_price, 100);

  // Exports restore into an empty database unchanged, across languages.
  const items = await exportCatalogItems(db, "service", "$");
  assert.deepEqual(items, [
    ["Screen", "100", "50", "%", "150", "Phones", "12/13"],
    ["Cleaning", "0", "", "", "300", "Phones"],
    ["", "", "", "", "", "Laptops"],
    ["Battery", "1000.5", "20", "$", "1020.5"],
  ]);
  const bundles = await exportBundles(db, ru.itemKinds);
  const copy = fakeDb();
  await importCatalogItems(copy, "service", items, 2);
  await importCatalogItems(copy, "product", products, 2);
  await importBundles(copy, bundles);
  assert.deepEqual(await exportCatalogItems(copy, "service", "$"), items);
  assert.deepEqual(await exportBundles(copy, ru.itemKinds), bundles);
  assert.deepEqual(await exportBundles(copy, en.itemKinds), [
    ["Set", "Labor", "Screen", "2", "140", "Sets"],
    ["Set", "Product", "Glass", "1", "150", "Sets"],
  ]);

  // Importing the same file again adds nothing.
  r = await importCatalogItems(copy, "service", items, 2);
  assert.deepEqual(r.inserted, { items: 0, categories: 0 });
  r = await importBundles(copy, bundles);
  assert.deepEqual(r, { rows: 2, inserted: { items: 0, categories: 0 }, skipped: [] });
  console.log("ok");
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
