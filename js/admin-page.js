/* The owner's admin panel (/admin). Only the owner's account ever gets data here: every call goes to /api/admin
   (worker/admin.js), which answers anyone else with a 404, so this page shows nothing to them either.

     /admin              live numbers
     /admin/promos       promo codes: make one, the list
     /admin/promos/<id>  one promo: switch, window, codes, who redeemed, how they stuck around
     /admin/beta         beta invite codes and testers
     /admin/test         test mode (worker/test-mode.js)
     /admin/log          everything done in the panel

   initAdmin(deps) -> { show(path) }
     deps.root, deps.api, deps.esc, deps.toast, deps.navigate(path), deps.isOwner(), deps.reload()
     deps.loadCardIndex()  the site search's card list (js/search.js), for the prize picker
     deps.searchCards(list, query, opts)  js/search-rules.js */
const TABS = [
  ["", "Overview"],
  ["promos", "Promo codes"],
  ["beta", "Beta"],
  ["test", "Test mode"],
  ["log", "Log"],
];
const num = (n) => Number(n || 0).toLocaleString("en-US");
const when = (t) => (t ? new Date(t).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "");
const localInput = (t) => {
  if (!t) return "";
  const d = new Date(t);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};
const fromInput = (v) => (v ? new Date(v).getTime() : null);

const STATE_WORD = { live: "Live", off: "Off", scheduled: "Scheduled", ended: "Ended", "used up": "Used up" };

