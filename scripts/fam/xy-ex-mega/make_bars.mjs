#!/usr/bin/env node
/**
 * Draws --xm-bars for css/holo/fam/xy-ex-mega.css: the XY Pokémon-EX prism bars as one linear-gradient, 400 % of the card wide.
 *
 * 2026-11-28 (Noah: the EX cards "look pretty bad with just the lines"): the bars were twelve identical hard-edged 4-5 % stripes
 * at full saturation, so a lit card read as a barcode stuck to its edge. On the real cards (Pokemon Holo's Mewtwo-EX 62/162 and
 * Team Aqua's Kyogre-EX 6/34 clips) a bar is a soft band of light: brightest in its middle, fading to nothing at both sides,
 * and no two the same width or strength. So each bar here has a feathered alpha (0 at the edges, its peak in the middle), a
 * seeded width (wide soft bands and a few narrow bright ones) and a seeded peak.
 *
 * Usage: node scripts/fam/xy-ex-mega/make_bars.mjs            prints the declaration
 *        node scripts/fam/xy-ex-mega/make_bars.mjs --write    rewrites it in the sheet (between the xm-bars markers)
 */
import { readFileSync, writeFileSync } from "node:fs";

const SHEET = new URL("../../../css/holo/fam/xy-ex-mega.css", import.meta.url);
let seed = 20261128;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);

// hue, saturation, lightness across one bar (red side first, as on the photos)
const HUES = [[350, 95, 62], [30, 100, 60], [58, 100, 58], [120, 85, 58], [180, 95, 58], [225, 100, 68], [285, 90, 70]];
// alpha profile across a bar: a feathered bell, never a hard edge
const BELL = [0, 0.38, 0.8, 1, 0.8, 0.38, 0];

const LAYER = 4; // the layer is 400 % of the card
const bars = [];
let x = 4 + rnd() * 3; // % of the card
while (x < LAYER * 100 - 12) {
  const wide = rnd() < 0.55;
  const w = wide ? 9 + rnd() * 5 : 4.5 + rnd() * 2; // % of the card
  const peak = wide ? 0.6 + rnd() * 0.2 : 0.8 + rnd() * 0.2;
  bars.push({ x, w, peak });
  x += w + 17 + rnd() * 16; // the gap of plain print
}

const f = (n) => Number(n.toFixed(3));
const stops = ["hsla(0, 0%, 0%, 0) 0%"];
for (const b of bars) {
  HUES.forEach(([h, s, l], i) => {
    const at = (b.x + (b.w * i) / (HUES.length - 1)) / LAYER;
    stops.push(`hsla(${h}, ${s}%, ${l}%, ${f(BELL[i] * b.peak)}) ${f(at)}%`);
  });
}
stops.push("hsla(0, 0%, 0%, 0) 100%");
const lines = [];
for (let i = 0; i < stops.length; i += 3) lines.push("    " + stops.slice(i, i + 3).join(", "));
const decl = `  --xm-bars: linear-gradient(90deg,\n${lines.join(",\n")});`;

if (process.argv.includes("--write")) {
  const css = readFileSync(SHEET, "utf8");
  const re = /(\/\* xm-bars:start[^\n]*\n)[\s\S]*?(\n  \/\* xm-bars:end \*\/)/;
  if (!re.test(css)) throw new Error("xm-bars markers not found in the sheet");
  writeFileSync(SHEET, css.replace(re, `$1${decl}$2`));
  console.log(`wrote ${bars.length} bars`);
} else console.log(decl);
