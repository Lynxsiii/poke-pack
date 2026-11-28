// Writes data/tin-pool.json: which cards each Mystery Tin can hold (js/beta-rules.js TINS), so the Worker reads one
// file and not every set. Run after adding a set, after a price backfill, or after changing a tin:
//   node scripts/build_tin_pool.mjs          write the file
//   node scripts/build_tin_pool.mjs --check  fail when the file on disk is stale
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ALL_SETS } from '../js/catalog.js';
import { TINS, tinTakesSet, tinTakesCard } from '../js/beta-rules.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FILE = path.join(root, 'data', 'tin-pool.json');

/** A card far under a tin's floor today is left out: prices move every day, but not by half. A bulk-or-bust tin
    keeps its bulk and anything that could climb over its bar. */
const near = (tin, market) => {
  if (tin.gap) return market <= tin.gap[0] * 2 || market >= tin.gap[1] / 2;
  return !tin.min || market >= tin.min / 2;
};

export function buildTinPool() {
  const sets = [];
  const cards = [];
  const at = new Map();
  const tins = Object.fromEntries(TINS.map((t) => [t.id, []]));
  for (const set of ALL_SETS) {
    if (set.viewOf || !set.dataFile) continue;
    const mine = TINS.filter((t) => tinTakesSet(t, set));
    if (!mine.length) continue;
    const file = path.join(root, set.dataFile.replace(/^\//, ''));
    if (!fs.existsSync(file)) continue;
    let setAt = -1;
    for (const card of JSON.parse(fs.readFileSync(file, 'utf8'))) {
      if (!(typeof card.market === 'number' && card.market > 0) || !card.image) continue;
      for (const tin of mine) {
        if (!tinTakesCard(tin, card) || !near(tin, card.market)) continue;
        let i = at.get(card.id);
        if (i == null) {
          if (setAt < 0) setAt = sets.push(set.id) - 1;
          i = cards.push([card.id, card.name, card.imageSmall || card.image, card.number ?? null, card.rarity ?? null, setAt, card.market]) - 1;
          at.set(card.id, i);
        }
        tins[tin.id].push(i);
      }
    }
  }
  return { sets, cards, tins };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const text = `${JSON.stringify(buildTinPool())}\n`;
  if (process.argv.includes('--check')) {
    if (!fs.existsSync(FILE) || fs.readFileSync(FILE, 'utf8') !== text) {
      console.error('data/tin-pool.json is stale. Run: node scripts/build_tin_pool.mjs');
      process.exit(1);
    }
    console.log('data/tin-pool.json is up to date.');
  } else {
    fs.writeFileSync(FILE, text);
    const pool = JSON.parse(text);
    console.log(`data/tin-pool.json: ${pool.cards.length} cards from ${pool.sets.length} sets for ${Object.keys(pool.tins).length} tins, ${(text.length / 1024).toFixed(0)} KB`);
  }
}
