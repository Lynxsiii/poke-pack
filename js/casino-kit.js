/* Small helpers the casino pages share: the API shape, figures, stake
   thumbnails, player lines. Presentational only; every value and every result
   comes from the Worker (worker/casino.js). */
import { api } from "./api.js";
import { esc, coins, coinTag, icon, seatAvatar, wrapperArt, setById } from "./battle-kit.js";
import { coinHTML } from "./coin.js?v=9";
import { GRADE_WORDS } from "./grading-rules.js";

export { api, esc, coins, coinTag, icon, seatAvatar };

export const uuid = () =>
  globalThis.crypto?.randomUUID?.() ||
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}-${Math.random().toString(36).slice(2, 10)}`;

/** "24h", "2h 10m", "9m", "40s"; "" once it has passed. Minutes drop off
    past three hours, where nobody is counting them. */
export function timeLeft(ms) {
  if (!(ms > 0)) return "";
  const s = Math.ceil(ms / 1000);
  if (s < 90) return `${s}s`;
  const m = Math.ceil(s / 60);
  if (m < 90) return `${m}m`;
  const h = Math.floor(m / 60);
  return h >= 3 ? `${h}h` : `${h}h ${String(m % 60).padStart(2, "0")}m`;
}

/** "1 card", "2,799 cards": counts get thousands separators like coins. */
export const plural = (n, one, many = `${one}s`) => `${Number(n).toLocaleString("en-US")} ${n === 1 ? one : many}`;
export const copiesIn = (stake) => (stake || []).reduce((n, c) => n + c.qty, 0);
export const playerName = (p) => (p ? (p.bot ? p.name : p.name || "Trainer") : "");

/** "3 cards, 1 slab": every count line in the casino. Slabs are counted apart
    from cards (copiesIn is cards only); a stake with no slabs reads as before. */
export function countLine(stake, slabs, coinsValue = 0) {
  const cards = copiesIn(stake);
  const n = (slabs || []).length;
  const c = Number(coinsValue) > 0 ? `${coins(coinsValue)} coins` : "";
  if (c && !cards && !n) return c;
  const base = !n ? plural(cards, "card") : !cards ? plural(n, "slab") : `${plural(cards, "card")}, ${plural(n, "slab")}`;
  return c ? (cards || n ? `${base}, ${c}` : c) : base;
}

/** Coins put up beside (or instead of) cards: the house coin, drawn as one more thing on the pile. */
const COIN_SRC = "assets/coins/pp-coin-v2.svg";
export const coinStackHTML = (style = "") => `<span class="cs-coinchip"${style ? ` style="${esc(style)}"` : ""}><img src="${COIN_SRC}" alt="" /></span>`;

const slabsByValue = (slabs) => [...(slabs || [])].sort((a, b) => (Number(b.value) || 0) - (Number(a.value) || 0) || (Number(b.grade) || 0) - (Number(a.grade) || 0));

/** One graded slab drawn small and flat: a clear case, a label with the RIP
    brand and the big grade, the card in its well. No holo, no motion, a few
    elements, so a pot of ten of them stays cheap. Styles: css/pages/casino.css
    (.cs-slab), in the visual language of css/slab.css. size "mini" is the
    stack thumbnail, "tile" the pile tile. */
export function slabTileHTML(slab, size = "tile", style = "") {
  const grade = Math.max(1, Math.min(10, Math.round(Number(slab?.grade) || 1)));
  const tier = grade >= 10 ? (slab?.blackLabel ? "black" : "gem") : grade === 9 ? "mint" : "plain";
  const src = esc(slab?.small || slab?.image || "");
  return `<span class="cs-slab cs-slab-${size}" data-grade="${grade}" data-tier="${tier}"${style ? ` style="${esc(style)}"` : ""}><span class="cs-slab-case">
    <span class="cs-slab-label"><b class="cs-slab-brand">RIP</b><i class="cs-slab-num">${grade}</i></span>
    <span class="cs-slab-well"><img src="${src}" alt="" loading="lazy" decoding="async" /></span></span></span>`;
}

/* A house bot's slab has no id and no cert (it only exists inside the game until its winner is minted a real one), so nothing here may depend on either. */
const slabLabel = (s) => `${s.name || "Card"}, RIP ${Math.round(Number(s.grade) || 0)} ${s.blackLabel && Number(s.grade) === 10 ? "Black Label" : GRADE_WORDS[Math.round(Number(s.grade) || 0)] || ""}`.trim();

/** A stack of overlapping card thumbnails, `max` shown and a "+n" for the rest.
    Slabs come first (they are worth the most); `slabs` is optional. */
export function stakeStack(stake, max = 5, cls = "", slabs = [], coinsValue = 0) {
  const coin = Number(coinsValue) > 0 ? 1 : 0;
  const slabList = slabsByValue(slabs).slice(0, Math.max(0, max - coin));
  const list = [...(stake || [])].sort((a, b) => b.value * b.qty - a.value * a.qty);
  const shown = list.slice(0, Math.max(0, max - coin - slabList.length));
  const rest = copiesIn(stake) + (slabs || []).length - shown.reduce((n, c) => n + c.qty, 0) - slabList.length;
  const thumbs = [
    ...(coin ? [coinStackHTML("--i:0")] : []),
    ...slabList.map((s, i) => slabTileHTML(s, "mini", `--i:${coin + i}`)),
    ...shown.map((c, i) => `<img src="${esc(c.small || c.image)}" alt="" loading="lazy" decoding="async" style="--i:${coin + slabList.length + i}" />`),
  ];
  return `<span class="cs-stack ${cls}" role="img" aria-label="${esc(countLine(stake, slabs, coinsValue))}">${thumbs.join("")}${rest > 0 ? `<b class="cs-stack-more">+${Number(rest).toLocaleString("en-US")}</b>` : ""}</span>`;
}

/** The whole pile as tappable tiles (the table view): slabs first, then cards. */
export function pileTiles(stake, slabs = [], coinsValue = 0) {
  const list = [...(stake || [])].sort((a, b) => b.value * b.qty - a.value * a.qty);
  const slabTiles = slabsByValue(slabs).map(
    (s) => `<button class="cs-card cs-slab-btn" type="button" data-inspect="${esc(s.cardId)}" data-rev="${s.reverse ? 1 : 0}" ${s.id != null ? ` data-slab="${esc(s.id)}"` : ""} title="${esc(slabLabel(s))}" aria-label="${esc(slabLabel(s))}">
        ${slabTileHTML(s)}
        <span class="cs-card-value">${tagHTML(s.value)}</span>
      </button>`
  );
  const cardTiles = list.map(
    (c) => `<button class="cs-card" type="button" data-inspect="${esc(c.id)}" data-rev="${c.rev ? 1 : 0}" title="${esc(c.name)}">
        <img src="${esc(c.small || c.image)}" alt="${esc(c.name)}" loading="lazy" decoding="async" />
        ${c.qty > 1 ? `<b class="cs-card-qty">x${Number(c.qty).toLocaleString("en-US")}</b>` : ""}
        <span class="cs-card-value">${tagHTML(c.value)}</span>
      </button>`
  );
  const coinTile = Number(coinsValue) > 0
    ? [`<span class="cs-card cs-coin-tile" role="img" aria-label="${esc(`${coins(coinsValue)} coins`)}"><span class="cs-coin-face"><img src="${COIN_SRC}" alt="" /></span><span class="cs-card-value">${tagHTML(coinsValue)}</span></span>`]
    : [];
  return [...coinTile, ...slabTiles, ...cardTiles].join("");
}

/** A single's price on a white tag (css/theme.css .price-tag), the way the case and the collection print it. */
export const tagHTML = (value, cls = "") => `<span class="price-tag ${cls}">${coins(value)}<span class="sr-only"> coins</span></span>`;

/** Sealed product's price on the orange sticker, the way the shelf prices packs. */
export const stickerHTML = (value, cls = "") => `<span class="price-sticker ${cls}">${coins(value)}<span class="sr-only"> coins</span></span>`;

/** Avatar, name and @handle for a flip's host or challenger. */
export function playerChip(p, cls = "") {
  if (!p) return `<span class="cs-player ${cls} is-empty">${seatAvatar(null)}<span class="cs-player-copy"><b>Open seat</b></span></span>`;
  return `<span class="cs-player ${cls}">${seatAvatar(p)}<span class="cs-player-copy"><b>${esc(playerName(p))}</b>${
    p.bot ? "<small>House bot</small>" : p.handle ? `<small>@${esc(p.handle)}</small>` : ""
  }</span></span>`;
}

/** A receipt: rows of [label, value, kind]. kind "hit" is the red win row, "total" the bold last line, "out" a pile that left.
    `label` may hold markup (callers escape names); `value` is coins. */
export const receiptHTML = (rows) =>
  `<dl class="cs-receipt">${rows.map(([label, value, kind]) => `<div${kind ? ` class="is-total is-${kind}"` : ""}><dt>${label}</dt><dd>${coinTag(value)}</dd></div>`).join("")}</dl>`;

/** Empty-state paragraph in the house voice. */
export const emptyLine = (text) => `<p class="cs-empty">${esc(text)}</p>`;

/** An empty list: a dashed place with a hollow ball, the line, and an optional key (trusted markup). */
export const emptyBox = (text, action = "") =>
  `<div class="rt-empty cs-empty-box"><span class="rt-ball e" aria-hidden="true"></span><p>${esc(text)}</p>${action}</div>`;

/** Placeholder rows while a list loads: the row's shape with the look's loading band (css/rotom.css .rt-skel). */
export const loadingRows = (n = 2) =>
  `<p class="sr-only">Loading.</p>${Array.from({ length: n }, (_, i) => `<span class="cs-row-ghost rt-skel" style="--i:${i}" aria-hidden="true"></span>`).join("")}`;

/** A page still loading: its title (when it has one) and the row shapes under it, so the page does not jump when it fills. */
export const loadingPage = (cls, title = "") =>
  `<div class="cs-page ${cls} is-loading">${title ? `<header class="cs-head"><h1 class="page-title">${esc(title)}</h1></header>` : ""}<div class="cs-rows">${loadingRows(3)}</div></div>`;

const motionOn = () =>
  !document.body.classList.contains("no-motion") && !matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Roll a coin figure (a .bt-coins from coinTag) from one amount to another. Only the text moves; it is
    presentational, the final text is exactly coinText(to). Whole targets roll in whole coins, others in cents. */
export function rollCoins(el, from, to, ms = 420) {
  if (!el) return;
  const node = [...el.childNodes].find((n) => n.nodeType === 3 && n.data.trim());
  const end = coins(to);
  if (!node) return;
  const a = Number(from) || 0;
  const b = Number(to) || 0;
  if (!motionOn() || a === b) { node.data = end; return; }
  const whole = Math.round(b * 100) % 100 === 0;
  const fmt = (v) => (whole ? Math.round(v) : Math.round(v * 100) / 100).toLocaleString("en-US", { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2 });
  node.data = fmt(a);
  const t0 = performance.now();
  const tick = (now) => {
    if (!node.isConnected) return;
    const p = Math.min(1, (now - t0) / ms);
    const e = 1 - Math.pow(1 - p, 3);
    node.data = p < 1 ? fmt(a + (b - a) * e) : end;
    if (p < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

/** Which rows are new since the last paint. `seen` is the previous Set of keys (null on a first paint:
    every row is "new" and the first screen staggers, up to 8 rows 30ms apart). Returns the next set and
    an attribute string maker for each row. */
export function arrivals(seen) {
  const next = new Set();
  let i = 0;
  const attr = (key) => {
    next.add(key);
    if (seen && seen.has(key)) return "";
    const n = seen ? 0 : i++;
    return n < 8 ? ` data-new style="--i:${n}"` : "";
  };
  return { next, attr };
}

const EXTRA_ICONS = {
  coin: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="5.6"/><path d="M12 9v6M9.6 12h4.8"/>',
  // the pot: three cards tossed in, fanned behind one coin
  pot: '<path d="M8.3 13.9 8.3 5 8.6 4.4 9.4 4.1 14.6 4.1 15.1 4.2 15.5 4.6 15.7 5.2 15.7 13.9M7.2 15.9 3.3 8.1 3.2 7.6 3.3 7.1 3.6 6.7 7.9 4.6M16.1 4.6 20.4 6.7 20.7 7.1 20.8 7.6 20.7 8.1 16.8 15.9"/><circle cx="12" cy="17.4" r="4.2"/><circle cx="12" cy="17.4" r="1.7"/>',
  // the hit between two packs
  clash: '<path d="M12 2.5v4M12 17.5v4M2.5 12h4M17.5 12h4M5.3 5.3l2.8 2.8M15.9 15.9l2.8 2.8M18.7 5.3l-2.8 2.8M8.1 15.9l-2.8 2.8"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
};
export const casinoIcon = (name, cls = "") =>
  EXTRA_ICONS[name]
    ? `<svg class="bt-icon ${cls}" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${EXTRA_ICONS[name]}</svg>`
    : icon(name, cls);

/* ---------- The three table arts ----------
   One family: real objects on a table, lit from the upper left, each on the
   same soft pool of shadow (.cs-art-shadow, css/pages/casino.css). `size` is
   the art's height in px; at 76 each fills about 70% of the hub's tile box. */

const CARD_BACK = "assets/cards/shared/card-back.webp";
const shadow = () => `<i class="cs-art-shadow" aria-hidden="true"></i>`;

/** The house coin (or a promo coin) at rest on the table. */
export function coinArtHTML({ size = 76, heads = null, tails = null, rest = "heads", cls = "" } = {}) {
  const dim = Math.max(24, Number(size) || 76);
  return `<span class="cs-art cs-art-coin ${cls}" style="--s:${dim}px" aria-hidden="true">${shadow()}${coinHTML({ heads, tails, size: dim, rest })}</span>`;
}

/** The pot: three cards tossed in face down, the coin on top. */
export function potArtHTML({ size = 76, cls = "" } = {}) {
  const dim = Math.max(24, Number(size) || 76);
  return `<span class="cs-art cs-art-pot ${cls}" style="--s:${dim}px" aria-hidden="true">${shadow()}
    <span class="cs-pot-cards">${[0, 1, 2].map((i) => `<img src="${CARD_BACK}" alt="" loading="lazy" decoding="async" draggable="false" style="--i:${i}" />`).join("")}</span>
    ${coinHTML({ size: Math.round(dim * 0.52), rest: "heads" })}</span>`;
}

/** Pack battles: two boosters of the set clashing, a hit mark between them.
    `art` puts a specific wrapper in front (the hall's chosen product); the
    second pack is the set's next wrapper, or the same one when it has only
    one. `glint` adds the hall's light sweep inside the front pack. */
export function battlesArtHTML({ setId = "", art = "", size = 76, cls = "", glint = false, eager = false } = {}) {
  // size 0 leaves --s to the stylesheet (the hall sizes the stage per breakpoint)
  const style = size === 0 ? "" : ` style="--s:${Math.max(24, Number(size) || 76)}px"`;
  const all = (setById(setId)?.wrappers || []).map((w) => w.art).filter(Boolean);
  const front = art || all[0] || wrapperArt(setId);
  const back = all.find((a) => a !== front) || front;
  if (!front) return `<span class="cs-art cs-art-clash is-empty ${cls}"${style} aria-hidden="true"></span>`;
  const img = (src) => `<img src="${esc(src)}" alt="" ${eager ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async" draggable="false" />`;
  return `<span class="cs-art cs-art-clash ${cls}"${style} aria-hidden="true">${shadow()}
    <span class="cs-clash-pack is-front is-pack">${img(front)}${glint ? '<span class="hl-glint"></span>' : ""}</span>
    <span class="cs-clash-pack is-back is-pack">${img(back)}</span>
    <span class="cs-clash-mark">${casinoIcon("clash")}</span></span>`;
}

/** The upgrader: a small card back low on the left, a larger foil card high on the right, and between them a short arc
    of ink, the dial's own device, ending in a dot. Styles: css/pages/upgrader.css (.cs-art-upgrade). */
export function upgraderArtHTML({ size = 76, cls = "" } = {}) {
  const dim = Math.max(24, Number(size) || 76);
  return `<span class="cs-art cs-art-upgrade ${cls}" style="--s:${dim}px" aria-hidden="true">${shadow()}
    <span class="ug-art-card is-big"><i></i></span>
    <img class="ug-art-card is-small" src="${CARD_BACK}" alt="" loading="lazy" decoding="async" draggable="false" />
    <svg class="ug-art-arc" viewBox="0 0 130 100" fill="none"><path d="M31 34 A36 36 0 0 1 66 13" stroke="currentColor" stroke-width="4.4" stroke-linecap="round"/><circle cx="66" cy="13" r="5.5" fill="currentColor"/></svg></span>`;
}
