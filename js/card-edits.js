/*
 * Card fixes the owner makes in the admin panel (worker/admin-cards.js) without a deploy: { cardId: { name, rarity,
 * pullWeight, noPack } }, any of them. Put straight onto the loaded card objects on the Worker and the page alike,
 * so packs, odds and names all agree. A card's own values are kept (card._orig) and go back when the fix is removed.
 */
export const EDIT_FIELDS = ["name", "rarity", "pullWeight", "noPack"];
let EDITS = {};
export function setCardEdits(edits) { EDITS = edits && typeof edits === "object" ? edits : {}; }
export function cardEdits() { return EDITS; }
export function applyCardEdits(list) {
  if (!Array.isArray(list)) return list;
  for (const card of list) {
    if (!card?.id) continue;
    const edit = EDITS[card.id];
    if (!edit && !card._orig) continue;
    if (!card._orig) {
      const orig = {};
      for (const f of EDIT_FIELDS) orig[f] = Object.prototype.hasOwnProperty.call(card, f) ? card[f] : undefined;
      Object.defineProperty(card, "_orig", { value: orig, enumerable: false });
    }
    for (const f of EDIT_FIELDS) {
      const v = edit && edit[f] !== undefined && edit[f] !== null && edit[f] !== "" ? edit[f] : card._orig[f];
      if (v === undefined) delete card[f]; else card[f] = v;
    }
  }
  return list;
}
