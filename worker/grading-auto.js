/**
 * Auto-regrade (migration 0036): crack a slab and send the card straight back
 * in, over and over, until it comes back at the grade the player asked for or
 * one of their stops is hit. It automates what the slab page's Regrade key
 * already does by hand, at exactly the same price and odds:
 *
 *   one try = the crack (free, no refund) + one grading fee (gradingFee) +
 *             one grade rolled by rollGrade / rollBlackLabel with crypto.
 *
 *   GET  /api/grading/auto            { run }   the player's running run, or null
 *   GET  /api/grading/auto?run=<id>   { run }   one run with its grade tally
 *   POST /api/grading/auto/start      { slabId, target, maxSpend?, maxTries, requestId } -> { run }
 *   POST /api/grading/auto/step       { runId }  -> { run, tries, slab, save }   up to STEP_TRIES tries
 *   POST /api/grading/auto/stop       { runId }  -> { run, save }
 *
 * A run is a row of grade_runs. Each try is ONE D1 batch whose first
 * statement claims the try on the run row (attempts = n-1 -> n) and checks
 * every condition at once: the run is still running, the slab is still this
 * player's, unlocked and slabbed, the player has the fee, and neither stop is
 * passed. Every later statement is chained on changes() = 1, so the coins, the
 * old slab, the new slab and the run move together or not at all: never a
 * charge without a roll, never a roll without a charge. Two tabs stepping the
 * same run race on attempts = n-1 and only one wins each try. The client
 * drives the loop; a closed tab or a dropped connection only pauses it, and
 * the run picks up from the row on the next step.
 *
 * The new slab keeps the old one's guard and its place on the profile (worn
 * and shown counts never change). Tries made here are 'auto:<run>:<n>' slabs;
 * the cracked ones are ordinary cracked rows, exactly what a manual regrade
 * leaves behind.
 */
import { bandFor, gradingFee, rollBlackLabel, rollGrade } from "../js/grading-rules.js";
import { AUTO_LIMITS, AUTO_BLACK, autoHit } from "../js/grading-auto-rules.js";
import { queueBlackLabel } from "./discord.js";
import { gateResponse } from "./gates.js";
import { randomBelow, setForCard, slabView } from "./grading.js";

const error = (message, status = 400) => {
  throw Object.assign(new Error(message), { status });
};
const REQUEST_ID = /^[a-zA-Z0-9-]{8,80}$/;
const ACTIVE = "slabbed";
/** Tries per step request: small enough that Stop answers at once, big enough that a long run isn't a thousand round trips. */
export const STEP_TRIES = 10;
/** A step stops trying after this long, so one request never runs into the Worker's limits. */
const STEP_MS = 4000;
/** Tries per step when the page skips the playback (fast: true), and how many share one D1 batch. Together with
    BULK_ITEMS_STEP these keep one request well under D1's 1,000 queries per Worker invocation. */
export const FAST_TRIES = 80;
export const PACK_TRIES = 20;

export const AUTO_DDL = [
  `CREATE TABLE IF NOT EXISTS grade_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    request_id TEXT NOT NULL,
    card_id TEXT NOT NULL,
    reverse INTEGER NOT NULL DEFAULT 0 CHECK(reverse IN (0,1)),
    start_slab_id INTEGER NOT NULL,
    start_grade INTEGER NOT NULL,
    start_black INTEGER NOT NULL DEFAULT 0 CHECK(start_black IN (0,1)),
    slab_id INTEGER NOT NULL,
    target INTEGER NOT NULL CHECK(target BETWEEN 2 AND 11),
    max_spend_cents INTEGER CHECK(max_spend_cents IS NULL OR max_spend_cents > 0),
    max_attempts INTEGER NOT NULL CHECK(max_attempts > 0),
    attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts >= 0),
    spent_cents INTEGER NOT NULL DEFAULT 0 CHECK(spent_cents >= 0),
    status TEXT NOT NULL DEFAULT 'running' CHECK(status IN ('running','hit','stopped')),
    reason TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE(user_id, request_id),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  )`,
  "CREATE UNIQUE INDEX IF NOT EXISTS idx_grade_runs_running ON grade_runs(user_id) WHERE status = 'running'",
  "CREATE INDEX IF NOT EXISTS idx_grade_runs_user ON grade_runs(user_id, id DESC)",
];

/** Bulk auto-regrade (migration 0044): one row is a list of slabs regraded one after another, see the Bulk section. */
export const BULK_DDL = [
  `CREATE TABLE IF NOT EXISTS grade_bulks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    request_id TEXT NOT NULL,
    target INTEGER NOT NULL CHECK(target BETWEEN 2 AND 11),
    slabs TEXT NOT NULL,
    max_tries_each INTEGER NOT NULL CHECK(max_tries_each > 0),
    max_spend_cents INTEGER CHECK(max_spend_cents IS NULL OR max_spend_cents > 0),
    pos INTEGER NOT NULL DEFAULT 0 CHECK(pos >= 0),
    spent_cents INTEGER NOT NULL DEFAULT 0 CHECK(spent_cents >= 0),
    skips TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'running' CHECK(status IN ('running','done','stopped')),
    reason TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE(user_id, request_id),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  )`,
  "CREATE UNIQUE INDEX IF NOT EXISTS idx_grade_bulks_running ON grade_bulks(user_id) WHERE status = 'running'",
  "CREATE INDEX IF NOT EXISTS idx_grade_bulks_user ON grade_bulks(user_id, id DESC)",
];

