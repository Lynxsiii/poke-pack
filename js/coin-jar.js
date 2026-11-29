/**
 * The coin jar on Home (css/pages/coin-jar.css): a glass jar that holds one
 * coin for every share of its cap, what a collect pays, the streak and the
 * next coins. HTML from the jar (js/bank.js jarState); the page wires the
 * [data-jar-collect] button to the same collect as the top bar.
 *
 * The jar is drawn here, coin by coin, so a nearly empty jar and a full one
 * read differently at a glance: PILE is every place a coin can lie, bottom
 * row first, and the jar shows the first `fill * BODY` of them. A full jar
 * also heaps three over the rim.
 *
 * Two small moments, both only when motion is on (the same test as fxOk() in
 * js/app.js) and both safe to redraw in the middle of: when the jar gains
 * coins while you look at it they drop in through the mouth, and when it is
 * collected the coins it held leave the same way. The sound is js/api.js's.
 */
import { coinAmount, coinText } from "./money.js?v=4";
import { STREAK_TOP_DAYS, STREAK_STEP } from "./bank.js?v=1";

const num = (n) => Number(n || 0).toLocaleString();
const r1 = (n) => Math.round(n * 10) / 10;

/* ---- Where the coins lie (viewBox 0 0 120 156) ------------------------------ */
const COIN_R = 9;
const MOUTH_X = 60;
/* Rows from the jar's floor up: [centre y, how many, first x, step]. The last three sit in the shoulder and neck. */
const ROWS = [
  [131.5, 5, 24.5, 17.75], [121, 4, 33.4, 17.75], [110.5, 5, 24.5, 17.75], [100, 4, 33.4, 17.75],
  [89.5, 5, 24.5, 17.75], [79, 4, 33.4, 17.75], [68.5, 5, 24.5, 17.75], [58.5, 4, 33.4, 17.75],
  [48.5, 4, 34.5, 17], [38.5, 3, 44, 16], [28.5, 2, 51, 18],
];
/* Over the rim, only when the jar is full. */
const HEAP = [[50.5, 17.5, -18], [69.5, 17, 24], [60, 8, 6]];

/* The same jumble every time: a small seeded generator, so a redraw never reshuffles the pile. */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const PILE = (() => {
  const rand = rng(1996);
  const out = [];
  for (const [y, count, x0, step] of ROWS) {
    const row = Array.from({ length: count }, (_, i) => ({
      x: r1(x0 + i * step + (rand() - 0.5) * 2.2),
      y: r1(y + (rand() - 0.5) * 2.4),
      a: Math.round((rand() - 0.5) * 90),
    }));
    // A part-filled row fills in no particular order, so the top of the pile is uneven.
    for (let i = row.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [row[i], row[j]] = [row[j], row[i]];
    }
    out.push(...row);
  }
  return out;
})();
const BODY = PILE.length;
const SPOTS = [...PILE, ...HEAP.map(([x, y, a]) => ({ x, y, a }))];

/** Coins in the jar for this state: none when empty, at least one once an hour has landed, the heap when full. */
function coinCount(jar) {
  if (!jar.hours) return 0;
  if (jar.full) return SPOTS.length;
  return Math.max(1, Math.min(BODY - 1, Math.round((jar.hours / jar.capHours) * BODY)));
}

/* ---- The two moments -------------------------------------------------------- */
const DROP_MS = 520;
const DROP_GAP = 70;
const LEAVE_MS = 560;
const LEAVE_GAP = 16;
const PRESS_WINDOW = 6000;
let shown = null; // how many coins the last draw showed
let pressedAt = 0; // when a collect was last asked for (either button)
let arriving = null; // { from, to, at }
let leaving = null; // { n, at }

const motionOn = () =>
  typeof document !== "undefined" &&
  !document.body.classList.contains("no-motion") &&
  !(typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches);

if (typeof document !== "undefined") {
  document.addEventListener(
    "click",
    (e) => {
      if (e.target.closest?.("[data-jar-collect], #daily-btn")) pressedAt = Date.now();
    },
    true
  );
}

/** Note what changed since the last draw, so a redraw part-way through carries the motion on. */
function track(count, now) {
  if (shown != null && motionOn()) {
    if (count < shown && now - pressedAt < PRESS_WINDOW) {
      leaving = { n: shown, at: now };
      arriving = null;
      pressedAt = 0;
    } else if (count > shown) {
      arriving = { from: shown, to: count, at: now };
    }
  }
  if (leaving && now - leaving.at > LEAVE_MS + leaving.n * LEAVE_GAP + 80) leaving = null;
  if (arriving && now - arriving.at > DROP_MS + (arriving.to - arriving.from) * DROP_GAP + 80) arriving = null;
  shown = count;
}

const coinUse = (s) => `<use href="#cj-coin" width="${COIN_R * 2}" height="${COIN_R * 2}" transform="translate(${s.x} ${s.y}) rotate(${s.a}) translate(${-COIN_R} ${-COIN_R})"/>`;

