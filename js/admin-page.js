/* The owner's admin panel (/admin). Only the owner's account ever gets data here: every call goes to /api/admin
   (worker/admin.js), which answers anyone else with a 404, so this page shows nothing to them either.

     /admin              live numbers
     /admin/promos       promo codes: make one, the list
     /admin/promos/<id>  one promo: switch, window, codes, who redeemed, how they stuck around
     /admin/players      find a player; /admin/players/<handle>: everything about them, give or take, ban, mute, freeze
     /admin/casino       the house's result per game, biggest winners, coinflip pairs to look at
     /admin/prices       a card: its price and history, lock the price; fix its name or rarity, how often it pulls, out of packs
     /admin/shop         pull rates per set with the return they make, pack sales, boosts (coin jar, grading)
     /admin/backups      download the players' data
     /admin/site         banner, maintenance mode, paused features and bots
     /admin/mail         message a player or everyone (with a gift), run a giveaway, post to Discord
     /admin/reports      players' reports about other players
     /admin/beta         beta invite codes and testers
     /admin/test         test mode (worker/test-mode.js)
     /admin/economy      coins, packs and players day by day; the richest, the biggest spenders and the newest players
     /admin/errors       server and page errors, grouped
     /admin/log          everything done in the panel

   initAdmin(deps) -> { show(path) }
     deps.root, deps.api, deps.esc, deps.toast, deps.navigate(path), deps.isOwner(), deps.reload()
     deps.loadCardIndex()  the site search's card list (js/search.js), for the prize picker
     deps.searchCards(list, query, opts)  js/search-rules.js */
