/* Bulk grading: tick a pile of raw cards (or all of them), set a spending limit if
   you like, and send them in at once. Each card is an ordinary submission on the
   Worker (POST /api/grading/submit/bulk, worker/grading.js): same fee, same odds,
   same one roll, one slab each. Nothing plays back card by card: each answer from
   the server fills in the results, so they show as fast as the lab can grade.

     /grading/bulk   pick the cards and the limit, then the results on the same page

   The page sends the list in chunks; leaving the page stops it after the chunk in
   flight, and every slab already made stays in Your slabs.
   Made by initGrading (js/grading-page.js), which hands over its helpers. */
import { GRADE_WORDS, BLACK_LABEL, GRADING_LIMITS, gradingFee } from "./grading-rules.js";
import { uuid, slabTileHTML } from "./casino-kit.js";
import { esc, coins } from "./battle-kit.js";
import { smallSrc } from "./thumbs.js";
import { COIN_I as COIN_IMG } from "./money.js?v=4";

export const BULK_SEND_MAX = 100; // worker/grading.js BULK_SEND_MAX
const STEP = 20; // worker/grading.js BULK_SEND_STEP
const PAGE = 60;
const whole = (n) => Number(n).toLocaleString("en-US");
const money2 = (n) => Math.round(Number(n) * 100) / 100;
const plural = (n, one, many) => `${whole(n)} ${n === 1 ? one : many}`;

