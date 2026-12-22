// Self-check for plugin version resolution: npx tsx scripts/plugins-version-check.ts
import assert from "node:assert/strict";
import { installedVersion } from "../src/lib/plugins/source";

assert.equal(installedVersion("turbosms", "turbosms-v1.0.1", "1.0.0"), "1.0.1"); // unbumped manifest
assert.equal(installedVersion("turbosms", "develop", "1.0.0"), "1.0.0"); // tracked branch
assert.equal(installedVersion("turbosms", null, "1.0.0"), "1.0.0"); // local source
assert.equal(installedVersion("turbosms", "other-v2.0.0", "1.0.0"), "1.0.0"); // another plugin's tag
console.log("ok");