let ready = false;
let work = null;
export const resetAutoSchemaCache = () => {
  ready = false;
  work = null;
};
async function ensureAutoSchema(env) {
  if (ready) return;
  if (!work) {
    work = (async () => {
      try {
        for (const sql of [...AUTO_DDL, ...BULK_DDL]) await env.DB.exec(`${sql.replace(/\s+/g, " ").trim()};`);
        ready = true;
      } finally {
        work = null;
      }
    })();
  }
  return work;
}

/** Why a run stopped, in the player's words. */
export const STOP_WORDS = {
  hit: "Hit the target.",
  spend: "Hit your spending limit.",
  tries: "Hit your limit on tries.",
  coins: "Ran out of coins for the next fee.",
  slab: "The slab changed somewhere else, so the run stopped.",
  locked: "The slab went into a casino game or a trade.",
  price: "The card has no price right now.",
  player: "You stopped it.",
};

const runFor = (env, userId, id) => env.DB.prepare("SELECT * FROM grade_runs WHERE id = ? AND user_id = ?").bind(id, userId).first();
const slabRow = (env, userId, id) => env.DB.prepare("SELECT * FROM graded_cards WHERE id = ? AND user_id = ?").bind(id, userId).first();
const tryRequestId = (runId, n) => `auto:${runId}:${n}`;

/** The run as the client sees it, with every try's grade counted (10s and Black Labels apart). */
async function runView(env, run) {
  if (!run) return null;
  const rows = (
    await env.DB.prepare(
      "SELECT grade, black_label AS bl, COUNT(*) AS n FROM graded_cards WHERE user_id = ? AND request_id LIKE ? GROUP BY grade, black_label"
    )
      .bind(run.user_id, `auto:${run.id}:%`)
      .all()
  ).results || [];
  const tally = {};
  for (const row of rows) {
    const key = row.bl ? "bl" : String(row.grade);
    tally[key] = (tally[key] || 0) + Number(row.n || 0);
  }
  return {
    id: run.id,
    bulkId: /^bulk:\d+:/.test(String(run.request_id || "")) ? Number(String(run.request_id).split(":")[1]) : null,
    cardId: run.card_id,
    reverse: Boolean(run.reverse),
    startSlabId: run.start_slab_id,
    startGrade: run.start_grade,
    startBlack: Boolean(run.start_black),
    slabId: run.slab_id,
    target: run.target,
    maxSpend: run.max_spend_cents == null ? null : run.max_spend_cents / 100,
    maxTries: run.max_attempts,
    tries: run.attempts,
    spent: run.spent_cents / 100,
    status: run.status,
    reason: run.reason || null,
    reasonText: run.reason ? STOP_WORDS[run.reason] || "" : "",
    tally,
    startedAt: run.created_at,
    updatedAt: run.updated_at,
  };
}

const stopRun = (env, run, reason) =>
  env.DB.prepare(
    `UPDATE grade_runs SET status = ?, reason = ?, updated_at = ? WHERE id = ? AND user_id = ? AND status = 'running'`
  )
    .bind(reason === "hit" ? "hit" : "stopped", reason, Date.now(), run.id, run.user_id)
    .run();

