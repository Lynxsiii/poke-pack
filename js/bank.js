/**
 * The coin jar: hourly coins pile up on their own and wait until the player
 * collects them (Noah, 2026-11-29: "you don't claim every hour, you gain that
 * every hour and then it sits till you collect it").
 *
 * Shared by the Worker (worker/index.js `daily`, which is the only place coins
 * are paid) and the page (the top-bar button and the jar on Home), so both
 * read the same numbers. Pure: no clock, no storage; pass `now`.
 *
 *   rate      coins per hour, from level and prestige (js/levels.js hourlyBonus)
 *   cap       the jar holds JAR_BASE_HOURS hours, plus JAR_HOURS_STEP every
 *             JAR_LEVEL_STEP levels (unlock level, so prestige counts as 200)
 *   streak    collecting on back-to-back days (UTC) adds STREAK_STEP per day
 *             after the first, up to STREAK_MAX
 *   welcome   away WELCOME_AFTER_MS or longer since the jar last started
 *             filling: a one-off gift of WELCOME_HOURS hours on top. Being away
 *             always costs more than the gift (the jar stopped at its cap), so
 *             it can't be farmed by staying away or with extra accounts.
 *
 * The clock is `profiles.last_daily` (the time the jar started filling). A
 * collect moves it forward by the whole hours paid, so the part-hour already
 * counted carries over; a full jar restarts it at `now`, because hours past
 * the cap are gone. A never-collected account (null) has one hour waiting.
 */
import { hourlyBonus, unlockLevel } from "./levels.js";
import { jarBoost } from "./boosts.js";

export const HOUR_MS = 60 * 60 * 1000;
export const DAY_MS = 24 * HOUR_MS;
export const JAR_BASE_HOURS = 24;
export const JAR_HOURS_STEP = 3;
export const JAR_LEVEL_STEP = 25;
export const STREAK_STEP = 0.02;
export const STREAK_MAX = 0.2;
export const WELCOME_AFTER_MS = 3 * DAY_MS;
export const WELCOME_HOURS = 6;

const whole = (n) => Math.max(0, Math.floor(Number(n) || 0));

/** Hours the jar holds at this level and prestige (24 at level 1, 48 at level 200 or any prestige). */
export function jarHours(level, prestige = 0, peak = 0) {
  return JAR_BASE_HOURS + JAR_HOURS_STEP * Math.floor(unlockLevel(level, prestige, peak) / JAR_LEVEL_STEP);
}

/** The UTC day number a time falls on. */
export const dayOf = (ms) => Math.floor(Number(ms) / DAY_MS);

/** The streak after a collect at `now`, given the stored streak and the day of the last collect. */
export function nextStreak(streak, lastDay, now) {
  const today = dayOf(now);
  const last = lastDay == null ? null : Math.floor(Number(lastDay));
  const had = Math.max(0, whole(streak));
  if (last === today) return Math.max(1, had);
  if (last === today - 1) return had + 1;
  return 1;
}

/** The streak bonus share for a streak of `days` (0 on day one, STREAK_MAX at its top). */
export function streakShare(days) {
  return Math.min(STREAK_MAX, Math.max(0, whole(days) - 1) * STREAK_STEP);
}

/** Days in a row it takes to reach the top streak bonus. */
export const STREAK_TOP_DAYS = Math.round(STREAK_MAX / STREAK_STEP) + 1;

/**
 * Everything about the jar at `now`:
 * { rate, capHours, hours, base, full, msToNext, nextAt, startedAt,
 *   streak (if collected now), streakShare, streakCoins, alive (streak still
 *   counts today), welcome (gift coins, 0 if none), total (what a collect pays),
 *   newStart (the clock after a collect) }
 */
export function jarState({ lastDaily = null, level = 1, prestige = 0, peak = 0, streak = 0, streakDay = null, now = Date.now() } = {}) {
  // A coin jar boost from the admin panel (js/boosts.js) speeds the jar up while it is on.
  const rate = Math.round(hourlyBonus(level, prestige) * jarBoost(now));
  const capHours = jarHours(level, prestige, peak);
  const start = lastDaily == null ? null : Math.min(now, Number(lastDaily) || 0);
  let hours;
  let newStart;
  let msToNext;
  if (start == null) {
    hours = 1;
    newStart = now;
    msToNext = 0;
  } else {
    const raw = Math.max(0, now - start) / HOUR_MS;
    hours = Math.min(capHours, Math.floor(raw));
    newStart = hours >= capHours ? now : start + hours * HOUR_MS;
    msToNext = hours >= capHours ? 0 : Math.max(0, start + (hours + 1) * HOUR_MS - now);
  }
  const full = hours >= capHours;
  const base = hours * rate;
  const days = nextStreak(streak, streakDay, now);
  const share = hours ? streakShare(days) : 0;
  const streakCoins = Math.round(base * share);
  const welcome = start != null && hours > 0 && now - start >= WELCOME_AFTER_MS ? WELCOME_HOURS * rate : 0;
  const today = dayOf(now);
  const alive = streakDay != null && whole(streak) > 0 && (Math.floor(Number(streakDay)) === today || Math.floor(Number(streakDay)) === today - 1);
  return {
    rate,
    capHours,
    hours,
    base,
    full,
    msToNext,
    nextAt: msToNext ? now + msToNext : 0,
    startedAt: start,
    streak: days,
    streakNow: alive ? whole(streak) : 0,
    streakShare: share,
    streakCoins,
    collectedToday: streakDay != null && Math.floor(Number(streakDay)) === today,
    welcome,
    total: base + streakCoins + welcome,
    newStart,
  };
}