export function initAdmin(deps) {
  const { root, api, esc } = deps;
  let tab = "";
  let promoId = "";
  let stats = null;
  let promos = null;
  let detail = null;
  let beta = null;
  let tm = null;
  let log = null;
  let catalog = null;
  let made = null;
  let busy = false;
  // The prize being built in the new-promo form.
  const draft = { kind: "typed", cards: [], packs: [], sealed: [], gear: [], editions: [] };
  let cardHits = [];

  const post = (path, body) => api(path, { method: "POST", body: JSON.stringify(body || {}) });
  const fail = (err) => deps.toast?.(err?.message || "That didn't work.");

  // ---- Shell ------------------------------------------------------------------------------------------------------
  function tabs() {
    return `<nav class="ad-tabs" aria-label="Admin">${TABS.map(([key, label]) =>
      `<a class="rt-word${tab === key ? " on" : ""}" href="/admin${key ? `/${key}` : ""}" data-ad-link${tab === key ? ' aria-current="page"' : ""}>${label}</a>`).join("")}</nav>`;
  }
  function paint() {
    if (!deps.isOwner()) {
      root.innerHTML = `<div class="ad-page"><header class="ad-head"><h1 class="page-title">Not found</h1></header>
        <p class="ad-note">There's nothing here. <a class="tlink" href="/home" data-ad-link>Go home</a></p></div>`;
      return;
    }
    const body = tab === "promos" ? (promoId ? promoPage() : promosPage()) : tab === "beta" ? betaPage() : tab === "test" ? testPage() : tab === "log" ? logPage() : overviewPage();
    root.innerHTML = `<div class="ad-page">
      <header class="ad-head"><h1 class="page-title">Admin</h1>${tabs()}</header>
      ${body}</div>`;
  }
  const skel = () => `<div class="rt-skel ad-skel"></div>`;

  // ---- Overview ---------------------------------------------------------------------------------------------------
  function overviewPage() {
    if (!stats) return skel();
    const s = stats;
    const fig = (label, value, sub = "") => `<div class="ad-fig"><dt>${esc(label)}</dt><dd>${value}${sub ? `<small>${sub}</small>` : ""}</dd></div>`;
    return `<section class="ad-sec" aria-labelledby="ad-now"><div class="ad-sec-head"><h2 class="ad-h" id="ad-now">Right now</h2>
        <button class="ghost sm" type="button" data-ad-refresh>Refresh</button></div>
      <dl class="ad-figs">
        ${fig("Online", num(s.online))}
        ${fig("Played in the last hour", num(s.activeHour))}
        ${fig("Played today", num(s.activeDay), `${num(s.activeWeek)} this week`)}
        ${fig("Players", num(s.players), `${num(s.joinedToday)} new today, ${num(s.joinedWeek)} this week`)}
        ${fig("Packs ripped today", num(s.packsDay), `${num(s.rippersDay)} players, ${num(s.packCoinsDay)} coins`)}
        ${fig("Coins held by players", num(s.coins), `${num(s.avgCoins)} on average`)}
        ${fig("Codes redeemed today", num(s.redeemedDay))}
        ${fig("Beta testers", num(s.betaMembers))}
      </dl>
      <p class="ad-note">Test accounts aren't counted. Last 24 hours, as of ${esc(when(s.at))}.</p></section>`;
  }

  // ---- Promo codes ------------------------------------------------------------------------------------------------
  function prizeEditor() {
    const sets = catalog?.sets || [];
    const setOpts = (cur) => sets.map((s) => `<option value="${esc(s.id)}"${s.id === cur ? " selected" : ""}>${esc(s.name)}</option>`).join("");
    const list = (items, render) => (items.length ? `<ul class="ad-picks">${items.map(render).join("")}</ul>` : "");
    const rm = (kind, i) => `<button class="ghost sm" type="button" data-ad-rm="${kind}" data-i="${i}" aria-label="Remove">Remove</button>`;
    return `<fieldset class="ad-prize"><legend class="ad-h3">What it gives</legend>
      <div class="ad-grid">
        <label class="ad-field"><span>Coins</span><input class="ad-input" name="coins" type="number" min="0" step="1" placeholder="0" /></label>
        <label class="ad-field"><span>XP</span><input class="ad-input" name="xp" type="number" min="0" step="1" placeholder="0" /></label>
      </div>
      <div class="ad-part"><h4 class="ad-h4">Cards</h4>
        <label class="ad-field"><span>Find a card</span><input class="ad-input" data-ad-cardq type="search" placeholder="Charizard ex, or 199/165" autocomplete="off" /></label>
        <ul class="ad-hits" data-ad-hits>${cardHits.map((c, i) => `<li><button type="button" class="ad-hit" data-ad-addcard="${i}"><img src="${esc(c.image)}" alt="" loading="lazy" width="36" height="50" />
          <span><b>${esc(c.name)}</b><small>${esc(c.setName)}, ${esc(c.number)}, ${esc(c.rarityLabel)}</small></span></button></li>`).join("")}</ul>
        ${list(draft.cards, (c, i) => `<li class="ad-pick"><span class="ad-pick-name">${esc(c.name)} <small>${esc(c.id)}</small></span>
          <label class="ad-mini"><span>Copies</span><input class="ad-input" type="number" min="1" max="100" value="${c.qty}" data-ad-qty="cards" data-i="${i}" /></label>
          <label class="ad-check"><input type="checkbox" data-ad-rev="${i}"${c.reverse ? " checked" : ""} /> Reverse</label>${rm("cards", i)}</li>`)}
      </div>
      <div class="ad-part"><h4 class="ad-h4">Packs <small>opened for them on the spot</small></h4>
        <div class="ad-add"><select class="ad-input" data-ad-packset>${setOpts(draft.packSet)}</select><input class="ad-input ad-n" type="number" min="1" max="36" value="1" data-ad-packn aria-label="How many packs" />
          <button class="ghost sm" type="button" data-ad-addpack>Add</button></div>
        ${list(draft.packs, (p, i) => `<li class="ad-pick"><span class="ad-pick-name">${p.qty} x ${esc(p.name)}</span>${rm("packs", i)}</li>`)}
      </div>
      <div class="ad-part"><h4 class="ad-h4">Sealed <small>boxes, ETBs, tins, blisters: they go in the player's sealed collection</small></h4>
        <div class="ad-add"><select class="ad-input" data-ad-sealset><option value="">Pick a set</option>${setOpts(draft.sealSet)}</select>
          <select class="ad-input" data-ad-sealprod>${(catalog?.products || []).map((p) => `<option value="${esc(p.id)}">${esc(p.name)} (${num(p.price)})</option>`).join("")}</select>
          <input class="ad-input ad-n" type="number" min="1" max="20" value="1" data-ad-sealn aria-label="How many" />
          <button class="ghost sm" type="button" data-ad-addseal${draft.sealSet ? "" : " disabled"}>Add</button></div>
        ${list(draft.sealed, (s, i) => `<li class="ad-pick"><span class="ad-pick-name">${s.qty} x ${esc(s.name)}</span>${rm("sealed", i)}</li>`)}
      </div>
      <div class="ad-part"><h4 class="ad-h4">Sleeves and coins</h4>
        <div class="ad-add"><select class="ad-input" data-ad-gear>
          <optgroup label="Sleeves">${(catalog?.sleeves || []).map((g) => `<option value="sleeve:${esc(g.id)}">${esc(g.name)}</option>`).join("")}</optgroup>
          <optgroup label="Coins">${(catalog?.coins || []).map((g) => `<option value="coin:${esc(g.id)}">${esc(g.name)}</option>`).join("")}</optgroup></select>
          <button class="ghost sm" type="button" data-ad-addgear>Add</button></div>
        ${list(draft.gear, (g, i) => `<li class="ad-pick"><span class="ad-pick-name">${esc(g.name)}</span>${rm("gear", i)}</li>`)}
      </div>
      <div class="ad-part"><h4 class="ad-h4">Extras</h4>
        <div class="ad-checks">${(catalog?.editions || []).map((e) => `<label class="ad-check"><input type="checkbox" name="edition" value="${esc(e.id)}" /> ${esc(e.name)} binder</label>`).join("")}
        <label class="ad-check"><input type="checkbox" name="beta" /> Beta tester access</label></div>
      </div>
    </fieldset>`;
  }

  function newPromoForm() {
    const k = draft.kind;
    return `<form class="ad-sec ad-new" data-ad-new aria-labelledby="ad-new-h"><h2 class="ad-h" id="ad-new-h">New promo code</h2>
      <label class="ad-field"><span>Name</span><input class="ad-input" name="name" maxlength="60" required placeholder="TikTok ad, Dec 1" /></label>
      <div class="ad-field"><span>Code</span><div class="ad-seg" role="radiogroup" aria-label="Code">
        ${[["typed", "I'll type it"], ["random", "Random"], ["unique", "Many unique codes"]].map(([v, l]) =>
          `<button type="button" class="rt-word${k === v ? " on" : ""}" role="radio" aria-checked="${k === v}" data-ad-kind="${v}">${l}</button>`).join("")}</div></div>
      <div class="ad-grid">
        ${k === "typed" ? `<label class="ad-field"><span>The code</span><input class="ad-input ad-code" name="code" maxlength="32" placeholder="POKEPACK100" autocapitalize="characters" required /></label>` : ""}
        ${k !== "typed" ? `<label class="ad-field"><span>Starts with <small>optional</small></span><input class="ad-input ad-code" name="prefix" maxlength="10" placeholder="TT" autocapitalize="characters" /></label>` : ""}
        ${k === "unique" ? `<label class="ad-field"><span>How many codes</span><input class="ad-input" name="count" type="number" min="1" max="500" value="50" /></label>` : ""}
        ${k !== "unique" ? `<label class="ad-field"><span>Uses</span><select class="ad-input" name="uses">
            <option value="">No limit, once per player</option><option value="1">One time only (first person)</option><option value="n">Up to a number</option></select></label>
          <label class="ad-field" data-ad-maxwrap hidden><span>Max uses</span><input class="ad-input" name="maxUses" type="number" min="1" value="100" /></label>` : ""}
        <label class="ad-field"><span>Starts <small>empty is now</small></span><input class="ad-input" name="startsAt" type="datetime-local" /></label>
        <label class="ad-field"><span>Ends <small>empty is never</small></span><input class="ad-input" name="endsAt" type="datetime-local" /></label>
      </div>
      ${k === "unique" ? `<p class="ad-note">Each code works once. A player can only redeem one code from the batch.</p>` : `<p class="ad-note">Every player can redeem it once.</p>`}
      ${prizeEditor()}
      <label class="ad-check"><input type="checkbox" name="enabled" checked /> Switch it on now</label>
      <button class="solid rt-go" type="submit"${busy ? " disabled" : ""}>Make the code</button>
    </form>`;
  }

  function madeBox() {
    if (!made) return "";
    const link = (c) => `${location.origin}/redeem/${c}`;
    const many = made.codes.length > 1;
    return `<section class="ad-sec ad-made" aria-labelledby="ad-made-h"><h2 class="ad-h" id="ad-made-h">${many ? `${num(made.codes.length)} codes made` : "Code made"}</h2>
      <p class="ad-note">${esc(made.name)}: ${esc(made.summary)}</p>
      ${many ? `<textarea class="ad-input ad-dump" readonly rows="6" aria-label="Codes">${esc(made.codes.join("\n"))}</textarea>`
        : `<p class="ad-big"><code>${esc(made.codes[0])}</code></p><p class="ad-note">Link: <a class="tlink" href="/redeem/${esc(made.codes[0])}">${esc(link(made.codes[0]))}</a></p>`}
      <div class="ad-row-keys"><button class="ghost sm" type="button" data-ad-copy="${esc(made.codes.join("\n"))}">Copy ${many ? "all" : "code"}</button>
        ${many ? `<button class="ghost sm" type="button" data-ad-csv="${esc(made.id)}">Download CSV</button>` : `<button class="ghost sm" type="button" data-ad-copy="${esc(link(made.codes[0]))}">Copy link</button>`}
        <button class="ghost sm" type="button" data-ad-made-close>Done</button></div></section>`;
  }

  function promoRow(p) {
    return `<li><a class="rt-row ad-prow" href="/admin/promos/${esc(p.id)}" data-ad-link>
      <span class="rt-row-lab ad-state" data-state="${esc(p.state)}">${STATE_WORD[p.state] || p.state}</span>
      <span class="rt-row-name">${esc(p.name)}<small>${p.code ? `<code>${esc(p.code)}</code>, ` : `${num(p.codes)} codes, `}${esc(p.summary)}</small></span>
      <span class="rt-row-val">${num(p.uses)}${p.kind === "shared" && p.maxUses != null ? ` / ${num(p.maxUses)}` : p.kind === "unique" ? ` / ${num(p.codes)}` : ""}</span></a></li>`;
  }
  function promosPage() {
    return `${madeBox()}${catalog ? newPromoForm() : skel()}
      <section class="ad-sec" aria-labelledby="ad-list-h"><h2 class="ad-h" id="ad-list-h">Your codes</h2>
      ${!promos ? skel() : promos.length ? `<ul class="ad-rows">${promos.map(promoRow).join("")}</ul>` : `<p class="ad-note">No promo codes yet.</p>`}</section>`;
  }

  function promoPage() {
    if (!detail || detail.promo.id !== promoId) return skel();
    const { promo: p, codes, log: rows, stats: st } = detail;
    const pct = (n) => (st.redeemed ? `${Math.round((n / st.redeemed) * 100)}%` : "0%");
    return `<p class="ad-back"><a class="tlink" href="/admin/promos" data-ad-link>All promo codes</a></p>
      <section class="ad-sec" aria-labelledby="ad-p-h"><div class="ad-sec-head"><h2 class="ad-h" id="ad-p-h">${esc(p.name)}</h2>
        <span class="rt-row-lab ad-state" data-state="${esc(p.state)}">${STATE_WORD[p.state] || p.state}</span></div>
        <p class="ad-note">${esc(p.summary)}</p>
        <form class="ad-grid ad-edit" data-ad-edit>
          <label class="ad-field"><span>Switch</span><select class="ad-input" name="enabled"><option value="1"${p.enabled ? " selected" : ""}>On</option><option value="0"${p.enabled ? "" : " selected"}>Off</option></select></label>
          <label class="ad-field"><span>Starts</span><input class="ad-input" name="startsAt" type="datetime-local" value="${esc(localInput(p.startsAt))}" /></label>
          <label class="ad-field"><span>Ends</span><input class="ad-input" name="endsAt" type="datetime-local" value="${esc(localInput(p.endsAt))}" /></label>
          ${p.kind === "shared" ? `<label class="ad-field"><span>Max uses <small>empty is no limit</small></span><input class="ad-input" name="maxUses" type="number" min="1" value="${p.maxUses ?? ""}" /></label>` : ""}
          <button class="solid" type="submit"${busy ? " disabled" : ""}>Save</button>
        </form></section>
      <section class="ad-sec" aria-labelledby="ad-st-h"><h2 class="ad-h" id="ad-st-h">How it did</h2>
        <dl class="ad-figs">
          <div class="ad-fig"><dt>Redeemed</dt><dd>${num(st.redeemed)}</dd></div>
          <div class="ad-fig"><dt>New players</dt><dd>${num(st.newPlayers)}<small>${pct(st.newPlayers)}, joined the day they redeemed</small></dd></div>
          <div class="ad-fig"><dt>Came back</dt><dd>${num(st.cameBack)}<small>${pct(st.cameBack)}, played a day or more later</small></dd></div>
          <div class="ad-fig"><dt>Played this week</dt><dd>${num(st.activeWeek)}<small>${pct(st.activeWeek)}</small></dd></div>
        </dl></section>
      <section class="ad-sec" aria-labelledby="ad-c-h"><div class="ad-sec-head"><h2 class="ad-h" id="ad-c-h">${codes.length === 1 ? "Code" : `${num(codes.length)} codes`}</h2>
        <span class="ad-row-keys"><button class="ghost sm" type="button" data-ad-copy="${esc(codes.map((c) => c.code).join("\n"))}">Copy</button>
        <button class="ghost sm" type="button" data-ad-csv="${esc(p.id)}">CSV</button></span></div>
        <ul class="ad-rows ad-codes">${codes.slice(0, 300).map((c) => `<li class="rt-row${c.off ? " is-off" : ""}"><span class="rt-row-lab">${num(c.uses)}${c.maxUses != null ? `/${num(c.maxUses)}` : ""}</span>
          <span class="rt-row-name"><code>${esc(c.code)}</code>${c.off ? "<small>Turned off</small>" : ""}</span>
          <span class="rt-row-val"><button class="ghost sm" type="button" data-ad-codeoff="${esc(c.code)}" data-off="${c.off ? "0" : "1"}">${c.off ? "Turn on" : "Turn off"}</button></span></li>`).join("")}</ul>
        ${codes.length > 300 ? `<p class="ad-note">Showing 300. The CSV has them all.</p>` : ""}</section>
      <section class="ad-sec" aria-labelledby="ad-l-h"><h2 class="ad-h" id="ad-l-h">Who redeemed</h2>
        ${rows.length ? `<ul class="ad-rows">${rows.map((r) => `<li class="rt-row"><span class="rt-row-lab">${esc(when(r.at))}</span>
          <span class="rt-row-name">${r.handle ? `<a class="tlink" href="/u/${esc(r.handle)}" data-ad-link>@${esc(r.handle)}</a>` : "Deleted account"}<small><code>${esc(r.code)}</code>${r.test ? ", test mode" : ""}${r.status !== "done" ? ", a pack didn't open" : ""}</small></span></li>`).join("")}</ul>` : `<p class="ad-note">Nobody yet.</p>`}</section>`;
  }

  // ---- Beta --------------------------------------------------------------------------------------------------------
  function betaPage() {
    if (!beta) return skel();
    const open = beta.codes.filter((c) => !c.off && c.uses < c.maxUses);
    return `<form class="ad-sec ad-grid" data-ad-beta aria-labelledby="ad-b-h"><h2 class="ad-h ad-wide" id="ad-b-h">Make invite codes</h2>
        <label class="ad-field"><span>Codes</span><input class="ad-input" name="count" type="number" min="1" max="50" value="1" /></label>
        <label class="ad-field"><span>Uses each</span><input class="ad-input" name="uses" type="number" min="1" max="500" value="1" /></label>
        <label class="ad-field ad-wide"><span>Note</span><input class="ad-input" name="note" maxlength="60" placeholder="Who it's for" /></label>
        <button class="solid" type="submit"${busy ? " disabled" : ""}>Make codes</button></form>
      <section class="ad-sec" aria-labelledby="ad-bc-h"><div class="ad-sec-head"><h2 class="ad-h" id="ad-bc-h">Codes</h2>
        ${open.length ? `<button class="ghost sm" type="button" data-ad-copy="${esc(open.map((c) => c.code).join("\n"))}">Copy the ${num(open.length)} unused</button>` : ""}</div>
        <ul class="ad-rows ad-codes">${beta.codes.map((c) => `<li class="rt-row${c.off ? " is-off" : ""}"><span class="rt-row-lab">${c.uses}/${c.maxUses}</span>
          <span class="rt-row-name"><code>${esc(c.code)}</code><small>${c.off ? "Turned off" : c.uses >= c.maxUses ? "Used up" : `${c.maxUses - c.uses} left`}${c.note ? `, ${esc(c.note)}` : ""}</small></span>
          <span class="rt-row-val">${c.off ? "" : `<button class="ghost sm" type="button" data-ad-copy="${esc(c.code)}">Copy</button><button class="ghost sm" type="button" data-ad-betaoff="${esc(c.code)}">Turn off</button>`}</span></li>`).join("")}</ul></section>
      <section class="ad-sec" aria-labelledby="ad-bm-h"><h2 class="ad-h" id="ad-bm-h">Testers <small>${num(beta.members.filter((m) => m.active).length)}</small></h2>
        <ul class="ad-rows">${beta.members.map((m) => `<li class="rt-row${m.active ? "" : " is-off"}"><span class="rt-row-lab">${esc(when(m.joinedAt))}</span>
          <span class="rt-row-name"><a class="tlink" href="/u/${esc(m.handle)}" data-ad-link>@${esc(m.handle)}</a><small>${esc(m.code || "")}</small></span>
          <span class="rt-row-val">${m.active && m.code !== "OWNER" ? `<button class="ghost sm" type="button" data-ad-unbeta="${esc(m.handle)}">Remove</button>` : ""}</span></li>`).join("")}</ul></section>`;
  }

  // ---- Test mode ---------------------------------------------------------------------------------------------------
  function testPage() {
    if (!tm) return skel();
    const opt = (list, labels, cur) => list.map((v) => `<option value="${v}"${v === cur ? " selected" : ""}>${esc(labels[v] || v)}</option>`).join("");
    return `<section class="ad-sec" aria-labelledby="ad-t-h"><h2 class="ad-h" id="ad-t-h">Test mode</h2>
      <p class="ad-note">When it's on you play on a separate test account that looks like yours, with test coins. Nothing you do there reaches your real account, Live rips, rankings, the Discord feed or other players. Trades, jackpots, battles and flips against players are off while it's on.</p>
      <form class="ad-grid" data-ad-test>
        <label class="ad-field"><span>Test mode</span><select class="ad-input" name="enabled">${opt(["off", "on"], { off: "Off", on: "On" }, tm.enabled ? "on" : "off")}</select></label>
        <label class="ad-field"><span>Casino</span><select class="ad-input" name="casino">${opt(tm.modes.casino, { fair: "Normal odds", win: "Always win", lose: "Always lose" }, tm.casino)}</select></label>
        <label class="ad-field"><span>Packs</span><select class="ad-input" name="packs">${opt(tm.modes.packs, { fair: "Normal odds", lucky: "Lucky (best of 25)", huge: "Huge (best of 250)" }, tm.packs)}</select></label>
        <button class="solid" type="submit"${busy ? " disabled" : ""}>Save</button></form>
      <form class="ad-grid ad-reset" data-ad-test-reset>
        <label class="ad-field"><span>Test coins</span><input class="ad-input" name="coins" type="number" min="0" max="1000000000" step="1" value="${esc(tm.defaultCoins)}" /></label>
        <button class="ghost" type="submit"${busy ? " disabled" : ""}>Start over</button>
        <p class="ad-note ad-wide">${tm.coins == null ? "No test account yet. Saving with test mode on makes one." : `Test account balance: ${esc(num(tm.coins))} coins. Start over copies your real account again with this many test coins.`}</p></form></section>`;
  }

  // ---- Log ---------------------------------------------------------------------------------------------------------
  const ACTION_WORDS = {
    "beta.reset": "Turned off the old beta codes and made new ones", "beta.codes.make": "Made beta codes", "beta.codes.off": "Turned off a beta code",
    "beta.member.remove": "Took the beta away", "promo.create": "Made a promo", "promo.update": "Changed a promo", "promo.code.off": "Turned off a promo code",
    "promo.code.on": "Turned a promo code back on",
  };
  function detailText(d) {
    if (!d) return "";
    if (Array.isArray(d.turnedOff)) return `${d.turnedOff.length ? d.turnedOff.join(", ") : "none were out"}; ${d.made} new`;
    if (d.rewards) return `${d.codes} code${d.codes === 1 ? "" : "s"}${d.first ? ` (${d.first}${d.codes > 1 ? ", ..." : ""})` : ""}: ${d.rewards}`;
    if (d.made) return d.made.join(", ");
    if (d.enabled) return d.enabled[0] === d.enabled[1] ? "" : d.enabled[1] ? "switched on" : "switched off";
    return "";
  }
  function logPage() {
    if (!log) return skel();
    return `<section class="ad-sec" aria-labelledby="ad-log-h"><h2 class="ad-h" id="ad-log-h">Everything done here</h2>
      ${log.length ? `<ul class="ad-rows">${log.map((r) => `<li class="rt-row"><span class="rt-row-lab">${esc(when(r.at))}</span>
        <span class="rt-row-name">${esc(ACTION_WORDS[r.action] || r.action)}${r.target ? `: ${esc(r.target)}` : ""}<small>@${esc(r.actor || "")}${detailText(r.detail) ? `, ${esc(detailText(r.detail))}` : ""}</small></span></li>`).join("")}</ul>` : `<p class="ad-note">Nothing yet.</p>`}</section>`;
  }

  // ---- Loading -----------------------------------------------------------------------------------------------------
  async function load() {
    try {
      if (tab === "") stats = (await api("/api/admin/stats")).stats;
      else if (tab === "promos" && promoId) detail = await api(`/api/admin/promos/${promoId}`);
      else if (tab === "promos") {
        const [list, cat] = await Promise.all([api("/api/admin/promos"), catalog ? null : api(`/api/admin/catalog`)]);
        promos = list.promos;
        if (cat) catalog = cat;
      } else if (tab === "beta") beta = await api("/api/admin/beta");
      else if (tab === "test") tm = await api("/api/test-mode");
      else if (tab === "log") log = (await api("/api/admin/audit")).log;
    } catch (err) {
      if (err?.status === 404) { deps.isOwner = () => false; }
      else fail(err);
    }
    paint();
  }

  // Keep what's typed in the new-promo form when a picker repaints it.
  function keepForm() {
    const f = root.querySelector("[data-ad-new]");
    if (!f) return null;
    const vals = {};
    for (const el of f.elements) {
      if (!el.name) continue;
      if (el.type === "checkbox") (vals[el.name] ||= []).push(el.checked ? el.value || "on" : null);
      else vals[el.name] = el.value;
    }
    return vals;
  }
  function restoreForm(vals) {
    const f = root.querySelector("[data-ad-new]");
    if (!f || !vals) return;
    const seen = {};
    for (const el of f.elements) {
      if (!el.name || !(el.name in vals)) continue;
      if (el.type === "checkbox") { const i = (seen[el.name] = (seen[el.name] ?? -1) + 1); el.checked = Boolean(vals[el.name][i]); }
      else el.value = vals[el.name];
    }
    const uses = f.elements.uses;
    const wrap = f.querySelector("[data-ad-maxwrap]");
    if (uses && wrap) wrap.hidden = uses.value !== "n";
  }
  function repaintForm() {
    const vals = keepForm();
    const q = root.querySelector("[data-ad-cardq]")?.value || "";
    const y = window.scrollY;
    paint();
    restoreForm(vals);
    const input = root.querySelector("[data-ad-cardq]");
    if (input) input.value = q;
    window.scrollTo(0, y);
  }

  function csv(id) {
    api(`/api/admin/promos/${id}`).then((d) => {
      const lines = ["code,uses,max_uses,off", ...d.codes.map((c) => `${c.code},${c.uses},${c.maxUses ?? ""},${c.off ? 1 : 0}`)];
      const blob = new Blob([lines.join("\n") + "\n"], { type: "text/csv" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `${d.promo.name.replace(/[^a-z0-9]+/gi, "-").toLowerCase() || "codes"}.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    }).catch(fail);
  }

  async function copy(text) {
    try { await navigator.clipboard.writeText(text); deps.toast?.("Copied."); } catch { deps.toast?.(text.split("\n")[0]); }
  }

  // ---- Events ------------------------------------------------------------------------------------------------------
  let searchTimer = 0;
  root.addEventListener("input", (e) => {
    if (e.target.matches("[data-ad-cardq]")) {
      clearTimeout(searchTimer);
      const q = e.target.value;
      searchTimer = setTimeout(async () => {
        if (q.trim().length < 2) { cardHits = []; } else {
          try { cardHits = deps.searchCards(await deps.loadCardIndex(), q, { limit: 8 }).hits; } catch { cardHits = []; }
        }
        const ul = root.querySelector("[data-ad-hits]");
        if (ul) ul.innerHTML = cardHits.map((c, i) => `<li><button type="button" class="ad-hit" data-ad-addcard="${i}"><img src="${esc(c.image)}" alt="" loading="lazy" width="36" height="50" />
          <span><b>${esc(c.name)}</b><small>${esc(c.setName)}, ${esc(c.number)}, ${esc(c.rarityLabel)}</small></span></button></li>`).join("");
      }, 160);
    }
    const qty = e.target.closest("[data-ad-qty]");
    if (qty) draft[qty.dataset.adQty][Number(qty.dataset.i)].qty = Math.max(1, Math.floor(Number(qty.value) || 1));
  });
  root.addEventListener("change", async (e) => {
    if (e.target.name === "uses") {
      const wrap = root.querySelector("[data-ad-maxwrap]");
      if (wrap) wrap.hidden = e.target.value !== "n";
    }
    const rev = e.target.closest("[data-ad-rev]");
    if (rev) draft.cards[Number(rev.dataset.adRev)].reverse = rev.checked;
    if (e.target.matches("[data-ad-sealset]")) {
      draft.sealSet = e.target.value;
      try { catalog = { ...catalog, products: draft.sealSet ? (await api(`/api/admin/catalog?set=${encodeURIComponent(draft.sealSet)}`)).products : [] }; } catch (err) { fail(err); }
      repaintForm();
    }
  });

  root.addEventListener("click", async (e) => {
    const link = e.target.closest("[data-ad-link]");
    if (link && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
      e.preventDefault();
      return deps.navigate(link.getAttribute("href"));
    }
    const c = e.target.closest("[data-ad-copy]");
    if (c) return copy(c.dataset.adCopy);
    const v = e.target.closest("[data-ad-csv]");
    if (v) return csv(v.dataset.adCsv);
    if (e.target.closest("[data-ad-refresh]")) { stats = null; paint(); return load(); }
    if (e.target.closest("[data-ad-made-close]")) { made = null; return paint(); }
    const kind = e.target.closest("[data-ad-kind]");
    if (kind) { draft.kind = kind.dataset.adKind; return repaintForm(); }
    const add = e.target.closest("[data-ad-addcard]");
    if (add) {
      const card = cardHits[Number(add.dataset.adAddcard)];
      if (card && !draft.cards.some((x) => x.id === card.id)) draft.cards.push({ id: card.id, name: card.name, qty: 1, reverse: false });
      cardHits = [];
      repaintForm();
      const q = root.querySelector("[data-ad-cardq]");
      if (q) { q.value = ""; q.focus(); }
      return;
    }
    if (e.target.closest("[data-ad-addpack]")) {
      const sel = root.querySelector("[data-ad-packset]");
      const n = Math.max(1, Math.min(36, Math.floor(Number(root.querySelector("[data-ad-packn]")?.value) || 1)));
      const set = catalog.sets.find((s) => s.id === sel?.value);
      if (set) { draft.packSet = set.id; draft.packs.push({ set: set.id, name: set.name, qty: n }); }
      return repaintForm();
    }
    if (e.target.closest("[data-ad-addseal]")) {
      const sel = root.querySelector("[data-ad-sealprod]");
      const prod = (catalog.products || []).find((p) => p.id === sel?.value);
      const set = catalog.sets.find((s) => s.id === draft.sealSet);
      const n = Math.max(1, Math.min(20, Math.floor(Number(root.querySelector("[data-ad-sealn]")?.value) || 1)));
      if (prod && set) draft.sealed.push({ set: set.id, product: prod.id, qty: n, name: `${set.name} ${prod.name}` });
      return repaintForm();
    }
    if (e.target.closest("[data-ad-addgear]")) {
      const [gkind, ...rest] = String(root.querySelector("[data-ad-gear]")?.value || "").split(":");
      const id = rest.join(":");
      const item = (gkind === "coin" ? catalog.coins : catalog.sleeves).find((g) => g.id === id);
      if (item && !draft.gear.some((g) => g.id === id && g.kind === gkind)) draft.gear.push({ kind: gkind, id, name: item.name, qty: 1 });
      return repaintForm();
    }
    const rm = e.target.closest("[data-ad-rm]");
    if (rm) { draft[rm.dataset.adRm].splice(Number(rm.dataset.i), 1); return repaintForm(); }
    const codeoff = e.target.closest("[data-ad-codeoff]");
    if (codeoff) {
      try { await post("/api/admin/promos/codes/off", { code: codeoff.dataset.adCodeoff, off: codeoff.dataset.off === "1" }); detail = await api(`/api/admin/promos/${promoId}`); paint(); } catch (err) { fail(err); }
      return;
    }
    const betaoff = e.target.closest("[data-ad-betaoff]");
    if (betaoff) {
      try { beta = await post("/api/admin/beta/codes/off", { code: betaoff.dataset.adBetaoff }); paint(); } catch (err) { fail(err); }
      return;
    }
    const unbeta = e.target.closest("[data-ad-unbeta]");
    if (unbeta) {
      if (unbeta.dataset.sure !== "1") { unbeta.dataset.sure = "1"; unbeta.textContent = "Sure?"; return; }
      try { beta = await post("/api/admin/beta/members/remove", { handle: unbeta.dataset.adUnbeta }); deps.toast?.("Beta taken away."); paint(); } catch (err) { fail(err); }
    }
  });

  root.addEventListener("submit", async (e) => {
    const f = e.target;
    e.preventDefault();
    if (busy) return;
    const data = new FormData(f);
    busy = true;
    try {
      if (f.matches("[data-ad-new]")) {
        const uses = data.get("uses");
        const body = {
          name: data.get("name"),
          kind: draft.kind === "unique" ? "unique" : "shared",
          code: draft.kind === "typed" ? data.get("code") : undefined,
          prefix: draft.kind !== "typed" ? data.get("prefix") : undefined,
          count: draft.kind === "unique" ? Number(data.get("count")) : undefined,
          maxUses: draft.kind === "unique" ? undefined : uses === "1" ? 1 : uses === "n" ? Number(data.get("maxUses")) : null,
          startsAt: fromInput(data.get("startsAt")),
          endsAt: fromInput(data.get("endsAt")),
          enabled: data.get("enabled") === "on",
          rewards: {
            coins: Number(data.get("coins")) || 0,
            xp: Number(data.get("xp")) || 0,
            cards: draft.cards.map(({ id, qty, reverse }) => ({ id, qty, reverse })),
            packs: draft.packs.map(({ set, qty }) => ({ set, qty })),
            sealed: draft.sealed.map(({ set, product, qty }) => ({ set, product, qty })),
            gear: draft.gear.map(({ kind, id, qty }) => ({ kind, id, qty })),
            editions: data.getAll("edition"),
            beta: data.get("beta") === "on",
          },
        };
        const res = await post("/api/admin/promos", body);
        made = res.made;
        promos = res.promos;
        Object.assign(draft, { cards: [], packs: [], sealed: [], gear: [], editions: [] });
        paint();
        window.scrollTo({ top: 0 });
      } else if (f.matches("[data-ad-edit]")) {
        const body = { enabled: data.get("enabled") === "1", startsAt: fromInput(data.get("startsAt")), endsAt: fromInput(data.get("endsAt")) };
        if (f.elements.maxUses) body.maxUses = data.get("maxUses") === "" ? null : Number(data.get("maxUses"));
        detail = await post(`/api/admin/promos/${promoId}`, body);
        promos = null;
        deps.toast?.("Saved.");
        paint();
      } else if (f.matches("[data-ad-beta]")) {
        const res = await post("/api/admin/beta/codes", { count: Number(data.get("count")), uses: Number(data.get("uses")), note: data.get("note") });
        beta = res;
        deps.toast?.(`Made ${res.made.length} code${res.made.length === 1 ? "" : "s"}.`);
        paint();
      } else if (f.matches("[data-ad-test]") || f.matches("[data-ad-test-reset]")) {
        const reset = f.matches("[data-ad-test-reset]");
        const was = tm?.enabled;
        tm = reset
          ? await post("/api/test-mode/reset", { coins: Number(data.get("coins")) })
          : await post("/api/test-mode", { enabled: data.get("enabled") === "on", casino: data.get("casino"), packs: data.get("packs") });
        // Switching accounts (or starting over while on) reloads, so every page reads the right save.
        if (reset ? tm.enabled : tm.enabled !== was) return deps.reload();
        deps.toast?.("Saved.");
        paint();
      }
    } catch (err) {
      fail(err);
    } finally {
      busy = false;
      const key = f.querySelector('[type="submit"]');
      if (key) key.disabled = false;
    }
  });

  return {
    show(path = "/admin") {
      const m = String(path).match(/^\/admin(?:\/(promos|beta|test|log))?(?:\/([a-f0-9]{18}))?$/);
      tab = m?.[1] || "";
      promoId = tab === "promos" ? m?.[2] || "" : "";
      paint();
      load();
    },
  };
}