// ---- Start --------------------------------------------------------------------
async function start(env, request, helpers, user, body) {
  const requestId = String(body.requestId || "");
  if (!REQUEST_ID.test(requestId)) error("Provide a unique requestId.");
  const prior = await env.DB.prepare("SELECT * FROM grade_runs WHERE user_id = ? AND request_id = ?").bind(user.id, requestId).first();
  if (prior) return prior; // a retried start
  const slabId = Number(body.slabId);
  if (!Number.isInteger(slabId) || slabId < 1) error("Pick a slab.");
  const target = body.target === "bl" ? AUTO_BLACK : Number(body.target);
  if (!Number.isInteger(target) || target < 2 || target > AUTO_BLACK) error("Pick a target grade.");
  const maxTries = Number(body.maxTries);
  if (!Number.isInteger(maxTries) || maxTries < 1 || maxTries > AUTO_LIMITS.maxTries) error(`Set a limit of 1 to ${AUTO_LIMITS.maxTries.toLocaleString("en-US")} tries.`);
  let maxSpendCents = null;
  if (body.maxSpend != null && body.maxSpend !== "") {
    const spend = Number(body.maxSpend);
    if (!Number.isFinite(spend) || spend <= 0 || spend > AUTO_LIMITS.maxSpend) error("Set a spending limit above zero.");
    maxSpendCents = Math.round(spend * 100);
  }
  const slab = await slabRow(env, user.id, slabId);
  if (!slab) error("Slab not found.", 404);
  if (slab.status !== ACTIVE) error("That slab isn't in your collection any more.", 409);
  if (slab.locked) error("That slab is in a casino game or a trade.", 409);
  if (autoHit(slab.grade, Boolean(slab.black_label), target)) error("That slab is already at the target grade or better.", 409);
  const card = await helpers.findCatalogCard(env, request, slab.card_id);
  if (!card) error("That card has no price right now.", 409);
  const fee = gradingFee(card);
  if (maxSpendCents != null && maxSpendCents < Math.round(fee * 100)) error("Your spending limit is below one grading fee.");
  const running = await env.DB.prepare("SELECT id FROM grade_runs WHERE user_id = ? AND status = 'running'").bind(user.id).first();
  if (running) error("You already have an auto-regrade running. Stop it first.", 409);
  if (await runningBulk(env, user.id)) error("You have a bulk auto-regrade running. Stop it first.", 409);
  try {
    await insertRun(env, user.id, requestId, slab, target, maxSpendCents, maxTries);
  } catch (err) {
    if (/UNIQUE constraint failed/.test(String(err?.message))) {
      const raced = await env.DB.prepare("SELECT * FROM grade_runs WHERE user_id = ? AND request_id = ?").bind(user.id, requestId).first();
      if (raced) return raced;
      error("You already have an auto-regrade running. Stop it first.", 409);
    }
    throw err;
  }
  return env.DB.prepare("SELECT * FROM grade_runs WHERE user_id = ? AND request_id = ?").bind(user.id, requestId).first();
}

/** A new running run on `slab`. Throws the UNIQUE error when this request id exists or another run is running. */
function insertRun(env, userId, requestId, slab, target, maxSpendCents, maxTries) {
  const now = Date.now();
  return env.DB.prepare(
    `INSERT INTO grade_runs (user_id, request_id, card_id, reverse, start_slab_id, start_grade, start_black, slab_id, target,
      max_spend_cents, max_attempts, attempts, spent_cents, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 'running', ?, ?)`
  )
    .bind(userId, requestId, slab.card_id, slab.reverse ? 1 : 0, slab.id, slab.grade, slab.black_label ? 1 : 0, slab.id, target, maxSpendCents, maxTries, now, now)
    .run();
}

// ---- Tries --------------------------------------------------------------------
/**
 * Claim and grade up to `k` tries of `run` in ONE D1 batch (one round trip). Each try is the same five statements a
 * single try always was; try j+1's claim simply checks attempts = n+j, so it only happens if try j did, and never
 * after a hit (the hit sets status, which every claim checks). The slab a try cracks is read from the run row at that
 * moment (statement 5 of the try before moved it), so k tries chain the way k separate requests would.
 * Each try's grade is rolled before anything moves, exactly as submit does; rolls for tries that don't happen
 * (after a hit or a stop) are dropped unseen, which changes no odds.
 * Resolves { tries: [{ n, grade, blackLabel }], run } plus done (the run ended; stopped with a reason when nothing
 * more could move) or raced (another tab took the next try).
 */