const TABS = [
  ["", "Overview"],
  ["promos", "Promo codes"],
  ["players", "Players"],
  ["casino", "Casino"],
  ["prices", "Cards"],
  ["shop", "Shop"],
  ["site", "Site"],
  ["mail", "Mail"],
  ["reports", "Reports"],
  ["beta", "Beta"],
  ["test", "Test mode"],
  ["economy", "Economy"],
  ["backups", "Backups"],
  ["errors", "Errors"],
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
  let players = null;
  let playerQ = "";
  let handle = "";
  let player = null;
  let casino = null;
  let casinoDays = 1;
  let site = null;
  let mailBox = null;
  let mailMode = "message";
  let giveaways = null;
  let channels = null;
  let lastGiveaway = null;
  let reports = null;
  let reportsStatus = "open";
  let alts = null;
  let price = null;
  let locks = null;
  let priceHits = [];
  let undo = null;
  let shopSets = null;
  let oddsSet = "";
  let odds = null;
  let oddsTry = null;
  let sales = null;
  let boosts = null;
  let cardEdit = null;
  let fixedCards = null;
  let backups = null;
  let backupBusy = "";
  let econ = null;
  let econDays = 60;
  let top = null;
  let errors = null;
  let errOpen = "";
  const adjust = { cards: [] };
  let made = null;
  let busy = false;
  // The prize being built in the new-promo form.
  const draft = { kind: "typed", cards: [], packs: [], sealed: [], gear: [], editions: [] };
  let cardHits = [];

  const rewardsFrom = (data) => ({
    coins: Number(data.get("coins")) || 0,
    xp: Number(data.get("xp")) || 0,
    cards: draft.cards.map(({ id, qty, reverse }) => ({ id, qty, reverse })),
    packs: draft.packs.map(({ set, qty }) => ({ set, qty })),
    sealed: draft.sealed.map(({ set, product, qty }) => ({ set, product, qty })),
    gear: draft.gear.map(({ kind, id, qty }) => ({ kind, id, qty })),
    editions: data.getAll("edition"),
    beta: data.get("beta") === "on",
  });
  const clearDraft = () => Object.assign(draft, { cards: [], packs: [], sealed: [], gear: [], editions: [] });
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
    const body = tab === "promos" ? (promoId ? promoPage() : promosPage()) : tab === "players" ? (handle ? playerPage() : playersPage())
      : tab === "mail" ? mailPage() : tab === "reports" ? reportsPage()
      : tab === "shop" ? shopPage() : tab === "prices" ? pricesPage() : tab === "casino" ? casinoPage() : tab === "site" ? sitePage() : tab === "beta" ? betaPage() : tab === "test" ? testPage() : tab === "log" ? logPage() : tab === "economy" ? economyPage() : tab === "backups" ? backupsPage() : tab === "errors" ? errorsPage() : overviewPage();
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
        ${fig("Reports to look at", s.openReports ? `<a class="tlink" href="/admin/reports" data-ad-link>${num(s.openReports)}</a>` : "0")}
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
    return `<form class="ad-sec ad-new" data-ad-new data-ad-keep aria-labelledby="ad-new-h"><h2 class="ad-h" id="ad-new-h">New promo code</h2>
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
    "promo.code.on": "Turned a promo code back on", "player.adjust": "Gave or took", "player.ban": "Banned", "player.mute": "Muted",
    "player.trade": "Froze trading", "player.ban.lift": "Lifted a ban", "player.mute.lift": "Lifted a mute", "player.trade.lift": "Unfroze trading",
    "site.banner": "Put up a banner", "site.banner.clear": "Took the banner down", "site.maintenance.on": "Turned maintenance on",
    "site.maintenance.off": "Turned maintenance off", "site.pause": "Paused", "site.unpause": "Resumed",
    "mail.send": "Sent a message", "giveaway.run": "Ran a giveaway", "report.done": "Handled a report", "report.reopen": "Reopened a report", "discord.post": "Posted to Discord",
    "price.lock": "Locked a price", "price.unlock": "Unlocked a price", "rollback.trade": "Undid a trade", "rollback.pack": "Undid a pack",
  };
  function detailText(d) {
    if (!d) return "";
    if (Array.isArray(d.turnedOff)) return `${d.turnedOff.length ? d.turnedOff.join(", ") : "none were out"}; ${d.made} new`;
    if (d.reason && Array.isArray(d.cards)) {
      const bits = [];
      if (d.coins) bits.push(`${d.coins > 0 ? "+" : ""}${num(d.coins)} coins`);
      for (const c of d.cards || []) bits.push(`${c.qty > 0 ? "+" : ""}${c.qty} ${c.name}${c.reverse ? " (reverse)" : ""}`);
      return `${bits.join(", ")}: ${d.reason}`;
    }
    if (d.reason) return `${d.until ? `until ${when(d.until)}` : "until lifted"}: ${d.reason}`;
    if (d.winners) return `${d.winners.map((h) => "@" + h).join(", ")}: ${d.prize}`;
    if (d.subject) return `${d.subject}${d.gift ? ` (gift: ${d.gift})` : ""}`;
    if (d.outcome) return d.outcome;
    if (d.refund != null) return `${d.set}, refunded ${num(d.refund)} coins: ${d.reason || ""}`;
    if (d.coins != null && d.name) return `${d.name} at ${num(d.coins)} coins: ${d.reason || ""}`;
    if (d.text) return d.text;
    if (d.message) return d.message;
    if (d.rewards) return `${d.codes} code${d.codes === 1 ? "" : "s"}${d.first ? ` (${d.first}${d.codes > 1 ? ", ..." : ""})` : ""}: ${d.rewards}`;
    if (d.made) return d.made.join(", ");
    if (d.enabled) return d.enabled[0] === d.enabled[1] ? "" : d.enabled[1] ? "switched on" : "switched off";
    return "";
  }
  // ---- Economy: one small chart per measure (never two scales on one chart), whales and newbies --------------------------
  const shortDay = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
  function dayChart(id, title, rows, key, { bars = false, unit = "" } = {}) {
    const pts = rows.map((r) => [r.day, r[key]]).filter(([, v]) => v != null);
    if (pts.length < 2) return `<figure class="ad-chart" aria-labelledby="${id}"><figcaption class="ad-h3" id="${id}">${esc(title)}</figcaption>
      <p class="ad-note">${pts.length ? `${num(pts[0][1])}${unit} on ${esc(shortDay(pts[0][0]))}. The line starts once there are two days.` : "Nothing recorded yet."}</p></figure>`;
    const W = 600; const H = 150; const L = 4; const R = 4; const T = 10; const B = 22;
    const max = Math.max(...pts.map(([, v]) => Number(v))) || 1;
    const nice = (() => { const e = 10 ** Math.floor(Math.log10(max)); return Math.ceil(max / e) * e; })();
    const step = (W - L - R) / (bars ? pts.length : pts.length - 1);
    const y = (v) => T + (H - T - B) * (1 - Number(v) / nice);
    const x = (i) => L + (bars ? step * i + step / 2 : step * i);
    const last = pts.at(-1);
    const marks = bars
      ? pts.map(([d, v], i) => { const w = Math.max(1, step - 2); return `<g class="ad-hit"><rect x="${(x(i) - step / 2).toFixed(1)}" y="${T}" width="${step.toFixed(1)}" height="${H - T - B}" fill="transparent"/>
          <rect class="ad-bar" x="${(x(i) - w / 2).toFixed(1)}" y="${y(v).toFixed(1)}" width="${w.toFixed(1)}" height="${Math.max(0, H - B - y(v)).toFixed(1)}" rx="${Math.min(2, w / 2)}"/>
          <title>${esc(shortDay(d))}: ${num(v)}${unit}</title></g>`; }).join("")
      : `<path class="ad-line" d="${pts.map(([, v], i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("")}"/>
         ${pts.map(([d, v], i) => `<g class="ad-hit"><rect x="${(x(i) - step / 2).toFixed(1)}" y="${T}" width="${step.toFixed(1)}" height="${H - T - B}" fill="transparent"/>
           <circle class="ad-dot${i === pts.length - 1 ? " is-last" : ""}" cx="${x(i).toFixed(1)}" cy="${y(v).toFixed(1)}" r="4"/><title>${esc(shortDay(d))}: ${num(v)}${unit}</title></g>`).join("")}`;
    return `<figure class="ad-chart" aria-labelledby="${id}"><figcaption class="ad-h3" id="${id}">${esc(title)} <small>${num(last[1])}${unit} on ${esc(shortDay(last[0]))}</small></figcaption>
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}, ${esc(shortDay(pts[0][0]))} to ${esc(shortDay(last[0]))}">
        <line class="ad-grid-l" x1="${L}" x2="${W - R}" y1="${T}" y2="${T}"/><line class="ad-grid-l" x1="${L}" x2="${W - R}" y1="${(T + H - B) / 2}" y2="${(T + H - B) / 2}"/>
        <line class="ad-axis" x1="${L}" x2="${W - R}" y1="${H - B}" y2="${H - B}"/>${marks}</svg>
      <div class="ad-chart-scale" aria-hidden="true"><span>${esc(shortDay(pts[0][0]))}</span><span>top ${num(nice)}${unit}</span><span>${esc(shortDay(last[0]))}</span></div></figure>`;
  }
  function economyPage() {
    if (!econ || !top) return skel();
    const rows = econ.rows;
    const seg = `<div class="ad-seg" role="radiogroup" aria-label="How far back">${[[14, "2 weeks"], [30, "30 days"], [60, "60 days"], [180, "6 months"]].map(([v, l]) =>
      `<button type="button" class="rt-word${econDays === v ? " on" : ""}" role="radio" aria-checked="${econDays === v}" data-ad-econdays="${v}">${l}</button>`).join("")}</div>`;
    const ago = (t) => { if (!t) return ""; const h = (Date.now() - t) / 3_600_000; return h < 1 ? "this hour" : h < 24 ? `${Math.floor(h)}h ago` : `${Math.floor(h / 24)}d ago`; };
    const back = top.cameBack;
    const people = (list, cols) => (list.length ? `<ul class="ad-rows">${list.map((p) => `<li class="rt-row">${cols(p)}</li>`).join("")}</ul>` : `<p class="ad-note">Nobody yet.</p>`);
    const who = (p, sub) => `<span class="rt-row-name"><a class="tlink" href="/admin/players/${esc(p.handle)}" data-ad-link>@${esc(p.handle)}</a><small>${sub}</small></span>`;
    return `<section class="ad-sec" aria-labelledby="ad-ec-h"><div class="ad-sec-head"><h2 class="ad-h" id="ad-ec-h">The economy</h2>${seg}</div>
        <p class="ad-note">Recorded every 10 minutes. Coins held and players active start on the day this went in; joins and packs go back further.</p>
        <div class="ad-charts">
          ${dayChart("ad-c1", "Coins held by players", rows, "coins")}
          ${dayChart("ad-c2", "Packs ripped", rows, "packs", { bars: true })}
          ${dayChart("ad-c3", "Coins spent on packs", rows, "packCoins", { bars: true })}
          ${dayChart("ad-c4", "Players who played", rows, "active")}
          ${dayChart("ad-c5", "New players", rows, "joined", { bars: true })}
          ${dayChart("ad-c6", "Players in all", rows, "players")}
        </div>
        <details class="ad-table-wrap"><summary>Show the numbers</summary>
          <table class="ad-table"><thead><tr><th>Day</th><th>Coins held</th><th>Packs</th><th>Pack coins</th><th>Played</th><th>New</th><th>Players</th></tr></thead>
          <tbody>${rows.slice().reverse().map((r) => `<tr><td>${esc(r.day)}</td><td>${r.coins == null ? "" : num(r.coins)}</td><td>${num(r.packs)}</td><td>${num(r.packCoins)}</td><td>${r.active == null ? "" : num(r.active)}</td><td>${num(r.joined)}</td><td>${num(r.players)}</td></tr>`).join("")}</tbody></table></details></section>
      <section class="ad-sec" aria-labelledby="ad-nb-h"><h2 class="ad-h" id="ad-nb-h">Newest players</h2>
        <p class="ad-note">${back.joined ? `Of the ${num(back.joined)} who joined 1 to 8 days ago, <b>${num(back.back)}</b> (${Math.round((back.back / back.joined) * 100)}%) came back a day or more later.` : "Nobody joined 1 to 8 days ago."}</p>
        ${people(top.fresh, (p) => `<span class="rt-row-lab">${esc(ago(p.joined))}</span>${who(p, `${num(p.packs)} packs, ${num(p.coins)} coins, last seen ${esc(ago(p.seen))}`)}`)}</section>
      <section class="ad-sec" aria-labelledby="ad-wh-h"><h2 class="ad-h" id="ad-wh-h">Most coins</h2>
        ${people(top.rich, (p) => `<span class="rt-row-lab">${num(p.coins)}</span>${who(p, `last seen ${esc(ago(p.seen))}`)}`)}</section>
      <section class="ad-sec" aria-labelledby="ad-sp-h"><h2 class="ad-h" id="ad-sp-h">Biggest spenders, last 30 days</h2>
        ${people(top.spenders, (p) => `<span class="rt-row-lab">${num(p.spent)}</span>${who(p, `${num(p.packs)} packs, last seen ${esc(ago(p.seen))}`)}`)}</section>`;
  }

  // ---- Errors ------------------------------------------------------------------------------------------------------
  function errorsPage() {
    if (!errors) return skel();
    const list = errors.errors;
    return `<section class="ad-sec" aria-labelledby="ad-er-h"><div class="ad-sec-head"><h2 class="ad-h" id="ad-er-h">Errors</h2>
        ${list.length ? `<button class="ghost sm" type="button" data-ad-errclear="">Clear all</button>` : ""}</div>
        <p class="ad-note">Server errors and errors on players' pages, grouped. ${num(errors.lastDay)} kinds in the last day.</p>
        ${list.length ? `<ul class="ad-rows ad-errs">${list.map((r) => `<li class="rt-row ad-err${errOpen === r.key ? " is-open" : ""}">
          <span class="rt-row-lab">${num(r.count)}x</span>
          <span class="rt-row-name"><button class="ad-err-btn" type="button" data-ad-erropen="${esc(r.key)}" aria-expanded="${errOpen === r.key}">${esc(r.message)}</button>
            <small>${r.source === "page" ? "Page" : "Server"}, ${esc(r.place)}, last ${esc(when(r.lastAt))}${r.count > 1 ? `, first ${esc(when(r.firstAt))}` : ""}</small>
            ${errOpen === r.key && r.stack ? `<pre class="ad-stack">${esc(r.stack)}</pre>` : ""}</span>
          <span class="rt-row-val"><button class="ghost sm" type="button" data-ad-errclear="${esc(r.key)}">Done</button></span></li>`).join("")}</ul>`
          : `<p class="ad-note">No errors. Nice.</p>`}</section>`;
  }

  function logPage() {
    if (!log) return skel();
    return `<section class="ad-sec" aria-labelledby="ad-log-h"><h2 class="ad-h" id="ad-log-h">Everything done here</h2>
      ${log.length ? `<ul class="ad-rows">${log.map((r) => `<li class="rt-row"><span class="rt-row-lab">${esc(when(r.at))}</span>
        <span class="rt-row-name">${esc(ACTION_WORDS[r.action] || r.action)}${r.target ? `: ${esc(r.target)}` : ""}<small>@${esc(r.actor || "")}${detailText(r.detail) ? `, ${esc(detailText(r.detail))}` : ""}</small></span></li>`).join("")}</ul>` : `<p class="ad-note">Nothing yet.</p>`}</section>`;
  }


  // ---- Players -----------------------------------------------------------------------------------------------------
  const FLAG = { ban: "Banned", mute: "Muted", trade: "Trading frozen" };
  const coinText = (c) => `${num(Math.round(Number(c || 0) / 100))} coins`;
  function playerRows(list) {
    if (!list) return skel();
    if (!list.length) return `<p class="ad-note">${playerQ ? "Nobody's handle starts with that." : "No players yet."}</p>`;
    return `<ul class="ad-rows">${list.map((p) => `<li class="rt-row"><span class="rt-row-lab">${esc(when(p.lastPlayed))}</span>
      <span class="rt-row-name"><a class="tlink" href="/admin/players/${esc(p.handle)}" data-ad-link>@${esc(p.handle)}</a><small>${esc(p.name || "")}, ${num(p.coins)} coins${p.flags.length ? `, <b class="ad-flag">${p.flags.map((f) => FLAG[f]).join(", ")}</b>` : ""}</small></span>
      <span class="rt-row-val">${p.beta ? '<span class="ad-tag">Beta</span>' : ""}</span></li>`).join("")}</ul>`;
  }
  function playersPage() {
    return `<section class="ad-sec" aria-labelledby="ad-p-h"><h2 class="ad-h" id="ad-p-h">Find a player</h2>
      <label class="ad-field"><span>Handle</span><input class="ad-input" data-ad-pq type="search" autocomplete="off" spellcheck="false" placeholder="Start of a handle" value="${esc(playerQ)}" /></label>
      <p class="ad-note">Most recently played first.</p>
      <div data-ad-plist>${playerRows(players)}</div></section>${altsSection()}`;
  }
  const lengthOptions = `<option value="60">1 hour</option><option value="1440" selected>1 day</option><option value="10080">7 days</option><option value="43200">30 days</option><option value="">Until I lift it</option>`;
  function playerPage() {
    if (!player || player.player.handle !== handle) return skel();
    const p = player.player;
    const fig = (label, value, sub = "") => `<div class="ad-fig"><dt>${esc(label)}</dt><dd>${value}${sub ? `<small>${sub}</small>` : ""}</dd></div>`;
    const list = (title, id, rows, row, empty = "Nothing yet.") => `<section class="ad-sec" aria-labelledby="${id}"><h2 class="ad-h" id="${id}">${title}</h2>
      ${rows.length ? `<ul class="ad-rows">${rows.map(row).join("")}</ul>` : `<p class="ad-note">${empty}</p>`}</section>`;
    const li = (lab, name, small = "", val = "") => `<li class="rt-row"><span class="rt-row-lab">${lab}</span><span class="rt-row-name">${name}${small ? `<small>${small}</small>` : ""}</span>${val ? `<span class="rt-row-val">${val}</span>` : ""}</li>`;
    const live = player.sanctions;
    return `<section class="ad-sec" aria-labelledby="ad-pl-h"><div class="ad-sec-head"><h2 class="ad-h" id="ad-pl-h">@${esc(p.handle)} <small>${esc(p.name || "")}</small></h2>
        <a class="ghost sm" href="/u/${esc(p.handle)}" data-ad-link>Profile</a></div>
      ${live.length ? `<ul class="ad-rows ad-sanctions">${live.map((s) => li(`<b class="ad-flag">${FLAG[s.kind]}</b>`, s.until ? `until ${esc(when(s.until))}` : "until lifted", esc(s.reason),
        `<button class="ghost sm" type="button" data-ad-lift="${s.kind}">Lift</button>`)).join("")}</ul>` : ""}
      <dl class="ad-figs">
        ${fig("Coins", num(p.coins), `${num(p.granted)} given over time`)}
        ${fig("Cards", num(p.cardTotal), `${num(p.cardKinds)} different, ${num(p.slabs)} slabs`)}
        ${fig("Packs", num(p.packsOpened), `${num(p.packsWeek)} this week, ${num(p.spentWeek)} coins`)}
        ${fig("Joined", esc(when(p.joined)), `played ${esc(when(p.lastPlayed))}`)}
      </dl></section>
    <form class="ad-sec ad-grid" data-ad-adjust aria-labelledby="ad-adj-h"><h2 class="ad-h ad-wide" id="ad-adj-h">Give or take</h2>
      <label class="ad-field"><span>Coins (minus to take)</span><input class="ad-input" name="coins" type="number" step="1" min="-100000000" max="100000000" placeholder="0" /></label>
      <div class="ad-field ad-wide"><span>Cards</span>
        <input class="ad-input" data-ad-cardq type="search" autocomplete="off" placeholder="Search a card to add" />
        <ul class="ad-hits" data-ad-hits></ul>
        ${adjust.cards.length ? `<ul class="ad-rows">${adjust.cards.map((c, i) => `<li class="rt-row ad-part"><span class="rt-row-name">${esc(c.name)}<small>${esc(c.id)}</small></span>
          <span class="rt-row-val"><input class="ad-input ad-n" type="number" step="1" min="-1000" max="1000" value="${c.qty}" data-ad-adjqty="${i}" aria-label="How many (minus to take)" />
          <label class="ad-check"><input type="checkbox" data-ad-adjrev="${i}"${c.reverse ? " checked" : ""} /> Reverse</label>
          <button class="ghost sm" type="button" data-ad-adjrm="${i}">Remove</button></span></li>`).join("")}</ul>` : ""}</div>
      <label class="ad-field ad-wide"><span>Why (goes in the log)</span><input class="ad-input" name="reason" required minlength="3" maxlength="200" placeholder="Giveaway winner, refund for a bug..." /></label>
      <button class="solid" type="submit"${busy ? " disabled" : ""}>Apply</button>
      <p class="ad-note ad-wide">A minus number takes. Coins never go below 0. A card locked in their binder can't be taken.</p></form>
    <form class="ad-sec ad-grid" data-ad-sanction aria-labelledby="ad-san-h"><h2 class="ad-h ad-wide" id="ad-san-h">Ban, mute or freeze</h2>
      <label class="ad-field"><span>What</span><select class="ad-input" name="kind"><option value="mute">Mute (no chat, DMs or comments)</option><option value="trade">Freeze trading</option><option value="ban">Ban (signed out, can't sign in)</option></select></label>
      <label class="ad-field"><span>How long</span><select class="ad-input" name="minutes">${lengthOptions}</select></label>
      <label class="ad-field ad-wide"><span>Why (they see this)</span><input class="ad-input" name="reason" required minlength="3" maxlength="200" /></label>
      <button class="solid" type="submit"${busy ? " disabled" : ""}>Apply</button></form>
    ${undo ? undoBox() : ""}
    ${list("Recent packs", "ad-pk-h", player.packs, (r) => li(esc(when(r.at)), esc(r.set), `${num(r.cost)} coins`, `<button class="ghost sm" type="button" data-ad-undo="pack" data-id="${r.id}">Undo</button>`))}
    ${list("Trades", "ad-tr-h", player.trades, (t) => li(esc(when(t.at)), `@${esc(t.from || "?")} to @${esc(t.to || "?")}`, `${esc(t.status)}, gives ${coinText(t.give)}, takes ${coinText(t.take)}`,
      t.status === "accepted" ? `<button class="ghost sm" type="button" data-ad-undo="trade" data-id="${esc(t.id)}">Undo</button>` : ""))}
    ${list("Coinflips", "ad-cf-h", player.flips, (f) => li(esc(when(f.at)), f.against === "bot" ? "Against the bot" : `Against @${esc(f.against || "?")}`, f.won ? "Won" : "Lost", `<b class="${f.won ? "ad-up" : "ad-down"}">${f.cents > 0 ? "+" : ""}${coinText(f.cents)}</b>`))}
    ${list("Promo codes", "ad-rp-h", player.promos, (r) => li(esc(when(r.at)), `<code>${esc(r.code)}</code>`, esc(r.promo)))}
    ${list("Devices", "ad-dv-h", player.sessions, (d) => li(esc(when(d.lastSeen || d.since)), esc(d.device || "Unknown device"), `${esc(d.place || "")}${d.live ? "" : ", ended"}`))}
    ${list("Account events", "ad-ev-h", player.events, (e) => li(esc(when(e.at)), esc(e.kind), `${esc(e.device)}${e.place ? `, ${esc(e.place)}` : ""}`))}
    ${list("What the panel did to them", "ad-hi-h", player.history, (h) => li(esc(when(h.at)), esc(ACTION_WORDS[h.action] || h.action), `@${esc(h.actor || "")}${detailText(h.detail) ? `, ${esc(detailText(h.detail))}` : ""}`))}`;
  }



  // ---- Undo a trade or a pack (on the player page) -----------------------------------------------------------------
  function undoBox() {
    const u = undo;
    const p = u.preview;
    const what = u.kind === "pack"
      ? `<p class="ad-note">Pack from ${esc(p.set)}, ${esc(when(p.at))}. Takes back its ${num(p.cards.length)} cards from @${esc(p.handle)} and refunds ${num(p.cost)} coins.</p>`
      : `<p class="ad-note">Trade between @${esc(p.from)} and @${esc(p.to)}, ${esc(when(p.at))}.</p>
         <ul class="ad-rows"><li class="rt-row"><span class="rt-row-lab">To @${esc(p.from)}</span><span class="rt-row-name">${esc(p.back.toFrom.join(", ") || "nothing")}</span></li>
         <li class="rt-row"><span class="rt-row-lab">To @${esc(p.to)}</span><span class="rt-row-name">${esc(p.back.toTo.join(", ") || "nothing")}</span></li></ul>`;
    return `<form class="ad-sec ad-grid ad-undo" data-ad-undoform aria-labelledby="ad-un-h"><h2 class="ad-h ad-wide" id="ad-un-h">Undo this ${u.kind}</h2>
      <div class="ad-wide">${what}</div>
      ${p.rolledBack ? `<p class="ad-note ad-wide"><b class="ad-flag">Already undone</b> ${esc(when(p.rolledBack))}.</p>`
        : p.possible ? `<label class="ad-field ad-wide"><span>Why (goes in the log)</span><input class="ad-input" name="reason" required minlength="3" maxlength="200" /></label>
          <button class="solid" type="submit"${busy ? " disabled" : ""}>Undo it</button>`
        : `<p class="ad-note ad-wide"><b class="ad-flag">Can't undo:</b> something that would move back has been sold, traded, staked or spent since.</p>`}
      <button class="ghost" type="button" data-ad-undoclose>Close</button></form>`;
  }

  // ---- Prices ------------------------------------------------------------------------------------------------------
  function pricesPage() {
    const p = price;
    const hist = p?.history || [];
    const top = Math.max(...hist.map((h) => h.market), p?.market || 0, 0.01);
    return `<section class="ad-sec" aria-labelledby="ad-pc-h"><h2 class="ad-h" id="ad-pc-h">Check a price</h2>
        <label class="ad-field"><span>Find a card</span><input class="ad-input" data-ad-priceq type="search" placeholder="Charizard ex, or 199/165" autocomplete="off" /></label>
        <ul class="ad-hits" data-ad-pricehits></ul>
        ${p ? `<div class="ad-price">
          ${p.card.image ? `<img class="ad-price-img" src="${esc(p.card.image)}" alt="" width="120" height="168" loading="lazy" />` : ""}
          <div class="ad-price-info"><h3 class="ad-h3">${esc(p.card.name)} <small>${esc(p.card.id)}, ${esc(p.card.rarity || "")}</small></h3>
            <dl class="ad-figs">
              <div class="ad-fig"><dt>Sells for</dt><dd>${num(p.sell)}<small>coins${p.lock ? ", locked" : ""}</small></dd></div>
              <div class="ad-fig"><dt>Market</dt><dd>${p.market != null ? `$${Number(p.market).toFixed(2)}` : "none"}<small>${hist.length ? `last recorded ${esc(hist[0].day)}` : "from the data file"}</small></dd></div>
            </dl>
            ${hist.length ? `<ol class="ad-spark" aria-label="Last ${hist.length} recorded days">${hist.slice().reverse().map((h) => `<li style="--h:${Math.max(4, Math.round((h.market / top) * 100))}%" title="${esc(h.day)}: $${Number(h.market).toFixed(2)}"></li>`).join("")}</ol>
              <p class="ad-note">${esc(hist.at(-1).day)} to ${esc(hist[0].day)}: $${Math.min(...hist.map((h) => h.market)).toFixed(2)} to $${Math.max(...hist.map((h) => h.market)).toFixed(2)}.</p>` : ""}
          </div></div>
          <form class="ad-grid" data-ad-lock>
            ${p.lock ? `<p class="ad-note ad-wide"><b class="ad-flag">Locked at ${num(p.lock.coins)} coins</b> since ${esc(when(p.lock.at))}: ${esc(p.lock.reason)}</p>` : ""}
            <label class="ad-field"><span>Lock at (coins each)</span><input class="ad-input" name="coins" type="number" min="0.01" step="0.01" value="${p.lock ? p.lock.coins : ""}" required /></label>
            <label class="ad-field"><span>Why (goes in the log)</span><input class="ad-input" name="reason" required minlength="3" maxlength="200" placeholder="Bad price from the feed" /></label>
            <button class="solid" type="submit"${busy ? " disabled" : ""}>${p.lock ? "Change the lock" : "Lock the price"}</button>
            ${p.lock ? `<button class="ghost" type="button" data-ad-unlock="${esc(p.card.id)}">Unlock</button>` : ""}
            <p class="ad-note ad-wide">A locked price is what the card sells for and shows everywhere, until you unlock it. Pages can take up to 10 minutes to show a change.</p></form>` : ""}
        ${p && cardEdit ? cardForm() : ""}</section>
      <section class="ad-sec" aria-labelledby="ad-fx-h"><h2 class="ad-h" id="ad-fx-h">Fixed cards</h2>
        ${!fixedCards ? skel() : fixedCards.length ? `<ul class="ad-rows">${fixedCards.map((c) => `<li class="rt-row"><span class="rt-row-lab">${esc(c.id)}</span>
          <span class="rt-row-name">${esc(c.name || "")}${c.name ? "" : esc(fixText(c))}<small>${c.name ? `${esc(fixText(c))}, ` : ""}${esc(c.reason || "")}</small></span>
          <span class="rt-row-val"><button class="ghost sm" type="button" data-ad-pricepick="${esc(c.id)}">Open</button></span></li>`).join("")}</ul>` : `<p class="ad-note">None.</p>`}</section>
      <section class="ad-sec" aria-labelledby="ad-lk-h"><h2 class="ad-h" id="ad-lk-h">Locked prices</h2>
        ${!locks ? skel() : locks.length ? `<ul class="ad-rows">${locks.map((l) => `<li class="rt-row"><span class="rt-row-lab">${num(l.coins)} coins</span>
          <span class="rt-row-name">${esc(l.name)}<small>${esc(l.id)}, ${esc(l.reason)}</small></span>
          <span class="rt-row-val"><button class="ghost sm" type="button" data-ad-pricepick="${esc(l.id)}">Open</button></span></li>`).join("")}</ul>` : `<p class="ad-note">None.</p>`}</section>`;
  }

  // ---- Card editor (on the Cards page, under the price) -------------------------------------------------------------
  function fixText(e) {
    const bits = [];
    if (e.rarity) bits.push(`rarity ${e.rarity}`);
    if (e.pullWeight != null) bits.push(`pulls ${e.pullWeight}x as often`);
    if (e.noPack != null) bits.push(e.noPack ? "out of packs" : "back in packs");
    if (e.name) bits.unshift("renamed");
    return bits.join(", ");
  }
  function cardForm() {
    const c = cardEdit;
    return `<form class="ad-grid ad-cardfix" data-ad-cardfix>
      <h3 class="ad-h3 ad-wide">Fix this card${c.edit ? ` <b class="ad-flag">Fixed</b>` : ""}</h3>
      ${c.edit ? `<p class="ad-note ad-wide">${esc(fixText(c.edit))}, ${esc(when(c.edit.at))}: ${esc(c.edit.reason || "")}</p>` : ""}
      <label class="ad-field"><span>Name <small>its own: ${esc(c.own.name)}</small></span><input class="ad-input" name="name" maxlength="80" value="${esc(c.card.name)}" /></label>
      <label class="ad-field"><span>Rarity <small>its own: ${esc(c.own.rarity || "none")}</small></span><select class="ad-input" name="rarity">
        ${c.rarities.map((r) => `<option${r === c.card.rarity ? " selected" : ""}>${esc(r)}</option>`).join("")}</select></label>
      <label class="ad-field"><span>How often it pulls <small>1 is the same as the rest of its rarity</small></span>
        <input class="ad-input" name="pullWeight" type="number" min="0.05" max="20" step="0.05" value="${c.card.pullWeight ?? 1}" /></label>
      <label class="ad-check"><input type="checkbox" name="noPack"${c.card.noPack ? " checked" : ""} /> <span>Out of packs (still owned, sold and shown)</span></label>
      <label class="ad-field ad-wide"><span>Why (goes in the log)</span><input class="ad-input" name="reason" required minlength="3" maxlength="200" placeholder="Wrong rarity in the data" /></label>
      <button class="solid" type="submit"${busy ? " disabled" : ""}>Save the fix</button>
      ${c.edit ? `<button class="ghost" type="button" data-ad-cardreset="${esc(c.card.id)}">Undo the fix</button>` : ""}
      <p class="ad-note ad-wide">Changes packs, odds and the card's name everywhere within a minute. The search box picks up a new name with the next update.</p></form>`;
  }

  // ---- Backups -----------------------------------------------------------------------------------------------------
  function backupsPage() {
    if (!backups) return skel();
    const total = backups.tables.reduce((n, t) => n + t.rows, 0);
    return `<section class="ad-sec" aria-labelledby="ad-bk-h"><div class="ad-sec-head"><h2 class="ad-h" id="ad-bk-h">Download a backup</h2>
        <button class="solid" type="button" data-ad-backup=""${backupBusy ? " disabled" : ""}>${backupBusy === "*" ? "Downloading" : "Download everything"}</button></div>
        <p class="ad-note">Every player's coins, cards, slabs, binders, trades and games as one JSON file, ${num(total)} rows. Passwords, two-step keys and sign-in sessions are never in it. Keep it somewhere safe: it's everyone's data.</p>
        ${backupBusy ? `<p class="ad-note" data-ad-backupnote>Working on ${esc(backupBusy === "*" ? "everything" : backupBusy)}.</p>` : ""}
        ${backups.tables.some((t) => !t.rows) ? `<p class="ad-note">${num(backups.tables.filter((t) => !t.rows).length)} empty tables left out.</p>` : ""}
        <ul class="ad-rows">${backups.tables.filter((t) => t.rows).map((t) => `<li class="rt-row"><span class="rt-row-lab">${num(t.rows)}</span>
          <span class="rt-row-name">${esc(t.table)}</span>
          <span class="rt-row-val"><button class="ghost sm" type="button" data-ad-backup="${esc(t.table)}"${backupBusy || !t.rows ? " disabled" : ""}>Download</button></span></li>`).join("")}</ul></section>
      <section class="ad-sec" aria-labelledby="ad-tt-h"><h2 class="ad-h" id="ad-tt-h">Going back in time</h2>
        <p class="ad-note">Cloudflare keeps the whole database's history for the last 30 days (D1 Time Travel). Putting it back to an earlier minute replaces everything since then, for every player, so it is done from Cloudflare, not from here:</p>
        <pre class="ad-stack">npx wrangler d1 time-travel info poke-pack --timestamp=2026-11-29T08:00:00Z
npx wrangler d1 time-travel restore poke-pack --timestamp=2026-11-29T08:00:00Z</pre>
        <p class="ad-note">The first line only looks; the second puts it back. Use the time just before things went wrong, in UTC.</p></section>`;
  }
  async function downloadBackup(only) {
    const tables = only ? [only] : backups.tables.filter((t) => t.rows).map((t) => t.table);
    const out = { site: "poke-pack.rip", at: new Date().toISOString(), tables: {} };
    for (const t of tables) {
      const note = root.querySelector("[data-ad-backupnote]");
      if (note) note.textContent = `Working on ${t}.`;
      let after = 0;
      const rows = [];
      let cols = [];
      for (;;) {
        const page = await api(`/api/admin/backup/${t}${after ? `?after=${after}` : ""}`);
        cols = page.columns;
        for (const r of page.rows) { delete r._rowid; rows.push(r); }
        if (page.next == null) break;
        after = page.next;
      }
      out.tables[t] = { columns: cols, rows };
    }
    const blob = new Blob([JSON.stringify(out)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `poke-pack-backup-${only || "all"}-${out.at.slice(0, 16).replace(/[:T]/g, "-")}.json`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
  }

  // ---- Shop: pull rates and pack sales ----------------------------------------------------------------------------
  const poolName = (key) => deps.oddsLabels?.[key] || String(key).replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (c) => c.toUpperCase());
  const slotName = (pool) => ({ "rare-slot": "Rare slot", "art-slot": "Art slot" }[pool] || `${poolName(String(pool).replace(/-slot$/, ""))} slot`);
  const pctText = (p) => `${Number(p).toFixed(p < 1 ? 3 : 2).replace(/\.?0+$/, "")}%`;
  function returnFig(label, r, sub = "") {
    if (!r) return "";
    return `<div class="ad-fig"><dt>${esc(label)}</dt><dd>${r.returnPct}%<small>${num(r.avg)} coins back per ${num(r.cost)} coin pack${sub ? `, ${sub}` : ""}</small></dd></div>`;
  }
  function shopPage() {
    if (!shopSets || !sales) return skel();
    const o = odds;
    const changed = o?.slots?.some((sl) => sl.changed);
    const oddsBody = !oddsSet ? `<p class="ad-note">Pick a set to see its pull rates.</p>` : !o ? skel() : `
      <dl class="ad-figs">
        ${returnFig("Return now", o.now, changed ? "with your rates" : "")}
        ${changed ? returnFig("Normal rates", o.original) : ""}
        ${oddsTry ? returnFig("With what's typed", oddsTry) : ""}
      </dl>
      <form class="ad-grid ad-odds-form" data-ad-odds>
        ${o.slots.map((sl) => `<fieldset class="ad-odds ad-wide"><legend>${esc(slotName(sl.pool))}${sl.changed ? ' <b class="ad-flag">Changed</b>' : ""}</legend>
          <div class="ad-odds-head" aria-hidden="true"><span>Pulls</span><span>Normal</span><span>Chance (%)</span></div>
          ${sl.now.map(([pool, p]) => {
            const base = sl.base.find(([k]) => k === pool)?.[1] ?? 0;
            return `<label class="ad-odds-row"><span>${esc(poolName(pool))}</span><span class="ad-odds-base">${pctText(base)}</span>
              <input class="ad-input" name="t${sl.i}:${esc(pool)}" type="number" min="0" max="100" step="any" value="${p}" inputmode="decimal" aria-label="${esc(poolName(pool))} chance in the ${esc(slotName(sl.pool).toLowerCase())}" /></label>`;
          }).join("")}</fieldset>`).join("")}
        <p class="ad-note ad-wide">Each slot is scaled to add up to 100% when you save. The return is the average sell value of what a pack pulls, against its normal price.</p>
        <button class="ghost" type="button" data-ad-oddstry${busy ? " disabled" : ""}>Preview the return</button>
        <button class="solid" type="submit"${busy ? " disabled" : ""}>Save these rates</button>
        ${changed ? `<button class="ghost" type="button" data-ad-oddsreset${busy ? " disabled" : ""}>Back to normal rates</button>` : ""}
      </form>`;
    const saleState = { on: "On now", scheduled: "Starts later", ended: "Ended" };
    return `<section class="ad-sec" aria-labelledby="ad-od-h"><h2 class="ad-h" id="ad-od-h">Pull rates</h2>
        <p class="ad-note">Changes what packs, boxes and battles pull, and what the odds pages show. Mystery tins keep their own shelves and the 95% cap.</p>
        <label class="ad-field"><span>Set</span><select class="ad-input" data-ad-oddsset><option value="">Pick a set</option>
          ${shopSets.map((x) => `<option value="${esc(x.id)}"${x.id === oddsSet ? " selected" : ""}>${esc(x.name)}${x.changed ? " (changed)" : ""}</option>`).join("")}</select></label>
        ${oddsBody}</section>
      ${boostsSection()}
      <form class="ad-sec ad-grid" data-ad-sale aria-labelledby="ad-sl-h"><h2 class="ad-h ad-wide" id="ad-sl-h">Pack sales</h2>
        <p class="ad-note ad-wide">Takes a share off a set's pack price, everywhere packs are bought. Boxes and other sealed products keep their price.</p>
        <label class="ad-field"><span>Set</span><select class="ad-input" name="set" required><option value="*">Every set</option>
          ${sales.sets.map((x) => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join("")}</select></label>
        <label class="ad-field"><span>Off (%)</span><input class="ad-input" name="pct" type="number" min="5" max="90" step="1" value="20" required /></label>
        <label class="ad-field"><span>Starts (empty is now)</span><input class="ad-input" name="from" type="datetime-local" /></label>
        <label class="ad-field"><span>Ends</span><input class="ad-input" name="until" type="datetime-local" required /></label>
        <button class="solid" type="submit"${busy ? " disabled" : ""}>Start the sale</button></form>
      <section class="ad-sec" aria-labelledby="ad-sls-h"><h2 class="ad-h" id="ad-sls-h">Sales</h2>
        ${sales.sales.length ? `<ul class="ad-rows">${sales.sales.map((x) => `<li class="rt-row"><span class="rt-row-lab">${num(x.pct)}% off</span>
          <span class="rt-row-name">${esc(x.name)}<small>${esc(saleState[x.state] || x.state)}, ${x.from ? `${esc(when(x.from))} to ` : "until "}${esc(when(x.until))}</small></span>
          <span class="rt-row-val">${x.state === "ended" ? "" : `<button class="ghost sm" type="button" data-ad-saleend="${esc(x.id)}">End it</button>`}</span></li>`).join("")}</ul>`
          : `<p class="ad-note">No sales yet.</p>`}</section>`;
  }
  function boostsSection() {
    if (!boosts) return "";
    const k = boosts.kinds;
    const state = { on: "On now", scheduled: "Starts later", ended: "Ended" };
    const what = (b) => (b.kind === "jar" ? `Coin jar ${b.value}x` : `Grading ${b.value}% off`);
    return `<form class="ad-sec ad-grid" data-ad-boost aria-labelledby="ad-bo-h"><h2 class="ad-h ad-wide" id="ad-bo-h">Boosts</h2>
        <p class="ad-note ad-wide">A stretch of time when the coin jar fills faster or grading costs less. It shows in the strip at the top of the site while it's on. Separate from the weekly events, which stay off.</p>
        <label class="ad-field"><span>What</span><select class="ad-input" name="kind">${Object.entries(k).map(([key, v]) => `<option value="${key}">${esc(v.name)} (${v.min}${v.unit} to ${v.max}${v.unit})</option>`).join("")}</select></label>
        <label class="ad-field"><span>How much (x for the jar, % off for grading)</span><input class="ad-input" name="value" type="number" step="0.05" min="1.25" max="75" value="2" required /></label>
        <label class="ad-field"><span>Starts (empty is now)</span><input class="ad-input" name="from" type="datetime-local" /></label>
        <label class="ad-field"><span>Ends</span><input class="ad-input" name="until" type="datetime-local" required /></label>
        <label class="ad-field ad-wide"><span>What the strip says (empty writes it for you)</span><input class="ad-input" name="note" maxlength="140" placeholder="Double coin jar all weekend" /></label>
        <button class="solid" type="submit"${busy ? " disabled" : ""}>Start the boost</button>
        ${boosts.boosts.length ? `<ul class="ad-rows ad-wide">${boosts.boosts.map((b) => `<li class="rt-row"><span class="rt-row-lab">${esc(what(b))}</span>
          <span class="rt-row-name">${esc(b.note)}<small>${esc(state[b.state] || b.state)}, ${b.from ? `${esc(when(b.from))} to ` : "until "}${esc(when(b.until))}</small></span>
          <span class="rt-row-val">${b.state === "ended" ? "" : `<button class="ghost sm" type="button" data-ad-boostend="${esc(b.id)}">End it</button>`}</span></li>`).join("")}</ul>` : ""}</form>`;
  }
  function oddsTables() {
    const f = root.querySelector("[data-ad-odds]");
    const tables = {};
    for (const el of f?.elements || []) {
      const m = el.name?.match(/^t(\d+):(.+)$/);
      if (m) (tables[m[1]] ||= []).push([m[2], Number(el.value) || 0]);
    }
    return tables;
  }
  async function loadOdds() {
    odds = null;
    oddsTry = null;
    paint();
    if (!oddsSet) return;
    try { odds = await api(`/api/admin/odds?set=${encodeURIComponent(oddsSet)}`); } catch (err) { fail(err); }
    paint();
  }

  // ---- Mail, giveaways, Discord -----------------------------------------------------------------------------------
  function mailPage() {
    if (!mailBox || !catalog) return skel();
    const m = mailMode;
    const seg = `<div class="ad-seg" role="radiogroup" aria-label="What to send">${[["message", "Message"], ["giveaway", "Giveaway"], ["discord", "Discord post"]].map(([v, l]) =>
      `<button type="button" class="rt-word${m === v ? " on" : ""}" role="radio" aria-checked="${m === v}" data-ad-mailmode="${v}">${l}</button>`).join("")}</div>`;
    let form = "";
    if (m === "message") {
      form = `<form class="ad-sec ad-new" data-ad-mail data-ad-keep aria-labelledby="ad-ml-h"><h2 class="ad-h" id="ad-ml-h">Send a message</h2>
        <p class="ad-note">It lands in the player's Mail on the site. Add a gift and they claim it from the message, once.</p>
        <div class="ad-grid">
          <label class="ad-field"><span>To</span><input class="ad-input" name="to" placeholder="handle, or everyone" required autocomplete="off" spellcheck="false" /></label>
          <label class="ad-field"><span>Keep it up for (days, empty is always)</span><input class="ad-input" name="days" type="number" min="1" max="365" /></label>
          <label class="ad-field ad-wide"><span>Subject</span><input class="ad-input" name="subject" maxlength="80" required /></label>
          <label class="ad-field ad-wide"><span>Message</span><textarea class="ad-input ad-text" name="body" rows="5" maxlength="2000" required></textarea></label>
        </div>
        ${prizeEditor()}
        <button class="solid rt-go" type="submit"${busy ? " disabled" : ""}>Send</button></form>`;
    } else if (m === "giveaway") {
      form = `<form class="ad-sec ad-new" data-ad-give data-ad-keep aria-labelledby="ad-gv-h"><h2 class="ad-h" id="ad-gv-h">Run a giveaway</h2>
        <p class="ad-note">Picks winners at random from players who played recently (never you, bots, test accounts or banned players). Each winner gets a message with the prize to claim.</p>
        <div class="ad-grid">
          <label class="ad-field"><span>Name</span><input class="ad-input" name="name" maxlength="60" required placeholder="Weekend giveaway" /></label>
          <label class="ad-field"><span>Winners</span><input class="ad-input" name="winners" type="number" min="1" max="100" value="3" /></label>
          <label class="ad-field"><span>Played in the last (days)</span><input class="ad-input" name="activeDays" type="number" min="1" max="365" value="7" /></label>
          <label class="ad-field"><span>Post the winners to Discord</span><select class="ad-input" name="announce"><option value="">No</option>
            ${(channels || []).filter((c) => c.ready).map((c) => `<option value="${c.key}">${esc(c.name)}</option>`).join("")}</select></label>
          <label class="ad-field ad-wide"><span>Message to winners <small>optional</small></span><textarea class="ad-input ad-text" name="body" rows="3" maxlength="2000" placeholder="Congrats! You were picked..."></textarea></label>
        </div>
        ${prizeEditor()}
        <button class="solid rt-go" type="submit"${busy ? " disabled" : ""}>Pick the winners</button></form>
        ${lastGiveaway ? `<section class="ad-sec ad-made"><h2 class="ad-h">Winners of ${esc(lastGiveaway.name)}</h2>
          <p class="ad-note">Picked from ${num(lastGiveaway.pool)} players. Prize: ${esc(lastGiveaway.prize)}.${lastGiveaway.announced?.error ? ` Discord: ${esc(lastGiveaway.announced.error)}` : lastGiveaway.announced ? " Posted to Discord." : ""}</p>
          <ul class="ad-rows">${lastGiveaway.winners.map((h) => `<li class="rt-row"><span class="rt-row-name"><a class="tlink" href="/admin/players/${esc(h)}" data-ad-link>@${esc(h)}</a></span></li>`).join("")}</ul>
          <button class="ghost sm" type="button" data-ad-copy="${esc(lastGiveaway.winners.map((h) => "@" + h).join(", "))}">Copy the winners</button></section>` : ""}`;
    } else {
      const ready = (channels || []).filter((c) => c.ready);
      form = `<form class="ad-sec" data-ad-discord aria-labelledby="ad-dc-h"><h2 class="ad-h" id="ad-dc-h">Post to Discord</h2>
        ${ready.length ? `<p class="ad-note">Posts as poke-pack.rip. Nobody gets pinged.</p>
          <label class="ad-field"><span>Channel</span><select class="ad-input" name="channel">${ready.map((c) => `<option value="${c.key}">${esc(c.name)}</option>`).join("")}</select></label>
          <label class="ad-field"><span>Message</span><textarea class="ad-input ad-text" name="text" rows="5" maxlength="1900" required></textarea></label>
          <button class="solid rt-go" type="submit"${busy ? " disabled" : ""}>Post</button>`
        : `<p class="ad-note">No Discord channel is set up on the site yet.</p>`}</form>`;
    }
    const past = m === "giveaway" ? (giveaways || []).map((g) => `<li class="rt-row"><span class="rt-row-lab">${esc(when(g.at))}</span>
        <span class="rt-row-name">${esc(g.name)}<small>${g.winners.map((h) => "@" + esc(h)).join(", ")}: ${esc(g.prize)}</small></span>
        <span class="rt-row-val"><small>${num(g.claimed)}/${num(g.winners.length)} claimed</small></span></li>`)
      : m === "message" ? mailBox.map((x) => `<li class="rt-row"><span class="rt-row-lab">${esc(when(x.at))}</span>
        <span class="rt-row-name">${esc(x.subject)}<small>${x.everyone ? "Everyone" : `@${esc(x.to || "?")}`}${x.gift ? `, gift: ${esc(x.gift)}` : ""}</small></span>
        <span class="rt-row-val"><small>${num(x.reads)} read${x.claims != null ? `, ${num(x.claims)} claimed` : ""}</small></span></li>`) : [];
    return `${seg}${form}${past.length ? `<section class="ad-sec" aria-labelledby="ad-past-h"><h2 class="ad-h" id="ad-past-h">${m === "giveaway" ? "Past giveaways" : "Sent"}</h2><ul class="ad-rows">${past.join("")}</ul></section>` : ""}`;
  }

  // ---- Reports -----------------------------------------------------------------------------------------------------
  function reportsPage() {
    const seg = `<div class="ad-seg" role="radiogroup" aria-label="Which reports">${[["open", "To look at"], ["done", "Handled"]].map(([v, l]) =>
      `<button type="button" class="rt-word${reportsStatus === v ? " on" : ""}" role="radio" aria-checked="${reportsStatus === v}" data-ad-repstatus="${v}">${l}</button>`).join("")}</div>`;
    if (!reports) return seg + skel();
    return `${seg}<section class="ad-sec" aria-labelledby="ad-rp-h"><h2 class="ad-h" id="ad-rp-h">${reportsStatus === "open" ? "Reports to look at" : "Handled reports"}</h2>
      ${reports.length ? `<ul class="ad-rows ad-reports">${reports.map((r) => `<li class="rt-row ad-report"><span class="rt-row-lab">${esc(when(r.at))}</span>
        <span class="rt-row-name"><a class="tlink" href="/admin/players/${esc(r.target)}" data-ad-link>@${esc(r.target)}</a>: ${esc(r.reasonText)}
          <small>from @${esc(r.reporter || "?")}${r.where ? `, on their ${esc(r.where)}` : ""}${r.against > 1 ? `, <b class="ad-flag">${num(r.against)} reports about them</b>` : ""}</small>
          ${r.note ? `<q class="ad-quote">${esc(r.note)}</q>` : ""}${r.outcome ? `<small>Outcome: ${esc(r.outcome)}</small>` : ""}</span>
        <span class="rt-row-val">${r.status === "open"
          ? `<input class="ad-input ad-outcome" data-ad-outcome="${r.id}" maxlength="200" placeholder="What you did (optional)" aria-label="Outcome" /><button class="ghost sm" type="button" data-ad-repdone="${r.id}">Done</button>`
          : `<button class="ghost sm" type="button" data-ad-repopen="${r.id}">Reopen</button>`}</span></li>`).join("")}</ul>`
        : `<p class="ad-note">${reportsStatus === "open" ? "Nothing to look at. Players report from someone's profile." : "None yet."}</p>`}</section>`;
  }

  // ---- Alts (on the Players page) ----------------------------------------------------------------------------------
  function altsSection() {
    return `<section class="ad-sec" aria-labelledby="ad-alt-h"><div class="ad-sec-head"><h2 class="ad-h" id="ad-alt-h">Might be the same person</h2>
        ${alts ? "" : `<button class="ghost sm" type="button" data-ad-alts>Look</button>`}</div>
      <p class="ad-note">From the last 60 days: the same device and place, value running one way in trades, coinflips against each other. The site keeps no IP addresses, so treat these as leads, not proof.</p>
      ${!alts ? "" : alts.length ? `<ul class="ad-rows">${alts.map((p) => `<li class="rt-row${p.strong ? " is-flag" : ""}"><span class="rt-row-lab">Score ${num(p.score)}</span>
        <span class="rt-row-name"><a class="tlink" href="/admin/players/${esc(p.a)}" data-ad-link>@${esc(p.a)}</a> and <a class="tlink" href="/admin/players/${esc(p.b)}" data-ad-link>@${esc(p.b)}</a>
          <small>${p.why.map(esc).join(". ")}</small></span></li>`).join("")}</ul>` : `<p class="ad-note">Nothing stands out.</p>`}</section>`;
  }

  // ---- Casino watch ------------------------------------------------------------------------------------------------
  function casinoPage() {
    const days = `<select class="ad-input ad-days" data-ad-days aria-label="Over">${[[1, "Last 24 hours"], [7, "Last 7 days"], [30, "Last 30 days"]].map(([d, l]) => `<option value="${d}"${d === casinoDays ? " selected" : ""}>${l}</option>`).join("")}</select>`;
    if (!casino) return `<section class="ad-sec"><div class="ad-sec-head"><h2 class="ad-h">House</h2>${days}</div>${skel()}</section>`;
    const signed = (c) => (c == null ? "" : `<b class="${c >= 0 ? "ad-up" : "ad-down"}">${c > 0 ? "+" : ""}${coinText(c)}</b>`);
    return `<section class="ad-sec" aria-labelledby="ad-h-h"><div class="ad-sec-head"><h2 class="ad-h" id="ad-h-h">House</h2>${days}</div>
        <ul class="ad-rows">${casino.games.map((g) => `<li class="rt-row"><span class="rt-row-lab">${num(g.plays)}</span>
          <span class="rt-row-name">${esc(g.name)}<small>${[`${num(g.plays)} played`, g.volume ? coinText(g.volume) : "", g.wins != null ? `${num(g.wins)} won` : ""].filter(Boolean).join(", ")}</small></span>
          <span class="rt-row-val">${g.house == null ? '<small class="ad-note">between players</small>' : signed(g.house)}</span></li>`).join("")}</ul>
        <p class="ad-note">Plus means the house is up. Test accounts aren't counted.</p></section>
      <section class="ad-sec" aria-labelledby="ad-w-h"><h2 class="ad-h" id="ad-w-h">Biggest winners against the house</h2>
        ${casino.winners.length ? `<ul class="ad-rows">${casino.winners.map((w) => `<li class="rt-row"><span class="rt-row-lab">${num(w.plays)} plays</span>
          <span class="rt-row-name"><a class="tlink" href="/admin/players/${esc(w.handle)}" data-ad-link>@${esc(w.handle)}</a></span><span class="rt-row-val">${signed(w.net)}</span></li>`).join("")}</ul>` : `<p class="ad-note">Nobody played.</p>`}</section>
      <section class="ad-sec" aria-labelledby="ad-f-h"><h2 class="ad-h" id="ad-f-h">Same two players flipping</h2>
        <p class="ad-note">Pairs with 4 or more flips against each other. Marked when it's 6 or more and 500+ coins ran one way, which can be one account feeding another.</p>
        ${casino.pairs.length ? `<ul class="ad-rows">${casino.pairs.map((r) => `<li class="rt-row${r.flagged ? " is-flag" : ""}"><span class="rt-row-lab">${num(r.flips)} flips</span>
          <span class="rt-row-name"><a class="tlink" href="/admin/players/${esc(r.a)}" data-ad-link>@${esc(r.a)}</a> and <a class="tlink" href="/admin/players/${esc(r.b)}" data-ad-link>@${esc(r.b)}</a>${r.flagged ? '<small><b class="ad-flag">Look at this</b></small>' : ""}</span>
          <span class="rt-row-val"><small>${coinText(Math.abs(r.toA))} to @${esc(r.toA >= 0 ? r.a : r.b)}</small></span></li>`).join("")}</ul>` : `<p class="ad-note">None.</p>`}</section>`;
  }

  // ---- Site --------------------------------------------------------------------------------------------------------
  function sitePage() {
    if (!site) return skel();
    const b = site.banner;
    const tone = (v, l) => `<option value="${v}"${(b?.tone || "info") === v ? " selected" : ""}>${l}</option>`;
    return `<form class="ad-sec ad-grid" data-ad-banner aria-labelledby="ad-bn-h"><h2 class="ad-h ad-wide" id="ad-bn-h">Banner</h2>
        <p class="ad-note ad-wide">${b ? `Up now${b.until ? ` until ${esc(when(b.until))}` : ""}.` : "No banner up."} It shows across the top of every page. Players can close it.</p>
        <label class="ad-field ad-wide"><span>Text</span><input class="ad-input" name="text" maxlength="200" required value="${esc(b?.text || "")}" placeholder="Double XP all weekend" /></label>
        <label class="ad-field"><span>Look</span><select class="ad-input" name="tone">${tone("info", "Plain")}${tone("party", "Party")}${tone("warn", "Warning")}</select></label>
        <label class="ad-field"><span>Hours (empty: until I take it down)</span><input class="ad-input" name="hours" type="number" min="1" max="2160" step="1" /></label>
        <label class="ad-field"><span>Link (optional)</span><input class="ad-input" name="link" value="${esc(b?.link || "")}" placeholder="/redeem" /></label>
        <label class="ad-field"><span>Link words</span><input class="ad-input" name="linkLabel" maxlength="30" value="${esc(b?.linkLabel || "")}" placeholder="Take a look" /></label>
        <button class="solid" type="submit"${busy ? " disabled" : ""}>Put it up</button>
        ${b ? `<button class="ghost" type="button" data-ad-bannerclear>Take it down</button>` : ""}</form>
      <form class="ad-sec ad-grid" data-ad-maint aria-labelledby="ad-mt-h"><h2 class="ad-h ad-wide" id="ad-mt-h">Maintenance mode</h2>
        <p class="ad-note ad-wide">${site.maintenance.on ? '<b class="ad-flag">On now.</b> ' : ""}Players can still look around and sign in, but nothing they do saves. You can still do everything.</p>
        <label class="ad-field ad-wide"><span>What they see</span><input class="ad-input" name="message" maxlength="200" value="${esc(site.maintenance.message || "")}" placeholder="The site is down for a quick fix. Back soon." /></label>
        <button class="solid" type="submit" name="on" value="${site.maintenance.on ? "0" : "1"}"${busy ? " disabled" : ""}>${site.maintenance.on ? "Turn it off" : "Turn it on"}</button></form>
      <section class="ad-sec" aria-labelledby="ad-ft-h"><h2 class="ad-h" id="ad-ft-h">Pause a feature</h2>
        <p class="ad-note">A paused feature can't be used by players. Looking still works.</p>
        <ul class="ad-rows">${site.features.filter((f) => !f.bot).map(featureRow).join("")}</ul></section>
      <section class="ad-sec" aria-labelledby="ad-bt-h"><h2 class="ad-h" id="ad-bt-h">Bots</h2>
        <p class="ad-note">Switch a bot off and players can't bring it in. Games between players carry on.</p>
        <ul class="ad-rows">${site.features.filter((f) => f.bot).map(featureRow).join("")}</ul></section>`;
  }
  function featureRow(f) {
    return `<li class="rt-row${f.paused ? " is-flag" : ""}"><span class="rt-row-name">${esc(f.name)}${f.paused ? '<small><b class="ad-flag">Paused</b></small>' : ""}</span>
          <span class="rt-row-val"><button class="ghost sm" type="button" data-ad-pause="${esc(f.key)}" data-paused="${f.paused ? "1" : "0"}">${f.paused ? (f.bot ? "Switch on" : "Resume") : (f.bot ? "Switch off" : "Pause")}</button></span></li>`;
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
      else if (tab === "players" && handle) player = await api(`/api/admin/players/${encodeURIComponent(handle)}`);
      else if (tab === "players") players = (await api(`/api/admin/players?q=${encodeURIComponent(playerQ)}`)).players;
      else if (tab === "casino") casino = await api(`/api/admin/casino?days=${casinoDays}`);
      else if (tab === "site") site = await api("/api/admin/site");
      else if (tab === "mail") {
        const [box, gv, ch, cat] = await Promise.all([api("/api/admin/mail"), api("/api/admin/giveaways"), api("/api/admin/discord"), catalog ? null : api("/api/admin/catalog")]);
        mailBox = box.mail;
        giveaways = gv.giveaways;
        channels = ch.channels;
        if (cat) catalog = cat;
      } else if (tab === "shop") {
        const [o, sl, bo] = await Promise.all([api("/api/admin/odds"), api("/api/admin/sales"), api("/api/admin/boosts")]);
        shopSets = o.sets;
        sales = sl;
        boosts = bo;
        if (oddsSet && !odds) odds = await api(`/api/admin/odds?set=${encodeURIComponent(oddsSet)}`);
      } else if (tab === "prices") [locks, fixedCards] = await Promise.all([api("/api/admin/locks").then((r) => r.locks), api("/api/admin/cards").then((r) => r.cards)]);
      else if (tab === "backups") backups = await api("/api/admin/backup");
      else if (tab === "reports") reports = (await api(`/api/admin/reports?status=${reportsStatus}`)).reports;
      else if (tab === "log") log = (await api("/api/admin/audit")).log;
      else if (tab === "economy") [econ, top] = await Promise.all([api(`/api/admin/economy?days=${econDays}`), api("/api/admin/players-top")]);
      else if (tab === "errors") errors = await api("/api/admin/errors");
    } catch (err) {
      if (err?.status === 404 && tab === "players" && handle) { player = null; fail(err); deps.navigate("/admin/players"); return; }
      if (err?.status === 404) { deps.isOwner = () => false; }
      else fail(err);
    }
    paint();
  }

  // Keep the typed chances across the repaint a preview makes.
  function keepOdds() {
    const f = root.querySelector("[data-ad-odds]");
    return f ? Object.fromEntries([...f.elements].filter((el) => el.name).map((el) => [el.name, el.value])) : null;
  }
  function restoreOdds(vals) {
    const f = root.querySelector("[data-ad-odds]");
    if (!f || !vals) return;
    for (const el of f.elements) if (el.name in vals) el.value = vals[el.name];
  }

  // Keep what's typed in the new-promo form when a picker repaints it.
  function keepForm() {
    const f = root.querySelector("[data-ad-keep]");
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
    const f = root.querySelector("[data-ad-keep]");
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
    if (e.target.matches("[data-ad-priceq]")) {
      clearTimeout(searchTimer);
      const q = e.target.value;
      searchTimer = setTimeout(async () => {
        try { priceHits = q.trim().length < 2 ? [] : deps.searchCards(await deps.loadCardIndex(), q, { limit: 8 }).hits; } catch { priceHits = []; }
        const ul = root.querySelector("[data-ad-pricehits]");
        if (ul) ul.innerHTML = priceHits.map((c) => `<li><button type="button" class="ad-hit" data-ad-pricepick="${esc(c.id)}"><img src="${esc(c.image)}" alt="" loading="lazy" width="36" height="50" />
          <span><b>${esc(c.name)}</b><small>${esc(c.setName)}, ${esc(c.number)}, ${esc(c.rarityLabel)}</small></span></button></li>`).join("");
      }, 160);
      return;
    }
    if (e.target.matches("[data-ad-pq]")) {
      clearTimeout(searchTimer);
      playerQ = e.target.value.trim();
      searchTimer = setTimeout(async () => {
        try { players = (await api(`/api/admin/players?q=${encodeURIComponent(playerQ)}`)).players; } catch (err) { fail(err); }
        const box = root.querySelector("[data-ad-plist]");
        if (box) box.innerHTML = playerRows(players);
      }, 200);
      return;
    }
    const aq = e.target.closest("[data-ad-adjqty]");
    if (aq) adjust.cards[Number(aq.dataset.adAdjqty)].qty = Math.trunc(Number(aq.value) || 0);
    const qty = e.target.closest("[data-ad-qty]");
    if (qty) draft[qty.dataset.adQty][Number(qty.dataset.i)].qty = Math.max(1, Math.floor(Number(qty.value) || 1));
  });
  root.addEventListener("change", async (e) => {
    if (e.target.name === "uses") {
      const wrap = root.querySelector("[data-ad-maxwrap]");
      if (wrap) wrap.hidden = e.target.value !== "n";
    }
    const arev = e.target.closest("[data-ad-adjrev]");
    if (arev) adjust.cards[Number(arev.dataset.adAdjrev)].reverse = arev.checked;
    if (e.target.matches("[data-ad-oddsset]")) { oddsSet = e.target.value; return loadOdds(); }
    if (e.target.matches("[data-ad-days]")) { casinoDays = Number(e.target.value) || 1; casino = null; paint(); return load(); }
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
    if (add && tab === "players") {
      const card = cardHits[Number(add.dataset.adAddcard)];
      if (card && !adjust.cards.some((x) => x.id === card.id)) adjust.cards.push({ id: card.id, name: card.name, qty: 1, reverse: false });
      cardHits = [];
      const reason = root.querySelector('[data-ad-adjust] [name="reason"]')?.value || "";
      const coins = root.querySelector('[data-ad-adjust] [name="coins"]')?.value || "";
      paint();
      root.querySelector('[data-ad-adjust] [name="reason"]').value = reason;
      root.querySelector('[data-ad-adjust] [name="coins"]').value = coins;
      root.querySelector("[data-ad-adjust] [data-ad-cardq]")?.focus();
      return;
    }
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
    const pick = e.target.closest("[data-ad-pricepick]");
    if (pick) {
      try {
        const id = encodeURIComponent(pick.dataset.adPricepick);
        [price, cardEdit] = await Promise.all([api(`/api/admin/price?id=${id}`), api(`/api/admin/card?id=${id}`).catch(() => null)]);
        priceHits = [];
        paint();
      } catch (err) { fail(err); }
      return;
    }
    const be = e.target.closest("[data-ad-boostend]");
    if (be && !busy) {
      if (be.dataset.sure !== "1") { be.dataset.sure = "1"; be.textContent = "Sure? End it"; return; }
      busy = true;
      try { boosts = await post("/api/admin/boosts/end", { id: be.dataset.adBoostend }); deps.toast?.("Boost ended."); deps.refreshSite?.(); } catch (err) { fail(err); }
      busy = false;
      paint();
      return;
    }
    const cr = e.target.closest("[data-ad-cardreset]");
    if (cr && !busy) {
      if (cr.dataset.sure !== "1") { cr.dataset.sure = "1"; cr.textContent = "Sure? Undo the fix"; return; }
      busy = true;
      try {
        cardEdit = await post("/api/admin/card/reset", { id: cr.dataset.adCardreset });
        fixedCards = (await api("/api/admin/cards")).cards;
        deps.toast?.("Back to the card's own details.");
        deps.refreshSite?.();
      } catch (err) { fail(err); }
      busy = false;
      paint();
      return;
    }
    const bk = e.target.closest("[data-ad-backup]");
    if (bk && !backupBusy) {
      backupBusy = bk.dataset.adBackup || "*";
      paint();
      try { await downloadBackup(bk.dataset.adBackup || ""); deps.toast?.("Backup downloaded."); } catch (err) { fail(err); }
      backupBusy = "";
      paint();
      return;
    }
    const ed = e.target.closest("[data-ad-econdays]");
    if (ed) {
      econDays = Number(ed.dataset.adEcondays) || 60;
      try { econ = await api(`/api/admin/economy?days=${econDays}`); } catch (err) { fail(err); }
      paint();
      return;
    }
    const eo = e.target.closest("[data-ad-erropen]");
    if (eo) { errOpen = errOpen === eo.dataset.adErropen ? "" : eo.dataset.adErropen; paint(); return; }
    const ec = e.target.closest("[data-ad-errclear]");
    if (ec && !busy) {
      const all = !ec.dataset.adErrclear;
      if (all && ec.dataset.sure !== "1") { ec.dataset.sure = "1"; ec.textContent = "Sure? Clear all"; return; }
      busy = true;
      try { errors = await post("/api/admin/errors/clear", { key: ec.dataset.adErrclear || null }); } catch (err) { fail(err); }
      busy = false;
      paint();
      return;
    }
    if (e.target.closest("[data-ad-oddstry]") && !busy) {
      busy = true;
      const key = e.target.closest("[data-ad-oddstry]");
      key.disabled = true;
      key.textContent = "Working it out";
      try { oddsTry = await post("/api/admin/odds/preview", { set: oddsSet, tables: oddsTables() }); } catch (err) { fail(err); }
      busy = false;
      const vals = keepOdds();
      paint();
      restoreOdds(vals);
      return;
    }
    if (e.target.closest("[data-ad-oddsreset]") && !busy) {
      const key = e.target.closest("[data-ad-oddsreset]");
      if (key.dataset.sure !== "1") { key.dataset.sure = "1"; key.textContent = "Sure? Back to normal"; return; }
      busy = true;
      try {
        odds = await post("/api/admin/odds/reset", { set: oddsSet });
        oddsTry = null;
        shopSets = (await api("/api/admin/odds")).sets;
        deps.toast?.("Back to normal rates.");
      } catch (err) { fail(err); }
      busy = false;
      paint();
      return;
    }
    const send = e.target.closest("[data-ad-saleend]");
    if (send && !busy) {
      if (send.dataset.sure !== "1") { send.dataset.sure = "1"; send.textContent = "Sure? End it"; return; }
      busy = true;
      try { sales = await post("/api/admin/sales/end", { id: send.dataset.adSaleend }); deps.toast?.("Sale ended."); deps.refreshSite?.(); } catch (err) { fail(err); }
      busy = false;
      paint();
      return;
    }
    const unl = e.target.closest("[data-ad-unlock]");
    if (unl) {
      try { price = await post("/api/admin/price/unlock", { id: unl.dataset.adUnlock }); locks = (await api("/api/admin/locks")).locks; deps.toast?.("Unlocked."); paint(); } catch (err) { fail(err); }
      return;
    }
    const und = e.target.closest("[data-ad-undo]");
    if (und) {
      try { undo = { kind: und.dataset.adUndo, preview: await api(`/api/admin/rollback/${und.dataset.adUndo}?id=${encodeURIComponent(und.dataset.id)}`) }; paint(); root.querySelector("[data-ad-undoform]")?.scrollIntoView({ block: "center" }); } catch (err) { fail(err); }
      return;
    }
    if (e.target.closest("[data-ad-undoclose]")) { undo = null; return paint(); }
    const mm = e.target.closest("[data-ad-mailmode]");
    if (mm) { mailMode = mm.dataset.adMailmode; return repaintForm(); }
    const rs = e.target.closest("[data-ad-repstatus]");
    if (rs) { reportsStatus = rs.dataset.adRepstatus; reports = null; paint(); return load(); }
    const rd = e.target.closest("[data-ad-repdone], [data-ad-repopen]");
    if (rd) {
      const id = rd.dataset.adRepdone || rd.dataset.adRepopen;
      const outcome = root.querySelector(`[data-ad-outcome="${id}"]`)?.value || "";
      try { await post(`/api/admin/reports/${id}`, { status: rd.dataset.adRepdone ? "done" : "open", outcome }); reports = reports.filter((r) => r.id !== id); paint(); } catch (err) { fail(err); }
      return;
    }
    if (e.target.closest("[data-ad-alts]")) {
      try { alts = (await api("/api/admin/alts")).alts; paint(); } catch (err) { fail(err); }
      return;
    }
    const arm = e.target.closest("[data-ad-adjrm]");
    if (arm) { adjust.cards.splice(Number(arm.dataset.adAdjrm), 1); return paint(); }
    const lift = e.target.closest("[data-ad-lift]");
    if (lift) {
      try { player = await post(`/api/admin/players/${encodeURIComponent(handle)}/lift`, { kind: lift.dataset.adLift }); deps.toast?.("Lifted."); paint(); } catch (err) { fail(err); }
      return;
    }
    if (e.target.closest("[data-ad-bannerclear]")) {
      try { site = await post("/api/admin/site/banner", { clear: true }); deps.toast?.("Banner down."); deps.refreshSite?.(); paint(); } catch (err) { fail(err); }
      return;
    }
    const pause = e.target.closest("[data-ad-pause]");
    if (pause) {
      try { site = await post("/api/admin/site/paused", { key: pause.dataset.adPause, paused: pause.dataset.paused !== "1" }); paint(); } catch (err) { fail(err); }
      return;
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
          rewards: rewardsFrom(data),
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
      } else if (f.matches("[data-ad-adjust]")) {
        const res = await post(`/api/admin/players/${encodeURIComponent(handle)}/adjust`, {
          coins: Number(data.get("coins")) || 0, reason: data.get("reason"),
          cards: adjust.cards.filter((c) => c.qty).map(({ id, qty, reverse }) => ({ id, qty, reverse })),
        });
        player = res;
        adjust.cards = [];
        deps.toast?.(`Done. They have ${num(res.done.coinsAfter)} coins now.`);
        paint();
      } else if (f.matches("[data-ad-sanction]")) {
        const kind = data.get("kind");
        if (kind === "ban" && f.dataset.sure !== "1") {
          f.dataset.sure = "1";
          const key = f.querySelector('[type="submit"]');
          if (key) key.textContent = "Sure? Ban them";
          return;
        }
        player = await post(`/api/admin/players/${encodeURIComponent(handle)}/sanction`, { kind, minutes: data.get("minutes"), reason: data.get("reason") });
        deps.toast?.("Done.");
        paint();
      } else if (f.matches("[data-ad-banner]")) {
        site = await post("/api/admin/site/banner", { text: data.get("text"), tone: data.get("tone"), hours: data.get("hours"), link: data.get("link"), linkLabel: data.get("linkLabel") });
        deps.toast?.("Banner up.");
        deps.refreshSite?.();
        paint();
      } else if (f.matches("[data-ad-maint]")) {
        const on = e.submitter?.value === "1";
        site = await post("/api/admin/site/maintenance", { on, message: data.get("message") });
        deps.toast?.(on ? "Maintenance on." : "Maintenance off.");
        deps.refreshSite?.();
        paint();
      } else if (f.matches("[data-ad-odds]")) {
        if (f.dataset.sure !== "1") {
          f.dataset.sure = "1";
          const key = f.querySelector('[type="submit"]');
          if (key) key.textContent = "Sure? Save for everyone";
          return;
        }
        odds = await post("/api/admin/odds", { set: oddsSet, tables: oddsTables() });
        oddsTry = null;
        shopSets = (await api("/api/admin/odds")).sets;
        deps.toast?.("Pull rates saved. Live within a minute.");
        deps.refreshSite?.();
        paint();
      } else if (f.matches("[data-ad-boost]")) {
        boosts = await post("/api/admin/boosts", { kind: data.get("kind"), value: Number(data.get("value")), from: fromInput(data.get("from")), until: fromInput(data.get("until")), note: data.get("note") });
        deps.toast?.("Boost saved.");
        deps.refreshSite?.();
        paint();
      } else if (f.matches("[data-ad-cardfix]")) {
        cardEdit = await post("/api/admin/card", { id: cardEdit.card.id, name: data.get("name"), rarity: data.get("rarity"), pullWeight: data.get("pullWeight"), noPack: data.get("noPack") === "on", reason: data.get("reason") });
        fixedCards = (await api("/api/admin/cards")).cards;
        deps.toast?.("Card fixed.");
        deps.refreshSite?.();
        paint();
      } else if (f.matches("[data-ad-sale]")) {
        sales = await post("/api/admin/sales", { set: data.get("set"), pct: Number(data.get("pct")), from: fromInput(data.get("from")), until: fromInput(data.get("until")) });
        deps.toast?.("Sale saved.");
        deps.refreshSite?.();
        paint();
      } else if (f.matches("[data-ad-lock]")) {
        price = await post("/api/admin/price/lock", { id: price.card.id, coins: Number(data.get("coins")), reason: data.get("reason") });
        locks = (await api("/api/admin/locks")).locks;
        deps.toast?.("Price locked.");
        paint();
      } else if (f.matches("[data-ad-undoform]")) {
        if (f.dataset.sure !== "1") {
          f.dataset.sure = "1";
          const key = f.querySelector('[type="submit"]');
          if (key) key.textContent = "Sure? Undo it";
          return;
        }
        const preview = await post(`/api/admin/rollback/${undo.kind}`, { id: undo.preview.id, reason: data.get("reason") });
        undo = { ...undo, preview };
        player = await api(`/api/admin/players/${encodeURIComponent(handle)}`);
        deps.toast?.("Undone.");
        paint();
      } else if (f.matches("[data-ad-mail]")) {
        const to = String(data.get("to") || "").trim();
        const res = await post("/api/admin/mail", { to: /^everyone$/i.test(to) ? "everyone" : to, subject: data.get("subject"), body: data.get("body"), days: data.get("days"), rewards: rewardsFrom(data) });
        mailBox = res.mail;
        clearDraft();
        deps.toast?.(res.done.everyone ? "Sent to everyone." : `Sent to @${res.done.to}.`);
        paint();
      } else if (f.matches("[data-ad-give]")) {
        if (f.dataset.sure !== "1") {
          f.dataset.sure = "1";
          const key = f.querySelector('[type="submit"]');
          if (key) key.textContent = `Sure? Pick ${data.get("winners")} now`;
          return;
        }
        const res = await post("/api/admin/giveaways", { name: data.get("name"), winners: Number(data.get("winners")), activeDays: Number(data.get("activeDays")),
          body: data.get("body") || undefined, announce: data.get("announce") || undefined, rewards: rewardsFrom(data) });
        lastGiveaway = res.done;
        giveaways = res.giveaways;
        clearDraft();
        paint();
        window.scrollTo({ top: 0 });
      } else if (f.matches("[data-ad-discord]")) {
        if (f.dataset.sure !== "1") {
          f.dataset.sure = "1";
          const key = f.querySelector('[type="submit"]');
          if (key) key.textContent = "Sure? Post it";
          return;
        }
        await post("/api/admin/discord", { channel: data.get("channel"), text: data.get("text") });
        deps.toast?.("Posted to Discord.");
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
      // A repaint while busy drew every key disabled; free them all, not only the one on the form that was sent.
      for (const key of root.querySelectorAll('[type="submit"][disabled]')) key.disabled = false;
    }
  });

  return {
    show(path = "/admin") {
      const m = String(path).match(/^\/admin(?:\/(promos|players|casino|prices|shop|site|mail|reports|beta|test|economy|backups|errors|log))?(?:\/([a-z0-9_]{1,18}))?$/);
      tab = m?.[1] || "";
      promoId = tab === "promos" && /^[a-f0-9]{18}$/.test(m?.[2] || "") ? m[2] : "";
      const nextHandle = tab === "players" ? m?.[2] || "" : "";
      if (nextHandle !== handle) { adjust.cards = []; undo = null; }
      handle = nextHandle;
      paint();
      load();
    },
  };
}
