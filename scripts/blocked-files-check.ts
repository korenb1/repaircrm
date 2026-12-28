// Run: npx tsx scripts/blocked-files-check.ts
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { BLOCKED_FILE } from "../src/lib/blocked-files";

for (const n of ["a.php", "a.php4", "a.PHP8", "a.phtml", "a.html", "a.htm", "a.js", "a.mjs", "a.ts", "a.tsx", "a.jsx",
  "a.svg", "a.sh", "a.jar", "a.jpg.php", "a.php.", "a.php ", ".htaccess"])
  assert(BLOCKED_FILE.test(n), `${n} should be blocked`);
for (const n of ["a.pdf", "a.jpg", "a.heic", "a.docx", "a.xlsx", "a.txt", "a.csv", "a.zip", "a.mp4", "a.json",
  "a.apk", "a.exe", "a.msi", "a.dmg", "a.bat",
  "php", "js notes.pdf", "site.com.pdf", "акт №1.pdf"])
  assert(!BLOCKED_FILE.test(n), `${n} should be allowed`);

const sql = readFileSync("supabase/migrations/20261228000000_block_insecure_files.sql", "utf8");
assert(sql.includes(`'${BLOCKED_FILE.source}'`), "storage policy and blocked-files.ts differ");
console.log("ok");
