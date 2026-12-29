// Self-check for service price margins and item totals: npx tsx scripts/price-margin-check.ts
import assert from "node:assert/strict";
import { itemsProfit, itemsTotal, priceWithMargin } from "../src/lib/money";

assert.equal(priceWithMargin(200, 50, "percent", 2), 300);
assert.equal(priceWithMargin(200, 50, "fixed", 2), 250);
assert.equal(priceWithMargin(200, 0, "percent", 2), 200);
assert.equal(priceWithMargin(1.15, 10, "percent", 2), 1.27); // 1.265 is 1.26499… in floats
assert.equal(priceWithMargin(99, 33, "percent", 0), 132); // whole-hryvnia
assert.equal(itemsTotal([{ price: 200, qty: 2 }, { price: 50, qty: 1 }]), 450);
assert.equal(
  itemsProfit([
    { price: 200, cost_price: 120, qty: 2 },
    { price: 50, cost_price: 80, qty: 1 }, // sold at a loss
  ]),
  130,
);
console.log("ok");
