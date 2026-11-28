/* The casino hub's tile art (js/casino.js paintHub). Four scenes, one family: the game's own objects,
   drawn large on the tile's slanted band, each showing what the game does.
     Coinflip      the house coin caught in the air, turning
     Jackpot       cards thrown into the pot around a stack of coins
     Upgrader      a bulk card, the dial, the chase card it could become
     Pack battles  two boosters squared up either side of a VS plate
   Every scene is a 3:2 box whose height is --s (css/pages/casino.css, .ha); everything inside is a
   fraction of it, so the same scene holds from a phone row to a desktop tile. The smaller arts in
   js/casino-kit.js stay as they are for the game pages. */
import { esc, wrapperArt, setById } from "./battle-kit.js";
import { coinHTML } from "./coin.js?v=9";
import { SET_CHASE } from "./set-chase.js";

const CARD_BACK = "assets/cards/shared/card-back-sm.webp";
const img = (src, cls = "") => `<img${cls ? ` class="${cls}"` : ""} src="${esc(src)}" alt="" decoding="async" draggable="false" />`;
const scene = (kind, inner) => `<span class="ha ha-${kind}" aria-hidden="true">${inner}</span>`;
/** A real 3D coin drawn at 160px and scaled to the scene by the stylesheet (.ha-coin). */
const coin = (cls, rest = "heads") => `<span class="ha-coin ${cls}">${coinHTML({ size: 160, rest })}</span>`;

export function hubCoinflipArt() {
  return scene("flip", `
    <svg class="ha-flip-arcs" viewBox="0 0 150 100" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M27 60A50 50 0 0 1 58 12"/><path d="M47 10.500 58 12 56 23"/>
      <path d="M123 40A50 50 0 0 1 92 88"/><path d="M103 89.500 92 88 94 77"/>
    </svg>
    <i class="ha-ground"></i>
    ${coin("is-hero")}`);
}

export function hubJackpotArt() {
  return scene("pot", `
    <span class="ha-fan">${[0, 1, 2, 3, 4].map((i) => `<span style="--i:${i}">${img(CARD_BACK)}</span>`).join("")}</span>
    <span class="ha-stack">${coin("is-c1")}${coin("is-c2")}${coin("is-c3")}</span>
    ${coin("is-loose", "tails")}`);
}

export function hubUpgraderArt({ setId = "" } = {}) {
  const chase = (SET_CHASE[setId] || SET_CHASE.me55 || "").replace(/\.webp$/, "-sm.webp");
  return scene("up", `
    <svg class="ha-dial" viewBox="0 0 100 100" fill="none">
      <circle class="ha-dial-plate" cx="50" cy="50" r="46"/>
      <circle class="ha-dial-track" cx="50" cy="50" r="35" stroke-width="9"/>
      <path class="ha-dial-win" d="M50 15A35 35 0 0 1 83.300 39.200" stroke-width="9"/>
      <path class="ha-dial-needle" d="M50 50 71 21" stroke-width="5" stroke-linecap="round"/>
      <circle class="ha-dial-hub" cx="50" cy="50" r="6.500"/>
    </svg>
    <span class="ha-card is-from">${img(CARD_BACK)}</span>
    <span class="ha-card is-to">${chase ? img(chase) : img(CARD_BACK)}</span>`);
}

export function hubBattlesArt({ setId = "" } = {}) {
  const all = (setById(setId)?.wrappers || []).map((w) => w.art).filter(Boolean);
  const left = all[0] || wrapperArt(setId);
  const right = all.find((a) => a !== left) || left;
  if (!left) return scene("duel is-empty", `<b class="ha-vs"><span>VS</span></b>`);
  return scene("duel", `
    <span class="ha-pack is-left">${img(left)}</span>
    <span class="ha-pack is-right">${img(right)}</span>
    <b class="ha-vs"><span>VS</span></b>`);
}

/** Beta testing: a lab flask, half full, drawn with the menu icons' line. */
export const HUB_BETA_ART = `<svg class="ha-flask" viewBox="0 0 24 24" aria-hidden="true" stroke-width="1.9">
  <path class="ic" d="M10 2.500v6.300L4.300 18.700A1.700 1.700 0 0 0 5.800 21.300h12.400a1.700 1.700 0 0 0 1.500-2.600L14 8.800V2.500"/>
  <path class="ic ic-f" d="M7.700 14.500h8.600l2.600 4.600a.8.800 0 0 1-.7 1.200H5.800a.8.800 0 0 1-.7-1.200z"/>
  <path class="ic ic-n" d="M8.300 2.500h7.400"/>
  <path class="ic ic-s" d="M13.300 10.300a1.100 1.100 0 1 0 0 2.200a1.100 1.100 0 1 0 0-2.200z"/>
</svg>`;
