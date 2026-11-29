/* Bulk auto-regrade: tick a few slabs (or all of them), pick one target grade,
   and the Worker runs an ordinary auto-regrade on each one after another
   (worker/grading-auto.js, Bulk section). Same fee per try, same odds, same
   crack as the Regrade key. Nothing plays back try by try: each answer from
   the server fills in the list, so the results are there as fast as the
   server can grade them.

     /grading/auto/bulk        pick the slabs, the target, the limits
     /grading/auto/bulk/<id>   the run: live while this page drives it, paused if
                               the page was closed, and the results once it ends

   As with a single auto-regrade, the loop lives on this page: leaving it stops
   the bulk; a closed tab or a lost connection only pauses it.
   Made by initGrading (js/grading-page.js), which hands over its helpers. */
import { GRADE_WORDS, BLACK_LABEL, gradingFee } from "./grading-rules.js";
import { AUTO_BLACK, AUTO_LIMITS, autoHit, hitChance, hitWithin } from "./grading-auto-rules.js";
import { uuid, slabTileHTML } from "./casino-kit.js";
import { esc, coins } from "./battle-kit.js";
import { COIN_I as COIN_IMG } from "./money.js?v=4";

export const BULK_MAX = 100; // worker/grading-auto.js BULK_MAX
const TARGETS = [7, 8, 9, 10, AUTO_BLACK];
const whole = (n) => Number(n).toLocaleString("en-US");
const targetWord = (t) => (t === AUTO_BLACK ? BLACK_LABEL.word : `${t} or better`);
const targetShort = (t) => (t === AUTO_BLACK ? "Black Label" : String(t));
const gradeWords = (grade, black) => (black ? BLACK_LABEL.word : `${grade} ${GRADE_WORDS[grade] || ""}`.trim());