async function someTries(env, run, band, feeCents, k) {
  const now = Date.now();
  const rolls = [];
  const statements = [];
  const fee = feeCents / 100;
  const slabNow = "(SELECT slab_id FROM grade_runs WHERE id = ?2 AND user_id = ?1)";
  for (let j = 0; j < k; j++) {
    const n = run.attempts + 1 + j;
    const grade = rollGrade(band, randomBelow(10000));
    const blackLabel = grade === 10 && rollBlackLabel(band, randomBelow(band.blackIn));
    const hit = autoHit(grade, blackLabel, run.target);
    const rid = tryRequestId(run.id, n);
    rolls.push({ n, grade, blackLabel, hit });
    statements.push(
      // 1. Claim the try. Every condition the later statements need is checked here, once.
      env.DB.prepare(
        `UPDATE grade_runs SET attempts = attempts + 1, spent_cents = spent_cents + ?1, updated_at = ?2
         WHERE id = ?3 AND user_id = ?4 AND status = 'running' AND attempts = ?5 AND (?6 = 0 OR slab_id = ?6)
           AND attempts < max_attempts
           AND (max_spend_cents IS NULL OR spent_cents + ?1 <= max_spend_cents)
           AND (SELECT coins FROM profiles WHERE user_id = ?4) >= ?7
           AND EXISTS(SELECT 1 FROM graded_cards WHERE id = grade_runs.slab_id AND user_id = ?4 AND status = '${ACTIVE}' AND locked IS NULL)`
      ).bind(feeCents, now, run.id, run.user_id, n - 1, j === 0 ? run.slab_id : 0, fee),
      // 2. The fee, the same one a manual regrade charges.
      env.DB.prepare("UPDATE profiles SET coins = coins - ? WHERE user_id = ? AND changes() = 1").bind(fee, run.user_id),
      // 3. The new slab: same copy, new grade, the old one's guard and profile place.
      env.DB.prepare(
        `INSERT INTO graded_cards (user_id, card_id, reverse, grade, band, fee_cents, request_id, status, created_at, black_label, guard, shown, regrade_of)
         SELECT user_id, card_id, reverse, ?3, ?4, ?5, ?6, '${ACTIVE}', ?7, ?8, guard, shown, id FROM graded_cards
         WHERE id = ${slabNow} AND user_id = ?1 AND changes() = 1`
      ).bind(run.user_id, run.id, grade, band.id, feeCents, rid, now, blackLabel ? 1 : 0),
      // 4. The old slab is cracked, as the Crack key does it.
      env.DB.prepare(
        `UPDATE graded_cards SET status = 'cracked', closed_at = ?3, guard = NULL, shown = 0
         WHERE id = ${slabNow} AND user_id = ?1 AND status = '${ACTIVE}' AND locked IS NULL AND changes() = 1`
      ).bind(run.user_id, run.id, now),
      // 5. The run follows the new slab, and ends on a hit.
      env.DB.prepare(
        `UPDATE grade_runs SET slab_id = (SELECT id FROM graded_cards WHERE user_id = ?1 AND request_id = ?2),
           status = CASE WHEN ?3 THEN 'hit' ELSE status END, reason = CASE WHEN ?3 THEN 'hit' ELSE reason END
         WHERE id = ?4 AND user_id = ?1 AND changes() = 1`
      ).bind(run.user_id, rid, hit ? 1 : 0, run.id)
    );
  }
  // Read the run back in the same round trip (only a read; it moves nothing).
  statements.push(env.DB.prepare("SELECT * FROM grade_runs WHERE id = ? AND user_id = ?").bind(run.id, run.user_id));
  const results = await env.DB.batch(statements);
  const tries = [];
  for (let j = 0; j < k; j++) {
    const claimed = results[j * 5]?.meta?.changes;
    const moved = results[j * 5 + 4]?.meta?.changes;
    if (claimed && !moved) {
      // Cannot happen (statement 1 checked what 2 to 5 need), but say so loudly rather than leave a half-moved try.
      console.error("auto-regrade: a claimed try did not finish", run.id, rolls[j].n, results.slice(j * 5, j * 5 + 5).map((r) => r?.meta?.changes));
    }
    if (!moved) break;
    tries.push(rolls[j]);
  }
  const read = results[k * 5]?.results;
  const fresh = Array.isArray(read) && read.length ? read[0] : await runFor(env, run.user_id, run.id);
  if (tries.length === k || !fresh || fresh.status !== "running") return { tries, run: fresh, done: !fresh || fresh.status !== "running" };
  // Something stopped the chain short. Find out why, in the order a player would read it.
  const expected = run.attempts + tries.length;
  if (fresh.attempts !== expected) return { tries, run: fresh, raced: true }; // another tab took a try; carry on from there
  let reason = "slab";
  const slab = await slabRow(env, run.user_id, fresh.slab_id);
  if (!slab || slab.status !== ACTIVE) reason = "slab";
  else if (slab.locked) reason = "locked";
  else if (fresh.attempts >= fresh.max_attempts) reason = "tries";
  else if (fresh.max_spend_cents != null && fresh.spent_cents + feeCents > fresh.max_spend_cents) reason = "spend";
  else {
    const coins = Number((await env.DB.prepare("SELECT coins FROM profiles WHERE user_id = ?").bind(run.user_id).first())?.coins || 0);
    if (coins < fee) reason = "coins";
  }
  await stopRun(env, fresh, reason);
  return { tries, run: await runFor(env, run.user_id, run.id), done: true };
}

/**
 * Up to `limit` tries on `run` (fresh from the database), `pack` at a time per round trip, and never past STEP_MS.
 * Queues the Discord post for each Black Label, as a manual one does. Resolves { run, tries }.
 */
async function stepRun(env, request, helpers, user, run, limit, pack, began = Date.now()) {
  const tries = [];
  if (!run || run.status !== "running") return { run, tries };
  const card = await helpers.findCatalogCard(env, request, run.card_id);
  if (!card) {
    await stopRun(env, run, "price");
    return { run: await runFor(env, user.id, run.id), tries };
  }
  const set = setForCard(run.card_id);
  const band = bandFor(set);
  const feeCents = Math.round(gradingFee(card) * 100);
  while (tries.length < limit && Date.now() - began < STEP_MS) {
    // At the try limit, one claim still goes out: it finds the limit and stops the run with that reason.
    const room = Math.min(limit - tries.length, run.max_attempts - run.attempts);
    const out = await someTries(env, run, band, feeCents, Math.max(1, Math.min(pack, room)));
    run = out.run || run;
    for (const t of out.tries) {
      tries.push({ n: t.n, grade: t.grade, blackLabel: t.blackLabel, fee: feeCents / 100 });
      if (t.blackLabel) await queueBlackLabel(env, user, card, set, Date.now()); // the Discord feed, as a manual Black Label
    }
    if (!run || run.status !== "running" || out.done) break;
    if (out.raced) {
      run = await runFor(env, user.id, run.id);
      if (!run || run.status !== "running") break;
    }
  }
  return { run, tries };
}

