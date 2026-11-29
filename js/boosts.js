/*
 * Boosts the owner schedules in the admin panel (worker/admin-boosts.js): a window of time when something pays more or
 * costs less. Separate from the weekly events (js/events-rules.js), which stay off.
 *
 *   { id, kind: "jar" | "grading", value, from, until, note }
 *     jar      the coin jar fills `value` times as fast (1.25 to 3)
 *     grading  grading fees are `value`% off (5 to 75)
 *
 * The Worker and the page load the same list (GET /api/site), so what the page shows is what the Worker pays and charges.
 */
let BOOSTS = [];
export function setBoosts(list) { BOOSTS = Array.isArray(list) ? list : []; }
export const BOOST_KINDS = {
  jar: { name: "Coin jar", min: 1.25, max: 3, unit: "x", word: (v) => `Coin jar fills ${v}x as fast` },
  grading: { name: "Grading", min: 5, max: 75, unit: "%", word: (v) => `Grading ${v}% off` },
};
const live = (b, now) => !((b.from && now < b.from) || (b.until && now >= b.until));
/** The boosts on right now. */
export function activeBoosts(now = Date.now()) { return BOOSTS.filter((b) => BOOST_KINDS[b.kind] && live(b, now)); }
/** The coin jar's speed multiplier right now (1 when no boost is on; the best one when several overlap). */
export function jarBoost(now = Date.now()) {
  let best = 1;
  for (const b of activeBoosts(now)) if (b.kind === "jar") best = Math.max(best, Math.min(3, Number(b.value) || 1));
  return best;
}
/** What grading costs right now as a share of its price (1 when no boost is on). */
export function gradingRate(now = Date.now()) {
  let best = 0;
  for (const b of activeBoosts(now)) if (b.kind === "grading") best = Math.max(best, Math.min(75, Number(b.value) || 0));
  return 1 - best / 100;
}