function coinsSvg(count, now) {
  let out = "";
  for (let k = 0; k < count; k++) {
    const s = SPOTS[k];
    if (arriving && k >= arriving.from && k < arriving.to) {
      const delay = (k - arriving.from) * DROP_GAP - (now - arriving.at);
      out += `<g class="cj-in" style="--dx:${r1(MOUTH_X - s.x)}px;--dy:${r1(-s.y - 14)}px;animation-delay:${delay}ms">${coinUse(s)}</g>`;
    } else out += coinUse(s);
  }
  if (leaving) {
    // The coins the jar held go out through the mouth, the top of the pile first.
    for (let k = 0; k < leaving.n; k++) {
      const s = SPOTS[k];
      const delay = (leaving.n - 1 - k) * LEAVE_GAP - (now - leaving.at);
      out += `<g class="cj-out" style="--dx:${r1(MOUTH_X - s.x)}px;--dy:${r1(Math.min(0, 40 - s.y))}px;--up:${r1(-s.y - 24)}px;animation-delay:${delay}ms">${coinUse(s)}</g>`;
    }
  }
  return out;
}

/* The house coin (assets/coins/pp-coin-v2.svg), cut down for this size. Its golds are the coin's own. */
const COIN_DEF = `<symbol id="cj-coin" viewBox="0 0 64 64" overflow="visible">
  <circle cx="32" cy="34" r="30" fill="#a35a06"/>
  <circle cx="32" cy="31" r="30" fill="url(#cj-rim)"/>
  <circle cx="32" cy="31" r="21.500" fill="#ffc83a" stroke="#c46f08" stroke-width="3"/>
  <path d="M25.500 19.500 27.800 16.500 30 19.500 32.200 16.500 34.400 19.500 36.700 16.500 39 19.500V43l-2.300 3-2.300-3-2.200 3-2.200-3-2.200 3-2.300-3z" fill="#fff8de" transform="skewX(-10) translate(5.500 0)"/>
</symbol>
<linearGradient id="cj-rim" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffe98f"/><stop offset=".55" stop-color="#ffc233"/><stop offset="1" stop-color="#e8890c"/></linearGradient>`;

const GLASS = "M36 19v8c0 9-24 11-24 29v74a14 14 0 0 0 14 14h68a14 14 0 0 0 14-14V56c0-18-24-20-24-29v-8";
/* The inside of the glass, open upward through the mouth so coins can come and go. */
const INSIDE = "M38.500-80V27.500C38.500 38 14.500 40 14.500 56v74A11.500 11.500 0 0 0 26 141.500h68A11.500 11.500 0 0 0 105.500 130V56c0-16-24-18-24-28.500V-80z";

function jarSvg(count, now) {
  return `<svg class="cj-jar" viewBox="0 0 120 156" focusable="false">
    <defs>${COIN_DEF}<clipPath id="cj-inside"><path d="${INSIDE}"/></clipPath></defs>
    <ellipse class="cj-ground" cx="62" cy="146.500" rx="50" ry="5.500"/>
    <path class="cj-back" d="${GLASS}z"/>
    <g clip-path="url(#cj-inside)">${coinsSvg(count, now)}</g>
    <path class="cj-shine" d="M21.500 64v46M21.500 120v7"/>
    <path class="cj-shine cj-shine-2" d="M98 60v14"/>
    <path class="cj-glass" d="${GLASS}"/>
    <rect class="cj-lip" x="30" y="9" width="60" height="11.500" rx="3.500"/>
  </svg>`;
}

export function jarHtml(jar, { waitLabel }) {
  const now = Date.now();
  const fill = Math.max(0, Math.min(1, jar.hours / jar.capHours));
  const count = coinCount(jar);
  track(count, now);
  const pct = Math.round((jar.streakShare || 0) * 100);
  const top = Math.round((STREAK_TOP_DAYS - 1) * STREAK_STEP * 100);
  const state = jar.full ? " is-full" : jar.hours ? "" : " is-empty";
  const rows = [
    ["In the jar", `${num(jar.hours)} of ${num(jar.capHours)} hours`],
    ["Every hour", coinText(jar.rate)],
    jar.full ? ["Next coins", "Paused"] : ["Next coins", `In ${waitLabel(jar.msToNext)}`],
    jar.streakNow ? ["Streak", `${num(jar.streakNow)} ${jar.streakNow === 1 ? "day" : "days"}${pct ? `, +${pct}%` : ""}`] : null,
    jar.welcome ? ["Welcome back", `+${coinText(jar.welcome)}`, "cj-gift"] : null,
  ].filter(Boolean);
  const note = jar.full ? "It stops filling until you collect." : !jar.streakNow ? `Collect on back-to-back days for up to +${top}%.` : "";
  return `<section class="plate home-jar${state}${leaving ? " is-collected" : ""}" style="--fill:${fill.toFixed(3)}" aria-label="Coin jar">
    <div class="cj-well" aria-hidden="true">${jarSvg(count, now)}</div>
    <div class="cj-copy">
      <div class="cj-head"><h2>Coin jar</h2>${jar.full ? '<span class="rt-tag">Full</span>' : ""}</div>
      <p class="cj-total">${coinAmount(jar.total)}</p>
      <dl class="cj-rows">${rows.map(([k, v, cls]) => `<div${cls ? ` class="${cls}"` : ""}><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl>
      ${note ? `<p class="cj-note">${note}</p>` : ""}
    </div>
    <div class="cj-foot">
      <button class="solid jar-go" type="button" data-jar-collect${jar.hours ? "" : " disabled"}>${jar.hours ? `Collect ${coinAmount(jar.total)}` : `Next coins in ${waitLabel(jar.msToNext)}`}</button>
    </div>
  </section>`;
}