async function step(env, request, helpers, user, body) {
  const runId = Number(body.runId);
  if (!Number.isInteger(runId) || runId < 1) error("Pick a run.");
  const run = await runFor(env, user.id, runId);
  if (!run) error("Run not found.", 404);
  // fast: the page shows only the result, so it can take a lot more tries per request, packed into fewer round trips.
  return body.fast ? stepRun(env, request, helpers, user, run, FAST_TRIES, PACK_TRIES) : stepRun(env, request, helpers, user, run, STEP_TRIES, 1);
}

async function stop(env, user, body) {
  const runId = Number(body.runId);
  if (!Number.isInteger(runId) || runId < 1) error("Pick a run.");
  const run = await runFor(env, user.id, runId);
  if (!run) error("Run not found.", 404);
  if (run.status === "running") await stopRun(env, run, "player");
  return runFor(env, user.id, runId);
}

// ---- Bulk ---------------------------------------------------------------------
/**
 * Bulk auto-regrade: many slabs, one target, regraded one after another. Nothing here grades anything itself:
 * item i is an ordinary run (request_id 'bulk:<bulk>:<i>') made by insertRun and stepped by stepRun, so every try
 * is the same claim, fee, roll and crack as a single auto-regrade or the Regrade key. The bulk row only remembers
 * the list, which item is next, and what finished items spent (its spending limit is shared: each run gets what
 * is left of it as its own limit). Moving from one item to the next is guarded on pos, so two tabs can't both
 * move it. A slab that can't be regraded when its turn comes (gone, in a casino game or a trade, already at the
 * target, no price, or a fee above what is left to spend) is skipped, with why, and charges nothing.
 *
 *   GET  /api/grading/auto/bulk[?bulk=<id>]   { bulk }   the running bulk (or null), or one bulk with every item
 *   POST /api/grading/auto/bulk/start         { slabIds, target, maxTries, maxSpend?, requestId } -> { bulk }
 *   POST /api/grading/auto/bulk/step          { bulkId } -> { bulk, tries, save }   up to FAST_TRIES tries
 *   POST /api/grading/auto/bulk/stop          { bulkId } -> { bulk, save }
 */
export const BULK_MAX = 100;
/** Slabs one bulk step may start or skip. */
export const BULK_ITEMS_STEP = 15;
/** Item outcomes that end the whole bulk rather than move to the next slab. */
const BULK_ENDS = new Set(["coins", "spend", "player"]);
export const BULK_WORDS = {
  done: "Every slab had its turn.",
  coins: "Ran out of coins for the next fee.",
  spend: "Hit your spending limit.",
  player: "You stopped it.",
  busy: "Another auto-regrade was running, so this one stopped.",
};
export const SKIP_WORDS = {
  slab: "Not in your collection when its turn came.",
  locked: "In a casino game or a trade.",
  already: "Already at the target.",
  price: "No price right now.",
  spend: "Its fee was more than was left to spend.",
};

const bulkRunId = (bulkId, i) => `bulk:${bulkId}:${i}`;
const bulkFor = (env, userId, id) => env.DB.prepare("SELECT * FROM grade_bulks WHERE id = ? AND user_id = ?").bind(id, userId).first();
const runningBulk = (env, userId) => env.DB.prepare("SELECT * FROM grade_bulks WHERE user_id = ? AND status = 'running'").bind(userId).first();
const bulkSlabs = (bulk) => {
  try {
    const list = JSON.parse(bulk.slabs);
    return Array.isArray(list) ? list.map(Number) : [];
  } catch {
    return [];
  }
};
const endBulk = (env, bulk, status, reason) =>
  env.DB.prepare("UPDATE grade_bulks SET status = ?, reason = ?, updated_at = ? WHERE id = ? AND user_id = ? AND status = 'running'")
    .bind(status, reason, Date.now(), bulk.id, bulk.user_id)
    .run();

