#!/usr/bin/env node
/**
 * Every set on the Packs page shows its logo and the symbol printed on its
 * cards (for a Japanese set that is the boxed set code: M3, SV11B). A set
 * that ships without them leaves an empty gap beside the date (Mega Brave,
 * Mega Symphonia, Inferno X and Nihil Zero did, 11-28).
 *
 *   node scripts/check_set_identity.mjs        # exit 1 when any set is missing one
 *
 * Fix a gap with: python3 -c "import sys; sys.path.insert(0,'scripts'); import mirror_images as m; m.mirror_identity(False)"
 * Run it after adding a set, with the rest of the set-building checklist.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const catalog = await import(path.join(root, "js/catalog.js"));
const bad = [];
let n = 0;
for (const set of Object.values(catalog)) {
  if (!set || typeof set !== "object" || !set.id || !set.dataFile) continue;
  n++;
  const id = catalog.setIdentity(set);
  for (const kind of ["logo", "symbol"]) {
    const file = path.join(root, id[kind].split("?")[0]);
    if (!fs.existsSync(file) || fs.statSync(file).size < 200) bad.push(`${set.id}: ${kind} missing (${path.relative(root, file)})`);
  }
  if (set.lang === "ja") {
    if (!set.code) bad.push(`${set.id}: no set code in js/catalog.js`);
    const cfgPath = path.join(root, "data/sets", `${set.id}.json`);
    const cfg = fs.existsSync(cfgPath) ? JSON.parse(fs.readFileSync(cfgPath, "utf8")) : {};
    if (cfg.code && set.code && cfg.code.toLowerCase() !== set.code.toLowerCase()) bad.push(`${set.id}: code ${set.code} in catalog.js but ${cfg.code} in data/sets`);
    if (!cfg.scrydexId) bad.push(`${set.id}: no scrydexId in data/sets (mirror_images cannot fetch its symbol)`);
  }
}
if (bad.length) {
  console.error(bad.join("\n"));
  console.error(`\n${bad.length} problem(s) across ${n} sets`);
  process.exit(1);
}
console.log(`${n} sets: logo, symbol and (Japanese) set code all present`);
