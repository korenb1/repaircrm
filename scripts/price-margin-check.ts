// Self-check for service price margins: npx tsx scripts/price-margin-check.ts
import assert from "node:assert/strict";
import { priceWithMargin } from "../src/lib/money";

assert.equal(priceWithMargin(200, 50, "percent", 2), 300);
assert.equal(priceWithMargin(200, 50, "fixed", 2), 250);
assert.equal(priceWithMargin(200, 0, "percent", 2), 200);
assert.equal(priceWithMargin(1.15, 10, "percent", 2), 1.27); // 1.265 is 1.26499… in floats
assert.equal(priceWithMargin(99, 33, "percent", 0), 132); // whole-hryvnia
console.log("ok");