/** The bulk as the page sees it: the totals and one line per slab, first to last. */
async function bulkView(env, bulk) {
  if (!bulk) return null;
  const ids = bulkSlabs(bulk);
  let skips = {};
  try {
    skips = JSON.parse(bulk.skips || "{}") || {};
  } catch {
    skips = {};
  }
  const [startRows, runRows] = await Promise.all([
    env.DB.prepare("SELECT id, card_id, reverse, grade, black_label FROM graded_cards WHERE user_id = ? AND id IN (SELECT value FROM json_each(?))")
      .bind(bulk.user_id, JSON.stringify(ids))
      .all(),
    env.DB.prepare("SELECT * FROM grade_runs WHERE user_id = ? AND request_id LIKE ?").bind(bulk.user_id, `bulk:${bulk.id}:%`).all(),
  ]);
  const starts = new Map((startRows.results || []).map((r) => [Number(r.id), r]));
  const runs = new Map();
  for (const r of runRows.results || []) runs.set(Number(String(r.request_id).split(":")[2]), r);
  const nowIds = [...runs.values()].map((r) => r.slab_id);
  const nowRows = nowIds.length
    ? (await env.DB.prepare("SELECT id, grade, black_label, status FROM graded_cards WHERE user_id = ? AND id IN (SELECT value FROM json_each(?))")
        .bind(bulk.user_id, JSON.stringify(nowIds))
        .all()).results || []
    : [];
  const nows = new Map(nowRows.map((r) => [Number(r.id), r]));
  let spent = 0;
  let tries = 0;
  let hits = 0;
  const items = ids.map((slabId, i) => {
    const start = starts.get(slabId) || null;
    const run = runs.get(i) || null;
    const now = run ? nows.get(Number(run.slab_id)) : null;
    if (run) {
      spent += run.spent_cents;
      tries += run.attempts;
      if (run.status === "hit") hits++;
    }
    const skip = skips[String(i)] || null;
    const state = run ? run.status : skip ? "skipped" : "waiting";
    const reason = run ? run.reason || null : skip;
    return {
      i,
      startSlabId: slabId,
      cardId: run?.card_id || start?.card_id || null,
      reverse: Boolean(run ? run.reverse : start?.reverse),
      startGrade: run ? run.start_grade : start?.grade ?? null,
      startBlack: Boolean(run ? run.start_black : start?.black_label),
      state,
      reason,
      reasonText: !reason ? "" : run ? STOP_WORDS[reason] || "" : SKIP_WORDS[reason] || "",
      runId: run?.id || null,
      tries: run?.attempts || 0,
      spent: (run?.spent_cents || 0) / 100,
      slabId: run ? run.slab_id : slabId,
      grade: now ? now.grade : run ? null : start?.grade ?? null,
      blackLabel: now ? Boolean(now.black_label) : run ? false : Boolean(start?.black_label),
      kept: now ? now.status === ACTIVE : Boolean(start),
    };
  });
  return {
    id: bulk.id,
    target: bulk.target,
    maxTries: bulk.max_tries_each,
    maxSpend: bulk.max_spend_cents == null ? null : bulk.max_spend_cents / 100,
    spent: spent / 100,
    tries,
    hits,
    count: ids.length,
    pos: bulk.pos,
    status: bulk.status,
    reason: bulk.reason || null,
    reasonText: bulk.reason ? BULK_WORDS[bulk.reason] || "" : "",
    items,
    startedAt: bulk.created_at,
    updatedAt: bulk.updated_at,
  };
}

async function bulkStart(env, request, helpers, user, body) {
  const requestId = String(body.requestId || "");
  if (!REQUEST_ID.test(requestId)) error("Provide a unique requestId.");
  const prior = await env.DB.prepare("SELECT * FROM grade_bulks WHERE user_id = ? AND request_id = ?").bind(user.id, requestId).first();
  if (prior) return prior; // a retried start
  const raw = Array.isArray(body.slabIds) ? body.slabIds : [];
  const slabIds = [...new Set(raw.map(Number))];
  if (!slabIds.length || slabIds.some((id) => !Number.isInteger(id) || id < 1)) error("Pick at least one slab.");
  if (slabIds.length > BULK_MAX) error(`Pick at most ${BULK_MAX} slabs at a time.`);
  const target = body.target === "bl" ? AUTO_BLACK : Number(body.target);
  if (!Number.isInteger(target) || target < 2 || target > AUTO_BLACK) error("Pick a target grade.");
  const maxTries = Number(body.maxTries);
  if (!Number.isInteger(maxTries) || maxTries < 1 || maxTries > AUTO_LIMITS.maxTries) error(`Set a limit of 1 to ${AUTO_LIMITS.maxTries.toLocaleString("en-US")} tries.`);
  let maxSpendCents = null;
  if (body.maxSpend != null && body.maxSpend !== "") {
    const spend = Number(body.maxSpend);
    if (!Number.isFinite(spend) || spend <= 0 || spend > AUTO_LIMITS.maxSpend) error("Set a spending limit above zero.");
    maxSpendCents = Math.round(spend * 100);
  }
  const rows =
    (
      await env.DB.prepare("SELECT * FROM graded_cards WHERE user_id = ? AND id IN (SELECT value FROM json_each(?))")
        .bind(user.id, JSON.stringify(slabIds))
        .all()
    ).results || [];
  if (rows.length !== slabIds.length) error("One of those slabs isn't yours.", 404);
  const usable = rows.filter((r) => r.status === ACTIVE && !r.locked && !autoHit(r.grade, Boolean(r.black_label), target));
  if (!usable.length) error("None of those slabs can be regraded to that target.", 409);
  if (await env.DB.prepare("SELECT id FROM grade_runs WHERE user_id = ? AND status = 'running'").bind(user.id).first()) {
    error("You already have an auto-regrade running. Stop it first.", 409);
  }
  const now = Date.now();
  try {
    await env.DB.prepare(
      `INSERT INTO grade_bulks (user_id, request_id, target, slabs, max_tries_each, max_spend_cents, pos, spent_cents, skips, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, 0, '{}', 'running', ?, ?)`
    )
      .bind(user.id, requestId, target, JSON.stringify(slabIds), maxTries, maxSpendCents, now, now)
      .run();
  } catch (err) {
    if (/UNIQUE constraint failed/.test(String(err?.message))) {
      const raced = await env.DB.prepare("SELECT * FROM grade_bulks WHERE user_id = ? AND request_id = ?").bind(user.id, requestId).first();
      if (raced) return raced;
      error("You already have a bulk auto-regrade running. Stop it first.", 409);
    }
    throw err;
  }
  return env.DB.prepare("SELECT * FROM grade_bulks WHERE user_id = ? AND request_id = ?").bind(user.id, requestId).first();
}