export function initBulkRegrade(h) {
  // h: { root, api, post, isVisible, slabs, findCard, bandOfCard, ensureSlabCards, gradePlate, back, coinTag, coinsNow, fine,
  //      confirmSheet, navigate, toast, errorLine, refresh }
  let view = null; // { kind: "setup" } | { kind: "run", bulkId }
  let target = 10;
  let maxTries = String(AUTO_LIMITS.defaultTries);
  let maxSpend = "";
  let picked = new Set(); // slab ids
  let pickedFor = -1; // the target `picked` was made for (a new target drops slabs already there)
  let error = "";
  let starting = false;
  let startId = "";
  let bulk = null;
  let driving = false;
  let stopping = false;
  let loopToken = 0;

  const fits = (s) => !autoHit(s.grade, s.blackLabel, target);
  const thumb = (slab, cardId) => {
    const card = h.findCard(cardId || slab.cardId);
    return slabTileHTML({ ...slab, small: card?.imageSmall || card?.image || "" }, "mini");
  };
  const nameOf = (cardId) => h.findCard(cardId)?.name || cardId || "Card";

  // ---- Setup ----------------------------------------------------------------------
  /** What the picked slabs come to: fees per round, the worst case, and how many should land. */
  function sums(list) {
    const tries = Math.max(0, Math.floor(Number(maxTries)) || 0);
    let round = 0;
    let land = 0;
    for (const s of list) {
      const card = h.findCard(s.cardId);
      if (!card) continue;
      round += gradingFee(card);
      land += hitWithin(hitChance(h.bandOfCard(s.cardId), target), tries);
    }
    const spend = Number(maxSpend) > 0 ? Number(maxSpend) : Infinity;
    return { round, worst: Math.min(round * tries, spend), land, tries };
  }

  function slabRow(s) {
    const can = fits(s);
    const on = can && picked.has(Number(s.id));
    const card = h.findCard(s.cardId);
    return `<li class="gb-pick${can ? "" : " is-there"}${on ? " is-on" : ""}">
      <label class="gb-pick-hit">
        <input type="checkbox" data-gb-pick="${Number(s.id)}" ${on ? "checked" : ""} ${can && !starting ? "" : "disabled"} />
        <span class="gb-box" aria-hidden="true"></span>
        <span class="gb-thumb" aria-hidden="true">${thumb(s)}</span>
        <span class="gb-name"><b>${esc(nameOf(s.cardId))}</b><small>${can ? `${COIN_IMG}${coins(card ? gradingFee(card) : 0)} a try` : "Already there"}</small></span>
        ${h.gradePlate(s.grade, s.blackLabel, "sm")}
      </label>
    </li>`;
  }

  function figsHTML(list) {
    const { round, worst, land, tries } = sums(list);
    const balance = h.coinsNow();
    return `<dl class="rt-box gd-figs gb-figs" data-gb-figs>
      <div><dt>Picked</dt><dd><b>${whole(list.length)}</b><small>${list.length === 1 ? "slab" : "slabs"}</small></dd></div>
      <div><dt>Should land</dt><dd><b>${list.length ? (land >= 9.95 ? whole(Math.round(land)) : land.toFixed(1)) : "0"}</b><small>with ${whole(tries)} ${tries === 1 ? "try" : "tries"} each</small></dd></div>
      <div class="${balance + 1e-9 < round && list.length ? "is-short" : ""}"><dt>Could spend</dt><dd><b>${COIN_IMG}${coins(Number.isFinite(worst) ? worst : 0)}</b><small>at most. You have ${coins(balance)}</small></dd></div>
    </dl>`;
  }

  const pickedList = () => h.slabs().filter((s) => fits(s) && picked.has(Number(s.id)));

  async function paintSetup() {
    const all = h.slabs();
    await h.ensureSlabCards(all);
    if (!h.isVisible() || view?.kind !== "setup") return;
    if (pickedFor !== target) {
      // First paint, or a new target: keep what was ticked if it still fits.
      for (const id of [...picked]) {
        const s = all.find((x) => Number(x.id) === id);
        if (!s || !fits(s)) picked.delete(id);
      }
      pickedFor = target;
    }
    const can = all.filter(fits);
    const list = pickedList();
    const short = list.length > 0 && h.coinsNow() + 1e-9 < Math.min(...list.map((s) => gradingFee(h.findCard(s.cardId) || { price: 0 })));
    h.root.innerHTML = `<div class="gd-page gd-auto-page gb-page">
      ${h.back("/grading/graded", "Your slabs")}
      <header class="gd-head"><h1 class="page-title">Bulk auto-regrade</h1></header>
      ${
        all.length
          ? `<section class="rt-box gd-autobox" aria-labelledby="gb-t">
          <div class="gd-box-head"><h2 id="gb-t">Stop each one when it lands</h2><span>${esc(targetWord(target))}</span></div>
          <div class="gd-words gd-auto-targets" role="group" aria-label="Target grade">
            ${TARGETS.map((t) => `<button type="button" class="rt-word ${t === target ? "on" : ""}" aria-pressed="${t === target}" data-gb-target="${t}" ${starting ? "disabled" : ""}>${esc(targetShort(t))}</button>`).join("")}
          </div>
          <div class="gd-auto-stops">
            <label class="gd-auto-field"><span>Tries per slab</span><span class="gd-auto-input"><input type="number" inputmode="numeric" min="1" max="${AUTO_LIMITS.maxTries}" step="1" value="${esc(maxTries)}" data-gb-tries ${starting ? "disabled" : ""}><small>at most</small></span></label>
            <label class="gd-auto-field"><span>Spend at most, in all</span><span class="gd-auto-input">${COIN_IMG}<input type="number" inputmode="decimal" min="1" step="any" placeholder="No limit" value="${esc(maxSpend)}" data-gb-spend ${starting ? "disabled" : ""}></span></label>
          </div>
        </section>
        <div class="gb-dock">
          <div data-gb-figs-wrap>${figsHTML(list)}</div>
          <p class="gd-error" role="alert" ${error ? "" : "hidden"}>${error}</p>
          <div class="gd-send-go"><button type="button" class="solid rt-go gd-send-btn" data-gb-start ${list.length && !starting && !short ? "" : "disabled"}>${starting ? "Starting" : list.length ? `Regrade ${whole(list.length)} ${list.length === 1 ? "slab" : "slabs"}` : "Pick some slabs"}</button></div>
        </div>
        <div class="gb-list-head">
          <h2 class="gd-h">Slabs</h2>
          <span class="gd-words" role="group" aria-label="Pick">
            <button type="button" class="rt-word" data-gb-all ${can.length && !starting ? "" : "disabled"}>${can.length > BULK_MAX ? `Pick the top ${BULK_MAX}` : `Pick all ${whole(can.length)}`}</button>
            <button type="button" class="rt-word" data-gb-none ${list.length && !starting ? "" : "disabled"}>Clear</button>
          </span>
        </div>
        <ul class="gb-picks">${all.map(slabRow).join("")}</ul>
        <p class="gd-policy">Each slab gets its own auto-regrade, one after another: it's cracked and sent back in for a new fee until it lands ${esc(targetWord(target))} or hits the try limit. ${target === AUTO_BLACK ? "Plain 10s get cracked too on the way to a Black Label. " : ""}Fees and odds are the same as the Regrade key. Slabs in a casino game or a trade are left alone. Results show as soon as each slab is done. Leaving the page stops it.</p>`
          : `<p class="gd-empty">No slabs yet. Grade a card first and it shows up here.</p>`
      }
      ${h.fine()}
    </div>`;
  }

  /** Redraw the figures and the start key only, so a tick or a keystroke doesn't move the page. */
  function repaintDock() {
    const list = pickedList();
    const wrap = h.root.querySelector("[data-gb-figs-wrap]");
    if (wrap) wrap.innerHTML = figsHTML(list);
    const go = h.root.querySelector("[data-gb-start]");
    if (go) {
      const short = list.length > 0 && h.coinsNow() + 1e-9 < Math.min(...list.map((s) => gradingFee(h.findCard(s.cardId) || { price: 0 })));
      go.disabled = !list.length || starting || short;
      go.textContent = list.length ? `Regrade ${whole(list.length)} ${list.length === 1 ? "slab" : "slabs"}` : "Pick some slabs";
    }
    const none = h.root.querySelector("[data-gb-none]");
    if (none) none.disabled = !list.length || starting;
    h.root.querySelectorAll("[data-gb-pick]").forEach((box) => box.closest(".gb-pick")?.classList.toggle("is-on", box.checked));
  }

  async function begin() {
    const list = pickedList();
    if (!list.length || starting) return;
    const tries = Math.floor(Number(maxTries));
    if (!(tries >= 1 && tries <= AUTO_LIMITS.maxTries)) {
      error = `Set a try limit from 1 to ${whole(AUTO_LIMITS.maxTries)}.`;
      return paint();
    }
    const spend = maxSpend === "" ? null : Number(maxSpend);
    if (spend != null && !(spend > 0)) {
      error = "Set a spending limit above zero, or leave it empty.";
      return paint();
    }
    const { worst } = sums(list);
    const ok = await h.confirmSheet({
      title: `Regrade ${whole(list.length)} ${list.length === 1 ? "slab" : "slabs"} to ${esc(targetWord(target))}?`,
      body: `Each one is cracked on its first try. Up to ${whole(tries)} ${tries === 1 ? "try" : "tries"} each, and this can spend up to ${h.coinTag(worst)} in all. Fees aren't refunded, and a slab can end lower than it started.`,
      confirm: "Start",
      cancel: "Not yet",
    });
    if (!ok || !h.isVisible() || view?.kind !== "setup") return;
    starting = true;
    error = "";
    startId = startId || uuid();
    paint();
    try {
      const res = await h.post("/api/grading/auto/bulk/start", {
        slabIds: list.map((s) => Number(s.id)),
        target: target === AUTO_BLACK ? "bl" : target,
        maxTries: tries,
        maxSpend: spend,
        requestId: startId,
      });
      startId = "";
      starting = false;
      picked = new Set();
      bulk = res.bulk;
      view = { kind: "run", bulkId: bulk.id };
      h.navigate(`/grading/auto/bulk/${bulk.id}`, { replace: true });
      if (h.isVisible() && view?.kind === "run" && view.bulkId === bulk.id) {
        startLoop();
        paint();
      }
    } catch (err) {
      starting = false;
      if (err?.status) startId = "";
      if (err?.status === 409 && /already have|running/.test(err.message || "")) {
        const [one, many] = await Promise.all([h.api("/api/grading/auto").catch(() => null), h.api("/api/grading/auto/bulk").catch(() => null)]);
        const href = many?.bulk ? `/grading/auto/bulk/${many.bulk.id}` : one?.run ? (one.run.bulkId ? `/grading/auto/bulk/${one.run.bulkId}` : `/grading/auto/${one.run.id}`) : "";
        error = href ? `${esc(err.message)} <a href="${href}" data-gd-link>Open it</a>` : esc(err.message);
      } else error = esc(h.errorLine(err));
      if (h.isVisible() && view?.kind === "setup") paint();
    }
  }

  // ---- The run ----------------------------------------------------------------------
  const statusOf = () => (!bulk ? "loading" : bulk.status !== "running" ? "done" : driving ? "live" : "paused");
  const finished = (b) => b.items.filter((it) => it.state !== "waiting" && it.state !== "running").length;

  function outcome(it) {
    if (it.state === "hit") return `<span class="gb-out is-hit">Landed on try ${whole(it.tries)}</span>`;
    if (it.state === "running") return `<span class="gb-out is-now">Regrading${it.tries ? `, try ${whole(it.tries)}` : ""}</span>`;
    if (it.state === "waiting") return `<span class="gb-out">Waiting</span>`;
    if (it.state === "skipped") return `<span class="gb-out">Skipped. ${esc(it.reasonText)}</span>`;
    return `<span class="gb-out">${it.tries ? `${whole(it.tries)} ${it.tries === 1 ? "try" : "tries"}. ` : ""}${esc(it.reason === "tries" ? "No luck within the limit." : it.reasonText)}</span>`;
  }

  function itemRow(it) {
    const moved = it.runId && it.grade != null && (it.grade !== it.startGrade || it.blackLabel !== it.startBlack);
    const now = it.grade != null ? { grade: it.grade, blackLabel: it.blackLabel } : { grade: it.startGrade, blackLabel: it.startBlack };
    const label = `${nameOf(it.cardId)}, from ${gradeWords(it.startGrade, it.startBlack)}${moved ? ` to ${gradeWords(now.grade, now.blackLabel)}` : ""}`;
    const inner = `<span class="gb-thumb" aria-hidden="true">${thumb({ grade: now.grade, blackLabel: now.blackLabel }, it.cardId)}</span>
      <span class="gb-name"><b>${esc(nameOf(it.cardId))}</b>${outcome(it)}</span>
      <span class="gb-grades">${moved ? `${h.gradePlate(it.startGrade, it.startBlack, "xs gb-was")}<span class="gb-arrow" aria-hidden="true">to</span>` : ""}${h.gradePlate(now.grade, now.blackLabel, "sm")}</span>
      ${it.spent ? `<span class="gb-spent">${COIN_IMG}${coins(it.spent)}</span>` : `<span class="gb-spent"></span>`}`;
    const href = it.kept && it.slabId && (it.state === "hit" || it.state === "stopped" || it.state === "skipped") ? `/grading/${it.slabId}` : "";
    return `<li class="gb-item is-${it.state}">${href ? `<a class="gb-item-hit" href="${href}" data-gd-link aria-label="${esc(label)}">${inner}</a>` : `<div class="gb-item-hit" aria-label="${esc(label)}">${inner}</div>`}</li>`;
  }

  function summaryHTML(b, st) {
    const done = finished(b);
    const share = b.count ? done / b.count : 0;
    const title = st === "live" ? "Regrading" : st === "paused" ? "Paused" : b.hits ? `${whole(b.hits)} of ${whole(b.count)} landed` : "None landed";
    return `<h1 class="page-title" data-gb-title>${esc(title)}</h1>
      <p class="gd-cardline">Target ${esc(targetWord(b.target))}, up to ${whole(b.maxTries)} ${b.maxTries === 1 ? "try" : "tries"} each.</p>
      <div class="gd-auto-meters">
        <div class="gd-auto-meter"><div class="gd-auto-meter-top"><span>Slabs done</span><b>${whole(done)}</b><small>of ${whole(b.count)}</small></div>
          <div class="rt-hp"><em>Done</em><span class="rt-track"><i style="transform:scaleX(${share.toFixed(4)})"></i></span></div></div>
        <div class="gd-auto-meter"><div class="gd-auto-meter-top"><span>Spent</span><b>${COIN_IMG}${coins(b.spent)}</b><small>${whole(b.tries)} ${b.tries === 1 ? "try" : "tries"}${b.maxSpend ? `, limit ${coins(b.maxSpend)}` : ""}</small></div>
          ${b.maxSpend ? `<div class="rt-hp"><em>Left</em><span class="rt-track"><i style="transform:scaleX(${Math.max(0, 1 - b.spent / b.maxSpend).toFixed(4)})"></i></span></div>` : ""}</div>
      </div>
      ${st === "done" && b.reason && b.reason !== "done" ? `<p class="gd-auto-reason">${esc(b.reasonText)}</p>` : ""}
      ${st === "paused" ? `<p class="gd-auto-reason">The page was closed mid-run, so it's waiting. Nothing is charged while it waits.</p>` : ""}`;
  }

  function actionsHTML(st) {
    if (st === "live") return `<button type="button" class="ghost" data-gb-stop ${stopping ? "disabled" : ""}>${stopping ? "Stopping" : "Stop"}</button>`;
    if (st === "paused") return `<button type="button" class="solid rt-go" data-gb-resume>Keep going</button><button type="button" class="ghost" data-gb-stop ${stopping ? "disabled" : ""}>${stopping ? "Stopping" : "Stop here"}</button>`;
    return `<a class="solid rt-go" href="/grading/graded" data-gd-link>See your slabs</a><a class="ghost" href="/grading/auto/bulk" data-gd-link>Regrade more</a>`;
  }

  async function paintRun() {
    if (!bulk || bulk.id !== view.bulkId) {
      h.root.innerHTML = `<div class="gd-page">${h.back("/grading/graded", "Your slabs")}<p class="gd-empty">Loading the run.</p></div>`;
      try {
        const res = await h.api(`/api/grading/auto/bulk?bulk=${view.bulkId}`);
        if (!h.isVisible() || view?.kind !== "run") return;
        bulk = res.bulk;
      } catch (err) {
        if (!h.isVisible() || view?.kind !== "run") return;
        h.root.innerHTML = `<div class="gd-page">${h.back("/grading/graded", "Your slabs")}<p class="gd-empty">${esc(err?.status === 404 ? "That run isn't yours or doesn't exist." : h.errorLine(err))}</p></div>`;
        return;
      }
    }
    const b = bulk;
    await h.ensureSlabCards(b.items.filter((it) => it.cardId).map((it) => ({ cardId: it.cardId })));
    if (!h.isVisible() || view?.kind !== "run" || bulk !== b) return;
    const st = statusOf();
    h.root.innerHTML = `<div class="gd-page gd-auto-page gb-page is-${st}">
      ${h.back("/grading/graded", "Your slabs")}
      <div data-gb-summary>${summaryHTML(b, st)}</div>
      <p class="gd-error" role="alert" ${error ? "" : "hidden"}>${esc(error)}</p>
      <div class="gd-slab-actions gd-auto-actions" data-gb-actions>${actionsHTML(st)}</div>
      <ul class="gb-items" data-gb-items aria-live="polite">${b.items.map(itemRow).join("")}</ul>
      ${h.fine()}
    </div>`;
  }

  /** Fill in what changed without redrawing the page, so the list doesn't jump while it runs. */
  function repaintRun() {
    const b = bulk;
    if (!b) return;
    const st = statusOf();
    const sum = h.root.querySelector("[data-gb-summary]");
    if (sum) sum.innerHTML = summaryHTML(b, st);
    const acts = h.root.querySelector("[data-gb-actions]");
    if (acts) acts.innerHTML = actionsHTML(st);
    const list = h.root.querySelector("[data-gb-items]");
    if (list) {
      const rows = list.children;
      b.items.forEach((it, i) => {
        const html = itemRow(it);
        if (rows[i]?.dataset.html !== html) {
          const tmp = document.createElement("template");
          tmp.innerHTML = html;
          const el = tmp.content.firstElementChild;
          el.dataset.html = html;
          if (rows[i]) rows[i].replaceWith(el);
          else list.append(el);
          if (it.state === "hit") {
            el.classList.add("is-new");
            window.ppSfx?.("gradeMid");
          }
        }
      });
    }
  }

  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  async function startLoop() {
    const token = ++loopToken;
    driving = true;
    error = "";
    let failures = 0;
    const alive = () => token === loopToken && h.isVisible() && view?.kind === "run";
    while (alive() && bulk?.status === "running") {
      let res;
      try {
        res = await h.post("/api/grading/auto/bulk/step", { bulkId: bulk.id });
        failures = 0;
      } catch (err) {
        if (!alive()) return;
        if (!err?.status && ++failures < 4) {
          await wait(600 * failures); // the bulk row knows where it was, so asking again is safe
          continue;
        }
        driving = false;
        error = h.errorLine(err, "The run is paused; nothing was charged for a try that didn't happen.");
        try {
          bulk = (await h.api(`/api/grading/auto/bulk?bulk=${bulk.id}`)).bulk;
        } catch {
          /* keep what we had */
        }
        paint();
        return;
      }
      bulk = res.bulk;
      if (!alive()) return;
      repaintRun();
    }
    if (token !== loopToken) return;
    driving = false;
    stopping = false;
    if (h.isVisible() && view?.kind === "run") {
      repaintRun();
      if (bulk && bulk.status !== "running") h.toast(bulk.hits ? `${whole(bulk.hits)} of ${whole(bulk.count)} landed.` : "Done. None landed this time.");
      h.refresh();
    }
  }

  async function stopBulk() {
    if (!bulk || stopping) return;
    stopping = true;
    loopToken++;
    driving = false;
    repaintRun();
    try {
      bulk = (await h.post("/api/grading/auto/bulk/stop", { bulkId: bulk.id })).bulk;
      error = "";
    } catch (err) {
      error = h.errorLine(err);
    }
    stopping = false;
    if (h.isVisible() && view?.kind === "run") paint();
    h.refresh();
  }

  // ---- Wiring -----------------------------------------------------------------------
  function paint() {
    if (!view) return Promise.resolve();
    return view.kind === "setup" ? paintSetup() : paintRun();
  }

  function show(next) {
    const same = view && next.kind === view.kind && (next.kind !== "run" || next.bulkId === view.bulkId);
    if (!same) {
      error = "";
      if (next.kind === "setup") {
        startId = "";
        pickedFor = -1;
        const pre = Number(new URLSearchParams(location.search).get("slab"));
        if (pre > 0) picked.add(pre);
      } else if (!bulk || bulk.id !== next.bulkId) bulk = null;
    }
    view = next;
  }

  function hide() {
    if (driving && bulk?.status === "running") {
      const id = bulk.id;
      loopToken++;
      driving = false;
      h.post("/api/grading/auto/bulk/stop", { bulkId: id }).then((res) => { bulk = res.bulk; }, () => {});
    }
    view = null;
  }

  const busy = () => driving || (view?.kind === "setup" && starting);

  function click(t) {
    const tb = t.closest("[data-gb-target]");
    if (tb) {
      target = Number(tb.dataset.gbTarget);
      error = "";
      paint().then(() => h.root.querySelector(`[data-gb-target="${target}"]`)?.classList.add("is-pick"));
      return true;
    }
    if (t.closest("[data-gb-all]")) {
      const can = h.slabs().filter(fits);
      picked = new Set(can.slice(0, BULK_MAX).map((s) => Number(s.id)));
      h.root.querySelectorAll("[data-gb-pick]").forEach((box) => { if (!box.disabled) box.checked = picked.has(Number(box.dataset.gbPick)); });
      repaintDock();
      return true;
    }
    if (t.closest("[data-gb-none]")) {
      picked = new Set();
      h.root.querySelectorAll("[data-gb-pick]").forEach((box) => { box.checked = false; });
      repaintDock();
      return true;
    }
    if (t.closest("[data-gb-start]")) {
      begin();
      return true;
    }
    if (t.closest("[data-gb-stop]")) {
      stopBulk();
      return true;
    }
    if (t.closest("[data-gb-resume]")) {
      startLoop();
      repaintRun();
      return true;
    }
    return false;
  }

  function input(t) {
    if (t.matches?.("[data-gb-pick]")) {
      const id = Number(t.dataset.gbPick);
      if (t.checked) {
        if (picked.size >= BULK_MAX) {
          t.checked = false;
          h.toast(`Up to ${BULK_MAX} slabs at a time.`);
          return true;
        }
        picked.add(id);
      } else picked.delete(id);
    } else if (t.matches?.("[data-gb-tries]")) maxTries = t.value;
    else if (t.matches?.("[data-gb-spend]")) maxSpend = t.value;
    else return false;
    repaintDock();
    return true;
  }

  return { show, hide, paint, click, input, busy };
}