export function initBulkSend(h) {
  // h: { root, post, isVisible, loadEntries, slabCount, lock, gateNotice, gradePlate, back, coinTag, coinsNow, fine,
  //      confirmSheet, toast, errorLine, refresh }
  let view = null; // { kind: "setup" } | { kind: "run" }
  let entries = null; // [{ key, id, reverse, have, card, set, fee, value }]
  let picked = new Map(); // key -> copies
  let query = "";
  let sort = "value";
  let sparesOnly = false;
  let shown = PAGE;
  let maxSpend = "";
  let error = "";
  let run = null; // { id, items, results, spent, done, stop, live, limit }
  let loopToken = 0;

  const room = () => Math.max(0, GRADING_LIMITS.maxSlabs - h.slabCount());
  const free = (e) => (sparesOnly ? Math.max(0, e.have - 1) : e.have);
  const pickedCount = () => [...picked.values()].reduce((n, q) => n + q, 0);
  const byKey = (key) => entries?.find((e) => e.key === key) || null;
  const pickedItems = () => {
    const out = [];
    for (const [key, qty] of picked) {
      const e = byKey(key);
      if (!e) continue;
      for (let i = 0; i < qty; i++) out.push(e);
    }
    return out;
  };

  async function loadEntries() {
    const raw = await h.loadEntries();
    const out = [];
    for (const e of raw) {
      const plainHave = Math.max(0, e.owned - e.reverse);
      const base = { id: e.id, card: e.card, set: e.set, fee: gradingFee(e.card), value: e.value };
      if (plainHave > 0) out.push({ ...base, key: `${e.id}|0`, reverse: false, have: plainHave });
      if (e.reverse > 0) out.push({ ...base, key: `${e.id}|1`, reverse: true, have: e.reverse });
    }
    return out;
  }

  function list() {
    const q = query.trim().toLowerCase();
    let out = (entries || []).filter((e) => free(e) > 0);
    if (q) out = out.filter((e) => e.card.name.toLowerCase().includes(q) || String(e.card.number).toLowerCase() === q || e.set.name.toLowerCase().includes(q));
    return out.sort(sort === "name" ? (a, b) => a.card.name.localeCompare(b.card.name) || a.reverse - b.reverse : (a, b) => b.value - a.value || a.card.name.localeCompare(b.card.name));
  }

  // ---- Setup ----------------------------------------------------------------------
  function sums() {
    const items = pickedItems();
    const fees = money2(items.reduce((n, e) => n + e.fee, 0));
    const spend = Number(maxSpend) > 0 ? Number(maxSpend) : Infinity;
    return { count: items.length, fees, worst: Math.min(fees, spend) };
  }

  function figsHTML() {
    const { count, fees, worst } = sums();
    const balance = h.coinsNow();
    return `<dl class="rt-box gd-figs gb-figs" data-bs-figs>
      <div><dt>Picked</dt><dd><b>${whole(count)}</b><small>${count === 1 ? "card" : "cards"}, room for ${whole(room())}</small></dd></div>
      <div><dt>Fees</dt><dd><b>${COIN_IMG}${coins(worst)}</b><small>${worst < fees ? `your limit, of ${coins(fees)}` : "in all"}</small></dd></div>
      <div class="${count && balance + 1e-9 < worst ? "is-short" : ""}"><dt>You have</dt><dd><b>${COIN_IMG}${coins(balance)}</b><small>${count && balance + 1e-9 < worst ? `${coins(money2(worst - balance))} short` : `${coins(money2(Math.max(0, balance - worst)))} after`}</small></dd></div>
    </dl>`;
  }

  const startWords = () => {
    const n = pickedCount();
    return n ? `Grade ${plural(n, "card", "cards")}` : "Pick some cards";
  };
  const canStart = () => {
    const n = pickedCount();
    if (!n || run?.live || h.lock()) return false;
    const cheapest = Math.min(...pickedItems().map((e) => e.fee));
    return h.coinsNow() + 1e-9 >= cheapest;
  };

  function rowHTML(e) {
    const qty = picked.get(e.key) || 0;
    const on = qty > 0;
    const max = free(e);
    return `<li class="gb-pick bs-pick${on ? " is-on" : ""}" data-bs-row="${esc(e.key)}">
      <label class="gb-pick-hit">
        <input type="checkbox" data-bs-pick="${esc(e.key)}" ${on ? "checked" : ""} />
        <span class="gb-box" aria-hidden="true"></span>
        <span class="bs-thumb" aria-hidden="true"><img src="${esc(smallSrc(e.card))}" alt="" loading="lazy" decoding="async" /></span>
        <span class="gb-name"><b>${esc(e.card.name)}</b><small>${esc(e.set.name)}${e.reverse ? ", reverse holo" : ""}</small><small>${COIN_IMG}${coins(e.fee)} each</small></span>
      </label>
      ${
        max > 1
          ? `<span class="bs-qty" role="group" aria-label="Copies of ${esc(e.card.name)}">
              <button type="button" class="bs-step" data-bs-step="${esc(e.key)}:-1" aria-label="One fewer" ${qty > 0 ? "" : "disabled"}>−</button>
              <b class="bs-count">${qty}<small>of ${whole(max)}</small></b>
              <button type="button" class="bs-step" data-bs-step="${esc(e.key)}:1" aria-label="One more" ${qty < max ? "" : "disabled"}>+</button>
            </span>`
          : `<span class="bs-qty is-one"><b class="bs-count">${qty}<small>of 1</small></b></span>`
      }
    </li>`;
  }

  function paintList() {
    const ul = h.root.querySelector("[data-bs-list]");
    if (!ul) return;
    if (!entries) {
      ul.innerHTML = `<li class="gd-empty">Loading your cards.</li>`;
      return;
    }
    const all = list();
    const page = all.slice(0, shown);
    ul.innerHTML = all.length
      ? page.map(rowHTML).join("") + (all.length > page.length ? `<li class="bs-more-row"><button class="gd-more ghost" type="button" data-bs-more>Show ${Math.min(PAGE, all.length - page.length)} more of ${whole(all.length - page.length)}</button></li>` : "")
      : `<li class="gd-empty">${query ? "No card matches that." : sparesOnly ? "No spares yet. Every card you own is your only copy." : "No raw cards yet. Rip a pack first."}</li>`;
    const all2 = h.root.querySelector("[data-bs-all]");
    if (all2) {
      all2.disabled = !all.length;
      all2.textContent = query ? "Pick these" : "Pick the top cards";
    }
  }

  function repaintDock() {
    const wrap = h.root.querySelector("[data-bs-figs-wrap]");
    if (wrap) wrap.innerHTML = figsHTML();
    h.root.querySelectorAll("[data-bs-start]").forEach((go) => {
      go.disabled = !canStart();
      go.textContent = startWords();
    });
    const bar = h.root.querySelector("[data-bs-gobar]");
    if (bar) bar.hidden = !pickedCount();
    const gc = h.root.querySelector("[data-bs-gocount]");
    if (gc) gc.innerHTML = `${COIN_IMG}${coins(sums().worst)}`;
    const none = h.root.querySelector("[data-bs-none]");
    if (none) none.disabled = !picked.size;
  }

  function repaintRow(key) {
    const row = h.root.querySelector(`[data-bs-row="${CSS.escape(key)}"]`);
    const e = byKey(key);
    if (!row || !e) return;
    const tmp = document.createElement("template");
    tmp.innerHTML = rowHTML(e);
    row.replaceWith(tmp.content.firstElementChild);
  }

  async function paintSetup() {
    h.root.innerHTML = `<div class="gd-page gd-auto-page gb-page bs-page">
      ${h.back("/grading", "Grading")}
      <header class="gd-head"><h1 class="page-title">Bulk grading</h1></header>
      <p class="gd-lede">Tick the cards you want slabbed and send them in together. Every card is graded on the spot, one roll each, and the results come back at once.</p>
      ${h.gateNotice()}
      <section class="rt-box gd-autobox" aria-labelledby="bs-t">
        <div class="gd-box-head"><h2 id="bs-t">Stop when the fees reach</h2><span>optional</span></div>
        <div class="gd-auto-stops bs-stops">
          <label class="gd-auto-field"><span>Spend at most, in all</span><span class="gd-auto-input">${COIN_IMG}<input type="number" inputmode="decimal" min="1" step="any" placeholder="No limit" value="${esc(maxSpend)}" data-bs-spend></span></label>
        </div>
      </section>
      <div class="gb-dock">
        <div data-bs-figs-wrap>${figsHTML()}</div>
        <p class="gd-error" role="alert" ${error ? "" : "hidden"}>${esc(error)}</p>
        <div class="gd-send-go"><button type="button" class="solid rt-go gd-send-btn" data-bs-start ${canStart() ? "" : "disabled"}>${startWords()}</button></div>
      </div>
      <div class="gb-list-head">
        <h2 class="gd-h">Your cards</h2>
        <span class="gd-words" role="group" aria-label="Pick">
          <button type="button" class="rt-word" data-bs-all>Pick the top cards</button>
          <button type="button" class="rt-word" data-bs-none ${picked.size ? "" : "disabled"}>Clear</button>
        </span>
      </div>
      <div class="gd-pick-tools bs-tools">
        <label class="gd-search"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/></svg><input type="search" inputmode="search" placeholder="Search your cards" aria-label="Search your cards" autocomplete="off" enterkeyhint="search" value="${esc(query)}" data-bs-search /></label>
        <span class="gd-words" role="group" aria-label="Sort and filter">
          <button type="button" data-bs-sort="value" class="rt-word ${sort === "value" ? "on" : ""}" aria-pressed="${sort === "value"}">Highest value</button>
          <button type="button" data-bs-sort="name" class="rt-word ${sort === "name" ? "on" : ""}" aria-pressed="${sort === "name"}">Name</button>
          <button type="button" data-bs-spares class="rt-word ${sparesOnly ? "on" : ""}" aria-pressed="${sparesOnly}">Spares only</button>
        </span>
      </div>
      <ul class="gb-picks bs-picks" data-bs-list></ul>
      <div class="bs-gobar" data-bs-gobar ${pickedCount() ? "" : "hidden"}><span data-bs-gocount>${COIN_IMG}${coins(sums().worst)}</span><button type="button" class="solid rt-go" data-bs-start ${canStart() ? "" : "disabled"}>${startWords()}</button></div>
      <p class="gd-policy">Each card costs its usual fee and gets the usual odds for its set, one roll, no rerolls. "Spares only" keeps one copy of every card raw. A card with its pocket in a binder can be graded; the slab keeps the pocket. If you run out of coins or slab room, the rest stay raw.</p>
      ${h.fine()}
    </div>`;
    paintList();
    if (!entries) {
      const got = await loadEntries();
      if (!h.isVisible() || view?.kind !== "setup") return;
      entries = got;
      for (const [key, qty] of [...picked]) {
        const e = byKey(key);
        if (!e) picked.delete(key);
        else picked.set(key, Math.min(qty, free(e)));
      }
      paintList();
      repaintDock();
    }
  }

  function setQty(key, qty) {
    const e = byKey(key);
    if (!e) return;
    const next = Math.max(0, Math.min(free(e), qty));
    const others = pickedCount() - (picked.get(key) || 0);
    const cap = Math.min(BULK_SEND_MAX, room());
    if (others + next > cap) {
      h.toast(room() < BULK_SEND_MAX ? `You have room for ${plural(room(), "more slab", "more slabs")}.` : `Up to ${BULK_SEND_MAX} cards at a time.`);
      const fit = Math.max(0, cap - others);
      if (fit < 1) picked.delete(key);
      else picked.set(key, fit);
    } else if (next) picked.set(key, next);
    else picked.delete(key);
    repaintRow(key);
    repaintDock();
  }

  function pickTop() {
    const cap = Math.min(BULK_SEND_MAX, room());
    picked = new Map();
    let n = 0;
    for (const e of list()) {
      if (n >= cap) break;
      const q = Math.min(free(e), cap - n);
      if (q > 0) {
        picked.set(e.key, q);
        n += q;
      }
    }
    if (!cap) h.toast("You have no slab room left. Crack or sell a slab first.");
    paintList();
    repaintDock();
  }

  async function begin() {
    if (!canStart()) return;
    const items = pickedItems();
    const spend = maxSpend === "" ? null : Number(maxSpend);
    if (spend != null && !(spend > 0)) {
      error = "Set a spending limit above zero, or leave it empty.";
      return paint();
    }
    const { worst } = sums();
    const ok = await h.confirmSheet({
      title: `Grade ${plural(items.length, "card", "cards")}?`,
      body: `They come out of your collection and back as slabs straight away. This spends up to ${h.coinTag(worst)} in fees, which aren't refunded. You can crack any slab later to get the raw card back.`,
      confirm: "Send them in",
      cancel: "Not yet",
    });
    if (!ok || !h.isVisible() || view?.kind !== "setup") return;
    error = "";
    run = {
      id: uuid(),
      items: items.map((e) => ({ cardId: e.id, reverse: e.reverse, name: e.card.name, set: e.set.name, number: e.card.number ? `No. ${e.card.number}` : "", small: smallSrc(e.card), raw: e.value, fee: e.fee })),
      results: [],
      spent: 0,
      stop: "",
      live: true,
      limit: spend,
    };
    picked = new Map();
    entries = null; // the collection changes; read it again next time
    view = { kind: "run" };
    paint();
    drive();
  }

  // ---- The run ----------------------------------------------------------------------
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  async function drive() {
    const token = ++loopToken;
    const r = run;
    const alive = () => token === loopToken && h.isVisible() && view?.kind === "run" && run === r;
    let failures = 0;
    while (alive() && r.results.length < r.items.length && !r.stop) {
      const from = r.results.length;
      const chunk = r.items.slice(from, from + STEP);
      let res;
      try {
        res = await h.post("/api/grading/submit/bulk", {
          items: chunk.map((it) => ({ cardId: it.cardId, reverse: it.reverse })),
          requestId: r.id,
          from,
          maxSpend: r.limit == null ? null : Math.max(0, money2(r.limit - r.spent)),
        });
        failures = 0;
      } catch (err) {
        if (!alive()) return;
        if (!err?.status && ++failures < 4) {
          await wait(600 * failures); // each card has its own request id, so asking again never grades twice
          continue;
        }
        r.live = false;
        error = h.errorLine(err, "The rest weren't sent and nothing was charged for them.");
        paint();
        h.refresh();
        return;
      }
      for (const x of res.results || []) {
        r.results[x.i] = x;
        if (x.slab) r.spent = money2(r.spent + (Number(x.slab.fee) || 0));
      }
      if (res.stop) r.stop = res.stop;
      if (!alive()) return;
      repaintRun();
    }
    if (token !== loopToken || run !== r) return;
    r.live = false;
    if (h.isVisible() && view?.kind === "run") {
      repaintRun();
      const graded = r.results.filter((x) => x?.slab).length;
      h.toast(graded ? `${plural(graded, "card", "cards")} graded.` : "Nothing was graded.");
    }
    h.refresh();
  }

  function tally(r) {
    const slabs = r.results.filter((x) => x?.slab).map((x) => x.slab);
    const black = slabs.filter((s) => s.blackLabel).length;
    const count = (g) => slabs.filter((s) => s.grade === g && !s.blackLabel).length;
    const worth = money2(slabs.reduce((n, s) => n + (Number(s.value) || 0), 0));
    const raw = money2(r.results.reduce((n, x, i) => n + (x?.slab ? Number(r.items[i].raw) || 0 : 0), 0));
    return { slabs, black, tens: count(10), nines: count(9), eights: count(8), rest: slabs.filter((s) => s.grade <= 7).length, worth, raw };
  }

  function summaryHTML(r) {
    const done = r.results.filter(Boolean).length;
    const t = tally(r);
    const title = r.live ? "Grading" : t.slabs.length ? `${plural(t.slabs.length, "card", "cards")} graded` : "Nothing graded";
    const share = r.items.length ? done / r.items.length : 0;
    const skipped = r.results.filter((x) => x?.skip).length;
    const why = r.stop === "coins" ? "You ran out of coins, so the rest stayed raw." : r.stop === "cap" ? `You reached ${GRADING_LIMITS.maxSlabs} slabs, so the rest stayed raw.` : "";
    return `<h1 class="page-title">${esc(title)}</h1>
      <div class="gd-auto-meters">
        <div class="gd-auto-meter"><div class="gd-auto-meter-top"><span>Cards done</span><b>${whole(done)}</b><small>of ${whole(r.items.length)}</small></div>
          <div class="rt-hp"><em>Done</em><span class="rt-track"><i style="transform:scaleX(${share.toFixed(4)})"></i></span></div></div>
        <div class="gd-auto-meter"><div class="gd-auto-meter-top"><span>Fees paid</span><b>${COIN_IMG}${coins(r.spent)}</b><small>${r.limit ? `limit ${coins(r.limit)}` : ""}${skipped ? `${r.limit ? ", " : ""}${whole(skipped)} skipped` : ""}</small></div>
          ${r.limit ? `<div class="rt-hp"><em>Left</em><span class="rt-track"><i style="transform:scaleX(${Math.max(0, 1 - r.spent / r.limit).toFixed(4)})"></i></span></div>` : ""}</div>
      </div>
      <dl class="bs-tally" aria-label="Grades">
        <div class="is-black"><dt>${h.gradePlate(10, true, "xs")}</dt><dd>${whole(t.black)}</dd></div>
        <div><dt>${h.gradePlate(10, false, "xs")}</dt><dd>${whole(t.tens)}</dd></div>
        <div><dt>${h.gradePlate(9, false, "xs")}</dt><dd>${whole(t.nines)}</dd></div>
        <div><dt>${h.gradePlate(8, false, "xs")}</dt><dd>${whole(t.eights)}</dd></div>
        <div><dt><span class="bs-low">7 or under</span></dt><dd>${whole(t.rest)}</dd></div>
      </dl>
      ${t.slabs.length ? `<p class="gd-auto-reason${t.worth >= t.raw + r.spent ? " is-hit" : ""}">The slabs are worth ${h.coinTag(t.worth)} together. Raw, those cards were ${h.coinTag(t.raw)}, and the fees were ${h.coinTag(r.spent)}.</p>` : ""}
      ${why && !r.live ? `<p class="gd-auto-reason">${esc(why)}</p>` : ""}`;
  }

  function outcome(x) {
    if (!x) return `<span class="gb-out">Waiting</span>`;
    if (x.skip) return `<span class="gb-out">Skipped. ${esc(x.reasonText || "")}</span>`;
    const s = x.slab;
    return `<span class="gb-out is-hit">Worth ${COIN_IMG}${coins(s.value || 0)}</span>`;
  }

  function itemRow(it, i) {
    const x = run.results[i];
    const s = x?.slab;
    const thumb = s ? slabTileHTML({ grade: s.grade, blackLabel: s.blackLabel, small: it.small }, "mini") : `<span class="bs-thumb"><img src="${esc(it.small)}" alt="" loading="lazy" decoding="async" /></span>`;
    const inner = `<span class="gb-thumb" aria-hidden="true">${thumb}</span>
      <span class="gb-name"><b>${esc(it.name)}</b><small class="bs-line">${esc(it.set)}${it.number ? `, ${esc(it.number)}` : ""}${it.reverse ? ", reverse holo" : ""}</small>${outcome(x)}</span>
      <span class="gb-grades">${s ? h.gradePlate(s.grade, s.blackLabel, "sm") : ""}</span>
      <span class="gb-spent">${s ? `${COIN_IMG}${coins(s.fee)}` : ""}</span>`;
    const label = `${it.name}${s ? `, graded ${s.blackLabel ? BLACK_LABEL.word : `${s.grade} ${GRADE_WORDS[s.grade] || ""}`}` : ""}`;
    const state = !x ? "waiting" : x.skip ? "skipped" : s.grade >= 10 ? "hit is-ten" : "hit";
    return `<li class="gb-item is-${state}">${s ? `<a class="gb-item-hit" href="/grading/${Number(s.id)}" data-gd-link aria-label="${esc(label)}">${inner}</a>` : `<div class="gb-item-hit">${inner}</div>`}</li>`;
  }

  function actionsHTML(r) {
    if (r.live) return `<button type="button" class="ghost" data-bs-stop>Stop</button>`;
    return `<a class="solid rt-go" href="/grading/graded" data-gd-link>See your slabs</a><button type="button" class="ghost" data-bs-again>Grade more</button>`;
  }

  function paintRun() {
    const r = run;
    h.root.innerHTML = `<div class="gd-page gd-auto-page gb-page bs-page is-run">
      ${h.back("/grading", "Grading")}
      <div data-bs-summary>${summaryHTML(r)}</div>
      <p class="gd-error" role="alert" ${error ? "" : "hidden"}>${esc(error)}</p>
      <div class="gd-slab-actions gd-auto-actions" data-bs-actions>${actionsHTML(r)}</div>
      <ul class="gb-items" data-bs-items aria-live="polite">${r.items.map(itemRow).join("")}</ul>
      ${h.fine()}
    </div>`;
  }

  function repaintRun() {
    const r = run;
    if (!r) return;
    const sum = h.root.querySelector("[data-bs-summary]");
    if (sum) sum.innerHTML = summaryHTML(r);
    const acts = h.root.querySelector("[data-bs-actions]");
    if (acts) acts.innerHTML = actionsHTML(r);
    const ul = h.root.querySelector("[data-bs-items]");
    if (!ul) return;
    r.items.forEach((it, i) => {
      const html = itemRow(it, i);
      const row = ul.children[i];
      if (row?.dataset.html === html) return;
      const tmp = document.createElement("template");
      tmp.innerHTML = html;
      const el = tmp.content.firstElementChild;
      el.dataset.html = html;
      if (r.results[i]?.slab) el.classList.add("is-new");
      if (row) row.replaceWith(el);
      else ul.append(el);
    });
  }

  function stop() {
    if (!run?.live) return;
    loopToken++;
    run.live = false;
    repaintRun();
    h.refresh();
  }

  // ---- Wiring -----------------------------------------------------------------------
  function paint() {
    if (!view) return Promise.resolve();
    if (view.kind === "run" && run) {
      paintRun();
      return Promise.resolve();
    }
    return paintSetup();
  }

  function show() {
    if (!view) {
      error = "";
      shown = PAGE;
    }
    // A finished run stays on screen until "Grade more"; a fresh visit starts at the picker.
    view = run && view?.kind === "run" ? { kind: "run" } : { kind: "setup" };
  }

  function hide() {
    if (run?.live) {
      loopToken++;
      run.live = false;
    }
    if (run && !run.live) run = null;
    view = null;
    entries = null;
  }

  const busy = () => Boolean(run?.live);

  function click(t) {
    const step = t.closest("[data-bs-step]");
    if (step) {
      const at = step.dataset.bsStep.lastIndexOf(":");
      const key = step.dataset.bsStep.slice(0, at);
      setQty(key, (picked.get(key) || 0) + Number(step.dataset.bsStep.slice(at + 1)));
      return true;
    }
    if (t.closest("[data-bs-all]")) {
      pickTop();
      return true;
    }
    if (t.closest("[data-bs-none]")) {
      picked = new Map();
      paintList();
      repaintDock();
      return true;
    }
    const s = t.closest("[data-bs-sort]");
    if (s) {
      sort = s.dataset.bsSort;
      h.root.querySelectorAll("[data-bs-sort]").forEach((b) => { b.classList.toggle("on", b === s); b.setAttribute("aria-pressed", String(b === s)); });
      shown = PAGE;
      paintList();
      return true;
    }
    const sp = t.closest("[data-bs-spares]");
    if (sp) {
      sparesOnly = !sparesOnly;
      sp.classList.toggle("on", sparesOnly);
      sp.setAttribute("aria-pressed", String(sparesOnly));
      for (const [key, qty] of [...picked]) {
        const e = byKey(key);
        const max = e ? free(e) : 0;
        if (max < 1) picked.delete(key);
        else if (qty > max) picked.set(key, max);
      }
      shown = PAGE;
      paintList();
      repaintDock();
      return true;
    }
    if (t.closest("[data-bs-more]")) {
      shown += PAGE;
      paintList();
      return true;
    }
    if (t.closest("[data-bs-start]")) {
      begin();
      return true;
    }
    if (t.closest("[data-bs-stop]")) {
      stop();
      return true;
    }
    if (t.closest("[data-bs-again]")) {
      run = null;
      error = "";
      view = { kind: "setup" };
      paint();
      scrollTo({ top: 0 });
      return true;
    }
    return false;
  }

  function input(t) {
    if (t.matches?.("[data-bs-pick]")) {
      const key = t.dataset.bsPick;
      const now = picked.get(key) || 0;
      if (t.checked && !now) setQty(key, 1);
      else if (!t.checked && now) setQty(key, 0);
      return true;
    }
    if (t.matches?.("[data-bs-spend]")) {
      maxSpend = t.value;
      repaintDock();
      return true;
    }
    if (t.matches?.("[data-bs-search]")) {
      query = t.value;
      shown = PAGE;
      paintList();
      return true;
    }
    return false;
  }

  return { show, hide, paint, click, input, busy };
}