/** Move the bulk past item `i` (only if it is still on i), adding what the item spent or why it was skipped. */
const advance = (env, bulk, i, { spentCents = 0, skip = null, end = null } = {}) =>
  env.DB.prepare(
    `UPDATE grade_bulks SET pos = pos + 1, spent_cents = spent_cents + ?1,
       skips = CASE WHEN ?2 IS NULL THEN skips ELSE json_set(skips, '$."' || CAST(?3 AS INTEGER) || '"', ?2) END,
       status = CASE WHEN ?4 IS NOT NULL THEN 'stopped' WHEN pos + 1 >= json_array_length(slabs) THEN 'done' ELSE status END,
       reason = CASE WHEN ?4 IS NOT NULL THEN ?4 WHEN pos + 1 >= json_array_length(slabs) THEN 'done' ELSE reason END,
       updated_at = ?5
     WHERE id = ?6 AND user_id = ?7 AND status = 'running' AND pos = ?3`
  )
    .bind(spentCents, skip, i, end, Date.now(), bulk.id, bulk.user_id)
    .run();

async function bulkStep(env, request, helpers, user, body) {
  const bulkId = Number(body.bulkId);
  if (!Number.isInteger(bulkId) || bulkId < 1) error("Pick a bulk run.");
  let bulk = await bulkFor(env, user.id, bulkId);
  if (!bulk) error("Bulk run not found.", 404);
  const ids = bulkSlabs(bulk);
  const tries = [];
  const began = Date.now();
  let opened = 0;
  for (let guard = 0; guard < BULK_MAX * 3 && bulk.status === "running" && tries.length < FAST_TRIES && Date.now() - began < STEP_MS; guard++) {
    const i = bulk.pos;
    if (i >= ids.length) {
      await endBulk(env, bulk, "done", "done");
      bulk = await bulkFor(env, user.id, bulkId);
      break;
    }
    let run = await env.DB.prepare("SELECT * FROM grade_runs WHERE user_id = ? AND request_id = ?").bind(user.id, bulkRunId(bulk.id, i)).first();
    if (!run) {
      if (++opened > BULK_ITEMS_STEP) break;
      // This slab's turn: start its run, or skip it.
      const slab = await slabRow(env, user.id, ids[i]);
      let skip = null;
      let card = null;
      if (!slab || slab.status !== ACTIVE) skip = "slab";
      else if (slab.locked) skip = "locked";
      else if (autoHit(slab.grade, Boolean(slab.black_label), bulk.target)) skip = "already";
      else if (!(card = await helpers.findCatalogCard(env, request, slab.card_id))) skip = "price";
      const leftCents = bulk.max_spend_cents == null ? null : bulk.max_spend_cents - bulk.spent_cents;
      if (!skip && leftCents != null && leftCents < Math.round(gradingFee(card) * 100)) skip = "spend";
      if (skip) {
        await advance(env, bulk, i, { skip });
      } else {
        try {
          await insertRun(env, user.id, bulkRunId(bulk.id, i), slab, bulk.target, leftCents, bulk.max_tries_each);
        } catch (err) {
          if (!/UNIQUE constraint failed/.test(String(err?.message))) throw err;
          // Another tab started this item (fine, carry on), or a different run is running (the bulk can't go on).
          const mine = await env.DB.prepare("SELECT id FROM grade_runs WHERE user_id = ? AND request_id = ?").bind(user.id, bulkRunId(bulk.id, i)).first();
          if (!mine) await endBulk(env, bulk, "stopped", "busy");
        }
      }
      bulk = await bulkFor(env, user.id, bulkId);
      continue;
    }
    if (run.status === "running") {
      const out = await stepRun(env, request, helpers, user, run, FAST_TRIES - tries.length, PACK_TRIES, began);
      for (const t of out.tries) tries.push({ i, ...t });
      run = out.run;
      if (run?.status === "running") break; // out of tries or time for this request
    }
    if (run && run.status !== "running") {
      await advance(env, bulk, i, { spentCents: run.spent_cents, end: BULK_ENDS.has(run.reason) ? run.reason : null });
    }
    bulk = await bulkFor(env, user.id, bulkId);
  }
  return { bulk, tries };
}

async function bulkStop(env, user, body) {
  const bulkId = Number(body.bulkId);
  if (!Number.isInteger(bulkId) || bulkId < 1) error("Pick a bulk run.");
  const bulk = await bulkFor(env, user.id, bulkId);
  if (!bulk) error("Bulk run not found.", 404);
  if (bulk.status === "running") {
    const run = await env.DB.prepare("SELECT * FROM grade_runs WHERE user_id = ? AND request_id = ? AND status = 'running'")
      .bind(user.id, bulkRunId(bulk.id, bulk.pos))
      .first();
    if (run) await stopRun(env, run, "player");
    await endBulk(env, bulk, "stopped", "player");
  }
  return bulkFor(env, user.id, bulkId);
}

async function handleBulk(path, method, request, env, helpers, user, body) {
  const { json } = helpers;
  if (path === "/api/grading/auto/bulk" && method === "GET") {
    const id = Number(new URL(request.url).searchParams.get("bulk"));
    const bulk = Number.isInteger(id) && id > 0 ? await bulkFor(env, user.id, id) : await runningBulk(env, user.id);
    if (id && !bulk) return json({ error: "Bulk run not found." }, 404);
    return json({ bulk: await bulkView(env, bulk) });
  }
  if (method !== "POST") return json({ error: "Not found." }, 404);
  if (path === "/api/grading/auto/bulk/start") {
    const shut = await gateResponse(env, json, user.id, "grading");
    if (shut) return shut;
    return json({ bulk: await bulkView(env, await bulkStart(env, request, helpers, user, body)) });
  }
  if (path === "/api/grading/auto/bulk/step") {
    const { bulk, tries } = await bulkStep(env, request, helpers, user, body);
    const [view, save] = await Promise.all([bulkView(env, bulk), helpers.loadSave(env, user.id)]);
    return json({ bulk: view, tries, save });
  }
  if (path === "/api/grading/auto/bulk/stop") {
    const bulk = await bulkStop(env, user, body);
    const [view, save] = await Promise.all([bulkView(env, bulk), helpers.loadSave(env, user.id)]);
    return json({ bulk: view, save });
  }
  return json({ error: "Not found." }, 404);
}

// ---- Routes -------------------------------------------------------------------
/** /api/grading/auto*, called from handleGrading after its origin, JSON and sign-in checks. Returns a Response. */
export async function handleAuto(path, method, request, env, helpers, user, body) {
  const { json } = helpers;
  await ensureAutoSchema(env);
  if (path.startsWith("/api/grading/auto/bulk")) return handleBulk(path, method, request, env, helpers, user, body);
  const slabOf = async (id) => {
    const row = id ? await slabRow(env, user.id, id) : null;
    return row && row.status === ACTIVE ? slabView(row, await helpers.findCatalogCard(env, request, row.card_id)) : null;
  };
  if (path === "/api/grading/auto" && method === "GET") {
    const id = Number(new URL(request.url).searchParams.get("run"));
    const run = Number.isInteger(id) && id > 0
      ? await runFor(env, user.id, id)
      : await env.DB.prepare("SELECT * FROM grade_runs WHERE user_id = ? AND status = 'running'").bind(user.id).first();
    if (id && !run) return json({ error: "Run not found." }, 404);
    return json({ run: await runView(env, run), slab: run ? await slabOf(run.slab_id) : null });
  }
  if (method !== "POST") return json({ error: "Not found." }, 404);
  if (path === "/api/grading/auto/start") {
    const shut = await gateResponse(env, json, user.id, "grading");
    if (shut) return shut;
    const run = await start(env, request, helpers, user, body);
    return json({ run: await runView(env, run), slab: await slabOf(run.slab_id) });
  }
  if (path === "/api/grading/auto/step") {
    const { run, tries } = await step(env, request, helpers, user, body);
    // Three independent reads for the answer, side by side.
    const [view, slab, save] = await Promise.all([runView(env, run), slabOf(run.slab_id), helpers.loadSave(env, user.id)]);
    return json({ run: view, tries, slab, save });
  }
  if (path === "/api/grading/auto/stop") {
    const run = await stop(env, user, body);
    return json({ run: await runView(env, run), slab: await slabOf(run.slab_id), save: await helpers.loadSave(env, user.id) });
  }
  return json({ error: "Not found." }, 404);
}
