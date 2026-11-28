/* BETA TESTING: the casino's invite-only games (worker/beta.js settles every one).

   /casino/beta     join with an invite code, the perks, the games; the owner makes codes here
   /casino/tins     Mystery Tins: a themed tin, one card out

   The page only asks and shows. Every stake, roll and payout is the Worker's. */
import { api, esc, coinTag, uuid } from "./casino-kit.js";
import { BETA_GAMES, BETA_RULES, TIN_MAX_OPEN, TIN_TIERS } from "./beta-rules.js?v=8";
import { slabHTML } from "./slab.js?v=3";

const fmtX = (m) => `${Number(m || 0).toFixed(2)}x`;
const num = (v) => Number(v).toLocaleString("en-US", { maximumFractionDigits: 2 });
const post = (path, body) => api(path, { method: "POST", body: JSON.stringify(body) });

// ---- Art ---------------------------------------------------------------------------------
const ART = {
  tins: `<svg viewBox="0 0 70 70" aria-hidden="true"><g stroke="var(--k0)" stroke-width="2.5"><rect x="8" y="22" width="54" height="34" fill="var(--cy)"/><rect x="5" y="14" width="60" height="10" fill="var(--yel)"/></g><circle cx="35" cy="39" r="7" fill="var(--box)" stroke="var(--k0)" stroke-width="2.5"/></svg>`,
};

/** The stake field every game uses: a number with half and double keys. */
const stakeField = (id, value) => `<label class="bz-field"><span>Stake</span>
  <span class="bz-stake"><input id="${id}" class="bz-input" type="number" inputmode="decimal" min="${BETA_RULES.minStake}" max="${BETA_RULES.maxStake}" step="1" value="${esc(value)}" />
  <button type="button" class="ghost sm" data-stake="half">Half</button><button type="button" class="ghost sm" data-stake="double">2x</button></span></label>`;
function wireStake(root) {
  root.addEventListener("click", (e) => {
    const b = e.target.closest("[data-stake]");
    if (!b) return;
    const input = b.closest(".bz-stake").querySelector("input");
    const v = Number(input.value) || BETA_RULES.minStake;
    const next = b.dataset.stake === "half" ? Math.floor(v / 2) : v * 2;
    input.value = String(Math.max(BETA_RULES.minStake, Math.min(BETA_RULES.maxStake, next)));
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const readStake = (root, id) => Number(root.querySelector(`#${id}`)?.value);

/** A page module: show/hide around a paint function, with the shared plumbing. */
function page(ctx, root, key, impl) {
  let visible = false;
  const state = { busy: false };
  const fail = (err) => {
    if (err?.payload?.needBeta) {
      ctx.toast?.("Enter an invite code to play the beta games.");
      return ctx.navigate("/casino/beta");
    }
    ctx.toast?.(err?.message || "Something went wrong.");
  };
  const apply = (res) => {
    if (res?.save) ctx.applySave?.(res.save);
    if (res?.serverNow) ctx.clock.sync(res.serverNow);
    return res;
  };
  const head = (title, extra = "") => `<header class="cs-head bz-head"><a class="bz-back" href="/casino/beta" data-bt-link>Beta testing</a>
    <h1 class="page-title">${esc(title)} <span class="rt-tag bz-tag">Beta</span></h1>${extra}</header>`;
  const api2 = { state, fail, apply, head, visible: () => visible, root, ctx };
  root.addEventListener("click", (e) => {
    const a = e.target.closest("[data-bt-link]");
    if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
    e.preventDefault();
    ctx.navigate(a.getAttribute("href"));
  });
  wireStake(root);
  const mod = impl(api2);
  return {
    show(id) {
      visible = true;
      if (!ctx.user?.()) {
        root.innerHTML = `<div class="cs-page bz-page">${head(BETA_GAMES.find((g) => g.key === key)?.title || "Beta testing")}
          <div class="rt-box bz-box"><p>Sign in to play the beta games.</p><button type="button" class="solid rt-go" data-bt-signin>Sign in</button></div></div>`;
        root.querySelector("[data-bt-signin]").onclick = () => ctx.signIn?.();
        return;
      }
      mod.show(id);
    },
    hide() {
      visible = false;
      mod.hide?.();
    },
  };
}

// ---- The beta home -------------------------------------------------------------------------
function homePage(ctx, root) {
  return page(ctx, root, "beta", (p) => {
    let data = null;
    const perks = `<ul class="bz-perks">
      <li><b>Beta badge</b><span>A Beta tag beside your name on your profile.</span></li>
      <li><b>Beta Tester frame</b><span>An avatar frame only testers can wear. Pick it in Settings, Look.</span></li>
      <li><b>Early access</b><span>Play new casino games before everyone else, and help shape them.</span></li></ul>`;
    const tiles = () => `<ul class="hub-games bz-games" aria-label="Beta games">${BETA_GAMES.map((g) => `<li class="hub-tile" data-game="${g.key}">
      <a class="hub-game" href="${g.href}" data-bt-link><span class="hub-game-art" aria-hidden="true"><span class="hub-game-obj bz-art">${ART[g.key]}</span></span>
      <span class="hub-game-copy"><b>${esc(g.title)}</b><span>${esc(g.line)}</span></span><i class="hub-game-go" aria-hidden="true"></i></a></li>`).join("")}</ul>`;
    const codeRow = (c) => `<div class="rt-row bz-code-row${c.revoked ? " is-off" : ""}"><span class="rt-row-lab">${c.uses}/${c.maxUses}</span>
      <span class="rt-row-name"><code>${esc(c.code)}</code><small>${c.revoked ? "Turned off" : c.uses >= c.maxUses ? "Used up" : `${c.maxUses - c.uses} left`}${c.note ? `, ${esc(c.note)}` : ""}</small></span>
      <span class="rt-row-val">${c.revoked ? "" : `<button type="button" class="ghost sm" data-copy="${esc(c.code)}">Copy</button><button type="button" class="ghost sm" data-revoke="${esc(c.code)}">Turn off</button>`}</span></div>`;
    const admin = () => data?.admin ? `<section class="rt-box bz-box bz-admin" aria-labelledby="bz-codes"><h2 class="cs-h" id="bz-codes">Invite codes</h2>
      <p class="bz-note">Only you see this. Make a code, send it to someone, and they type it here to join. Only code holders can play; your account is always in.</p>
      <form class="bz-make" data-make>
        <label class="bz-field"><span>Codes</span><input class="bz-input" name="count" type="number" min="1" max="20" value="1" /></label>
        <label class="bz-field"><span>Uses each</span><input class="bz-input" name="uses" type="number" min="1" max="500" value="1" /></label>
        <label class="bz-field bz-wide"><span>Note</span><input class="bz-input" name="note" maxlength="60" placeholder="Who it's for" /></label>
        <button class="solid" type="submit">Make codes</button></form>
      <div class="bz-codes">${(data.codes || []).length ? data.codes.map(codeRow).join("") : `<p class="bz-note">No codes yet.</p>`}</div></section>` : "";
    // Test mode (worker/test-mode.js): the owner's forced results, on a separate test account. Only the owner gets an answer.
    let tm = null;
    const opt = (list, labels, cur) => list.map((v) => `<option value="${v}"${v === cur ? " selected" : ""}>${esc(labels[v] || v)}</option>`).join("");
    const testBox = () => tm ? `<section class="rt-box bz-box bz-admin" aria-labelledby="bz-test"><h2 class="cs-h" id="bz-test">Test mode</h2>
      <p class="bz-note">Only you see this. When it's on you play on a separate test account that looks like yours, with test coins. Nothing you do there reaches your real account, Live rips, rankings, the Discord feed or other players. Trades, jackpots, battles, Rocket and flips against players are off while it's on.</p>
      <form class="bz-make" data-test>
        <label class="bz-field"><span>Test mode</span><select class="bz-input" name="enabled">${opt(["off", "on"], { off: "Off", on: "On" }, tm.enabled ? "on" : "off")}</select></label>
        <label class="bz-field"><span>Casino</span><select class="bz-input" name="casino">${opt(tm.modes.casino, { fair: "Normal odds", win: "Always win", lose: "Always lose" }, tm.casino)}</select></label>
        <label class="bz-field"><span>Packs</span><select class="bz-input" name="packs">${opt(tm.modes.packs, { fair: "Normal odds", lucky: "Lucky (best of 25)", huge: "Huge (best of 250)" }, tm.packs)}</select></label>
        <button class="solid" type="submit">Save</button></form>
      <form class="bz-make" data-test-reset>
        <label class="bz-field"><span>Test coins</span><input class="bz-input" name="coins" type="number" min="0" max="1000000000" step="1" value="${esc(tm.defaultCoins)}" /></label>
        <button class="ghost" type="submit">Start over</button>
        <p class="bz-note bz-wide">${tm.coins == null ? "No test account yet. Saving with test mode on makes one." : `Test account balance: ${esc(num(tm.coins))} coins. Start over copies your real account again with this many test coins.`}</p></form></section>` : "";
    function paint() {
      const inside = data?.member;
      root.innerHTML = `<div class="cs-page bz-page bz-home">
        <header class="cs-head bz-head"><h1 class="page-title">Beta testing <span class="rt-tag bz-tag">Beta</span></h1></header>
        ${!data ? `<div class="rt-skel bz-skel"></div>` : inside ? `${data.member ? `<p class="bz-lede">You're a beta tester. These games are new, so tell us what feels off.</p>` : `<p class="bz-lede">You run the beta. Join with one of your own codes to get the badge and frame.</p>`}
          ${tiles()}
          <section class="rt-box bz-box"><h2 class="cs-h">Your perks</h2>${perks}</section>` : `
          <p class="bz-lede">New casino games, open to invited testers first. Got a code? Enter it to join.</p>
          <form class="rt-box bz-box bz-join" data-join><label class="bz-field bz-wide"><span>Invite code</span><input class="bz-input bz-code" name="code" autocomplete="off" autocapitalize="characters" placeholder="BETA-XXXXXX" required /></label>
          <button class="solid rt-go" type="submit">Join the beta</button></form>
          <section class="rt-box bz-box"><h2 class="cs-h">What testers get</h2>${perks}
          <p class="bz-note">Games to try: ${BETA_GAMES.map((g) => esc(g.title)).join(", ")}. Free play with virtual coins, like the rest of the casino.</p></section>`}
        ${data?.member && data?.admin ? "" : ""}${admin()}${testBox()}</div>`;
    }
    root.addEventListener("submit", async (e) => {
      const test = e.target.closest("[data-test]");
      const reset = e.target.closest("[data-test-reset]");
      if (test || reset) {
        e.preventDefault();
        if (p.state.busy) return;
        p.state.busy = true;
        try {
          const f = new FormData(test || reset);
          const was = tm?.enabled;
          tm = test
            ? await post("/api/test-mode", { enabled: f.get("enabled") === "on", casino: f.get("casino"), packs: f.get("packs") })
            : await post("/api/test-mode/reset", { coins: Number(f.get("coins")) });
          // Switching accounts (or starting over while on) reloads, so every page reads the right save.
          if (reset ? tm.enabled : tm.enabled !== was) return location.reload();
          ctx.toast?.("Saved.");
          paint();
        } catch (err) {
          p.fail(err);
        } finally {
          p.state.busy = false;
        }
        return;
      }
      const join = e.target.closest("[data-join]");
      const make = e.target.closest("[data-make]");
      if (!join && !make) return;
      e.preventDefault();
      if (p.state.busy) return;
      p.state.busy = true;
      try {
        if (join) {
          await post("/api/casino/beta/join", { code: new FormData(join).get("code") });
          ctx.toast?.("You're in. Welcome to the beta.");
          ctx.refreshUser?.();
        } else {
          const f = new FormData(make);
          const res = await post("/api/casino/beta/codes", { count: Number(f.get("count")), uses: Number(f.get("uses")), note: f.get("note") });
          ctx.toast?.(`Made ${res.made.length} code${res.made.length === 1 ? "" : "s"}.`);
        }
        await load();
      } catch (err) {
        p.fail(err);
      } finally {
        p.state.busy = false;
      }
    });
    root.addEventListener("click", async (e) => {
      const copy = e.target.closest("[data-copy]");
      if (copy) {
        try { await navigator.clipboard.writeText(copy.dataset.copy); ctx.toast?.("Copied."); } catch { ctx.toast?.(copy.dataset.copy); }
        return;
      }
      const off = e.target.closest("[data-revoke]");
      if (off) {
        try { data.codes = (await post("/api/casino/beta/codes/revoke", { code: off.dataset.revoke })).codes; paint(); } catch (err) { p.fail(err); }
      }
    });
    async function load() {
      try {
        data = await api("/api/casino/beta");
        tm = await api("/api/test-mode").catch(() => null);
        if (p.visible()) paint();
      } catch (err) {
        p.fail(err);
      }
    }
    return { show() { paint(); load(); } };
  });
}

// ---- Mystery Tins ------------------------------------------------------------------------
/* The chase cards are the show. Tins sit on five shelves by price (TIN_TIERS), one shelf on screen at a time. On a
   shelf a tin is its three best cards standing in an open tin with its price on the front; a tin's own page
   (/casino/tins/<id>) lines up the chase cards as real faces, then every card with its odds. Opening spins a reel
   of the tin's cards that stops on yours, and the card grows where it landed. A slab tin holds graded slabs. */
const paintOf = (t) => (/^#[0-9a-f]{6}$/i.test(t.color || "") ? t.color : "#00b4c8");
const TIN_CHASE = 6; // how many cards a tin's page shows off as faces
/* The tin itself, drawn here (never a real product's art). The shelf decides the metal: the bargain bin is bare,
   dented steel, then a painted lip, riveted silver, chrome corners, and gold with a latch for the high rollers.
   A slab tin is a hard case with ribs. Lines keep their weight at any size (non-scaling-stroke). */
const NS = `vector-effect="non-scaling-stroke"`;
const TIN_TRIM = {
  bargain: `<path d="M194 10v22l-16-22z" class="bz-t-bare"/><path d="M160 26q12 9 3 22M22 46q8 5 4 14M148 58l24 3M44 24l16 3" class="bz-t-dent" ${NS}/>`,
  budget: `<rect x="62" y="27" width="76" height="30" rx="15" class="bz-t-press" ${NS}/>`,
  mid: `<rect x="62" y="27" width="76" height="30" rx="15" class="bz-t-press" ${NS}/><g class="bz-t-metal" ${NS}><circle cx="18" cy="28" r="3.2"/><circle cx="18" cy="52" r="3.2"/><circle cx="182" cy="28" r="3.2"/><circle cx="182" cy="52" r="3.2"/></g>`,
  high: `<g class="bz-t-metal" ${NS}><path d="M6 44v18a8 8 0 0 0 8 8h22v-9H19a4 4 0 0 1-4-4V44zM194 44v18a8 8 0 0 1-8 8h-22v-9h17a4 4 0 0 0 4-4V44z"/></g><path d="M100 24l5 13 13 5-13 5-5 13-5-13-13-5 13-5z" class="bz-t-press" ${NS}/>`,
  roller: `<path d="M12 22h176M12 58h176" class="bz-t-pin" ${NS}/><g class="bz-t-metal" ${NS}><path d="M6 44v18a8 8 0 0 0 8 8h22v-9H19a4 4 0 0 1-4-4V44zM194 44v18a8 8 0 0 1-8 8h-22v-9h17a4 4 0 0 0 4-4V44z"/></g>`,
};
const tinFront = (t) => `<svg class="bz-tin-front" viewBox="0 0 200 74" preserveAspectRatio="none" aria-hidden="true">
  <path d="M6 9h188v53a8 8 0 0 1-8 8H14a8 8 0 0 1-8-8z" class="bz-t-body" ${NS}/>
  ${t.slab ? `<path d="M6 30h188v20H6z" class="bz-t-band"/><path d="M34 16v50M56 16v50M144 16v50M166 16v50" class="bz-t-rib" ${NS}/>` : `<path d="M28 9h15L27 70H12z" class="bz-t-sheen"/>`}
  <path d="M6 56h188v6a8 8 0 0 1-8 8H14a8 8 0 0 1-8-8z" class="bz-t-shade"/>
  ${TIN_TRIM[t.tier] || ""}
  <rect x="2" y="2" width="196" height="12" rx="3.5" class="bz-t-rim" ${NS}/><path d="M10 6.5h52" class="bz-t-glint" ${NS}/>
  ${t.tier === "roller" ? `<path d="M86 3h28v17a6 6 0 0 1-6 6H92a6 6 0 0 1-6-6z" class="bz-t-latch" ${NS}/><circle cx="100" cy="15" r="3.4" class="bz-t-key" ${NS}/>` : ""}</svg>`;
const tinLid = () => `<svg class="bz-tin-lid" viewBox="0 0 200 124" preserveAspectRatio="none" aria-hidden="true">
  <path d="M10 122L24 9a7 7 0 0 1 7-6h138a7 7 0 0 1 7 6l14 113z" class="bz-t-lid" ${NS}/><path d="M26 112L37 17h126l11 95" class="bz-t-lidline" ${NS}/>
  <rect x="20" y="1.5" width="160" height="10" rx="3.5" class="bz-t-rim" ${NS}/></svg>`;
/** The hub's picture of the game: a tin with three cards standing in it. */
ART.tins = `<svg viewBox="0 0 70 70" aria-hidden="true"><g stroke="var(--k0)" stroke-width="2.5" stroke-linejoin="round"><path d="M11 60L15 26h40l4 34z" fill="var(--k-3)"/><rect x="9" y="17" width="20" height="28" rx="2" fill="var(--box)" transform="rotate(-12 19 31)"/><rect x="41" y="17" width="20" height="28" rx="2" fill="var(--box)" transform="rotate(12 51 31)"/><rect x="23" y="6" width="24" height="34" rx="2" fill="var(--box)"/><rect x="27" y="11" width="16" height="12" fill="var(--cy)" stroke-width="2"/><path d="M6 44h58v15a5 5 0 0 1-5 5H11a5 5 0 0 1-5-5z" fill="var(--yel)"/><rect x="4" y="40" width="62" height="7" rx="2" fill="var(--box)"/></g></svg>`;

function tinsPage(ctx, root) {
  return page(ctx, root, "tins", (p) => {
    let tins = null;
    let recent = [];
    let viewId = ""; // the tin whose page is open ("" = the shelves)
    let shelf = TIN_TIERS[0].id; // the shelf on screen
    let stage = null; // { phase: 'reel'|'landed', cards } while tins are being opened
    let count = 1; // how many tins the key opens at once (up to TIN_MAX_OPEN)
    const full = new Map(); // card id -> the catalog's card, once its set has loaded (ctx.cardsById)
    const asked = new Set();
    const pct = (o) => (o >= 0.01 ? `${(o * 100).toFixed(o >= 0.1 ? 0 : 1)}%` : o >= 0.0001 ? `${(o * 100).toFixed(2)}%` : `1 in ${Math.round(1 / o).toLocaleString("en-US")}`);
    const oneIn = (o) => (o >= 0.5 ? pct(o) : `1 in ${Math.max(2, Math.round(1 / o)).toLocaleString("en-US")}`);
    const big = (t, c) => c.price >= t.price * 3;
    const shortName = (t) => t.name.replace(/( high roller)? tin$/i, "").replace(/^Japanese /, "").replace(/^./, (ch) => ch.toUpperCase());
    /** A Japanese tin says so with a tag, so its name on the tile can stay short. */
    const jaTag = (t) => (t.ja ? `<i class="bz-ja" title="Japanese cards">JP</i>` : "");
    const countOf = (t) => t.count ?? t.cards.length;
    /** The shelves carry a tin's chase cards only; its own page fetches every card and its odds, once. */
    const filling = new Map();
    function fill(t) {
      if (!t || t.full !== false) return Promise.resolve(t);
      if (!filling.has(t.id)) filling.set(t.id, api(`/api/casino/beta/tins?tin=${encodeURIComponent(t.id)}`).then((res) => Object.assign(t, res.tin, { full: true })).catch(() => t).finally(() => filling.delete(t.id)));
      return filling.get(t.id);
    }
    const tinOf = (id) => tins?.find((t) => t.id === id) || null;
    const tierOf = (t) => TIN_TIERS.find((x) => x.id === t.tier) || TIN_TIERS[TIN_TIERS.length - 1];
    const backOf = (t) => Math.round((t.back || 0) * 100);
    /** What a card in a tin is called: a slab says its grade. */
    const label = (c) => (c.grade ? `${c.name}, RIP ${c.grade}` : c.name);

    /** A card on show: the real face with its foil when the catalog has it, the plain picture until then. A slab
        tin's card sits in its slab. */
    const faceInner = (c, large) => {
      const card = full.get(c.id);
      const inner = card && ctx.tcgFace ? ctx.tcgFace(card, { small: !large, stamp: false }) : `<img class="bz-face-img" src="${esc(c.image || "")}" alt="${esc(c.name || "")}" decoding="async" />`;
      return c.grade ? slabHTML({ face: inner, card: card || { name: c.name, number: c.number, rarity: c.rarity }, slab: { grade: c.grade }, size: "grid" }) : inner;
    };
    const face = (c, large = false) => `<span class="bz-face" data-face="${esc(c.id)}"${c.grade ? ` data-grade="${c.grade}"` : ""} data-name="${esc(c.name)}" data-img="${esc(c.image || "")}"${large ? " data-large" : ""}>${faceInner(c, large)}</span>`;
    /** Fetch the real cards for these briefs, then swap the faces already on screen. */
    async function lightFaces(cards) {
      const ids = cards.map((c) => c.id).filter((id) => !asked.has(id));
      if (!ids.length || !ctx.cardsById) return;
      ids.forEach((id) => asked.add(id));
      try { for (const [id, card] of await ctx.cardsById(ids)) full.set(id, card); } catch { return; }
      for (const el of root.querySelectorAll("[data-face]")) {
        if (!ids.includes(el.dataset.face) || !full.has(el.dataset.face) || el.querySelector(".tcg")) continue;
        const c = { id: el.dataset.face, name: el.dataset.name || "", image: el.dataset.img || "", grade: Number(el.dataset.grade) || 0 };
        el.innerHTML = faceInner(c, el.hasAttribute("data-large"));
      }
    }

    // ---- The shelves: a tin is its three best cards standing in the open tin, its price on the front.
    const tinArt = (t) => `<span class="bz-tinart" data-tier="${esc(t.tier)}"${t.slab ? " data-slab" : ""} style="--paint:${paintOf(t)}">
      ${tinLid()}
      ${t.cards[1] ? `<span class="bz-fan-card is-l">${face(t.cards[1])}</span>` : ""}
      ${t.cards[2] ? `<span class="bz-fan-card is-r">${face(t.cards[2])}</span>` : ""}
      <span class="bz-fan-card is-c">${face(t.cards[0])}</span>
      ${tinFront(t)}<span class="bz-tin-tag">${coinTag(t.price)}</span></span>`;
    const tinTile = (t) => `<a class="rt-box bz-tin" href="/casino/tins/${esc(t.id)}" data-tin="${esc(t.id)}" data-bt-link data-tier="${esc(t.tier)}" aria-label="${esc(t.name)}, ${num(t.price)} coins">
      <span class="bz-tin-well">${tinArt(t)}</span>
      <span class="bz-tin-copy"><b>${jaTag(t)}${esc(shortName(t))}</b>
        <span class="bz-tin-top"><small>Top card</small>${coinTag(t.cards[0].price)}</span>
        <small class="bz-tin-odds">${oneIn(t.cards[0].odds)}</small></span></a>`;
    const recentHTML = () => (recent.length ? `<section class="cs-section bz-recent"><h2 class="cs-h">Your last tins</h2><div class="cs-rows">${recent.map((r) => `<div class="rt-row bz-row${r.card.price >= r.price ? " is-won" : ""}"><span class="rt-row-lab">${esc(r.tinName.replace(/( high roller)? tin$/i, ""))}</span><span class="rt-row-name">${esc(label(r.card))}<small>Paid ${num(r.price)}</small></span><span class="rt-row-val">${coinTag(r.card.price)}</span></div>`).join("")}</div></section>` : "");
    const tabWord = (tier) => tier.name;
    /** One shelf: what it costs, what comes back, and its tins. */
    const shelfBody = () => {
      const tier = TIN_TIERS.find((x) => x.id === shelf) || TIN_TIERS[0];
      const list = tins.filter((t) => t.tier === tier.id).sort((a, b) => a.price - b.price);
      if (!list.length) return `<p class="rt-empty bz-note">Nothing on this shelf right now.</p>`;
      const lo = Math.min(...list.map((t) => t.price));
      const hi = Math.max(...list.map((t) => t.price));
      const back = Math.round((list.reduce((sum, t) => sum + (t.back || 0), 0) / list.length) * 100);
      return `<section class="bz-shelf" data-tier="${esc(tier.id)}" aria-label="${esc(tier.name)}">
        <div class="bz-shelf-head"><h2 class="bz-shelf-name">${esc(tier.name)}</h2><span class="bz-shelf-odds">${esc(tier.odds)}</span>
          <p class="bz-note">${lo === hi ? `${num(lo)} ${lo === 1 ? "coin" : "coins"}` : `${num(lo)} to ${num(hi)} coins`} a tin. ${esc(tier.line)}</p>
          <div class="rt-hp bz-back" data-level="${back >= 88 ? "ok" : back >= 72 ? "mid" : "low"}"><em>${back}% comes back on average</em><span class="rt-track"><i style="--fill:${(back / 100).toFixed(2)}"></i></span></div></div>
        <div class="bz-tin-list">${list.map(tinTile).join("")}</div></section>`;
    };
    const shelfHTML = () => `<p class="bz-lede">Pick a shelf, pick a tin, spin it open. The card you land on is yours.</p>
      <div class="bz-tiers" role="tablist" aria-label="Shelves">${TIN_TIERS.map((tier) => `<button type="button" role="tab" class="rt-word${tier.id === shelf ? " on" : ""}" data-shelf="${esc(tier.id)}" aria-selected="${tier.id === shelf}">${esc(tabWord(tier))}</button>`).join("")}</div>
      <div data-shelfbody>${!tins ? `<div class="rt-skel bz-skel"></div>` : shelfBody()}</div>${recentHTML()}`;
    // A shelf holds 30 tins from dozens of sets: a tin's three faces light when it nears the screen, not all at once.
    let watcher = null;
    const lightTin = (id) => { const t = tinOf(id); if (t) lightFaces(t.cards.slice(0, 3)); };
    const lightShelf = () => {
      watcher?.disconnect();
      const tiles = [...root.querySelectorAll(".bz-tin[data-tin]")];
      if (!tins || !tiles.length) return;
      if (typeof IntersectionObserver !== "function") { tiles.slice(0, 6).forEach((el) => lightTin(el.dataset.tin)); return; }
      watcher = new IntersectionObserver((entries) => {
        for (const entry of entries) { if (!entry.isIntersecting) continue; watcher.unobserve(entry.target); lightTin(entry.target.dataset.tin); }
      }, { rootMargin: "300px 0px" });
      tiles.forEach((el) => watcher.observe(el));
    };

    // ---- A tin's page: the chase cards as faces, the key, the odds in three figures, every card and its odds.
    const chaseHTML = (t) => `<div class="bz-chase${t.slab ? " is-slabs" : ""}" role="list">${t.cards.slice(0, TIN_CHASE).map((c, i) => `<figure class="bz-chase-card" role="listitem">
        <button type="button" class="bz-chase-face" data-look="${esc(c.id)}" aria-label="Look at ${esc(label(c))}">${face(c, true)}</button>
        <figcaption><b>${esc(c.name)}</b><span>${coinTag(c.price)}</span><small>${i === 0 ? "Top card, " : ""}${c.grade ? `RIP ${c.grade}, ` : ""}${oneIn(c.odds)}</small></figcaption></figure>`).join("")}</div>`;
    /** What one landed card was: its plate and figure. Several cards get a row each and one total. */
    const revealHTML = (t, cards) => {
      const where = t.slab ? "In your slab case" : "Added to your collection";
      if (cards.length === 1) {
        const card = cards[0];
        return `<div class="bz-reveal">
          <div class="bz-reveal-plate${big(t, card) ? " is-hit" : ""}"><b>${esc(card.name)}</b><span>${card.grade ? `RIP ${card.grade}, ` : ""}${esc(card.rarity || "")}${card.setName ? `, ${esc(card.setName)}` : ""}</span></div>
          <p class="bz-reveal-fig">${coinTag(card.price)} <small>${card.price >= t.price ? `${(card.price / t.price).toFixed(1)}x what you paid` : where}</small></p></div>`;
      }
      const total = cards.reduce((sum, c) => sum + c.price, 0);
      const paid = t.price * cards.length;
      return `<div class="bz-reveal is-many">
        <div class="cs-rows bz-reveal-rows">${cards.map((c) => `<div class="rt-row bz-row${big(t, c) ? " is-hit" : c.price >= t.price ? " is-won" : ""}"><span class="rt-row-name">${esc(c.name)}<small>${c.grade ? `RIP ${c.grade}, ` : ""}${esc(c.rarity || "")}</small></span><span class="rt-row-val">${coinTag(c.price)}</span></div>`).join("")}</div>
        <p class="bz-reveal-fig">${coinTag(Math.round(total * 100) / 100)} <small>${total >= paid ? `${(total / paid).toFixed(1)}x what you paid` : `from ${cards.length} tins, ${t.slab ? "all in your slab case" : "all in your collection"}`}</small></p></div>`;
    };
    const stageHTML = (t) => (stage ? `<section class="bz-stage is-reel is-n${stage.cards.length}${t.slab ? " is-slabs" : ""}" aria-live="polite">${stage.cards.map(() => `<div class="bz-reel-wrap"><div class="bz-reel"></div></div>`).join("")}</section>` : chaseHTML(t));
    const keysHTML = (t) => {
      const again = stage?.phase === "landed";
      const n = Math.min(count, TIN_MAX_OPEN);
      return `<div class="bz-view-keys">
        <div class="bz-count" role="group" aria-label="How many tins to open"><span>Open</span>${Array.from({ length: TIN_MAX_OPEN }, (_, i) => `<button type="button" class="rt-word${i + 1 === n ? " on" : ""}" data-count="${i + 1}" aria-pressed="${i + 1 === n}">${i + 1}</button>`).join("")}<span>at once</span></div>
        <button type="button" class="solid rt-go" data-open="${esc(t.id)}" data-n="${n}">${again ? "Open " + (n > 1 ? `${n} more` : "another") : n > 1 ? `Open ${n}` : "Open"} for ${coinTag(Math.round(t.price * n * 100) / 100)}</button>
        ${again ? `<button type="button" class="ghost" data-close>Back to the chase cards</button>` : ""}</div>`;
    };
    /** The odds, said three ways: what comes back, how often a tin pays for itself, how rare the top card is. */
    const statsHTML = (t) => {
      const beats = t.beat ?? t.cards.filter((c) => c.price >= t.price).length;
      const chance = t.chance ?? t.cards.filter((c) => c.price >= t.price).reduce((sum, c) => sum + c.odds, 0);
      const tier = tierOf(t);
      return `<dl class="rt-box bz-stats" aria-label="This tin's odds">
        <div><dt>Comes back</dt><dd>${backOf(t)}%</dd></div>
        <div><dt>Beats the price</dt><dd>${chance > 0 ? oneIn(chance) : "Never"}</dd></div>
        <div><dt>Top card</dt><dd>${oneIn(t.cards[0].odds)}</dd></div></dl>
        <p class="bz-note bz-stats-note">${esc(tier.name)} shelf, ${esc(tier.odds.toLowerCase())}. ${beats} of the ${countOf(t)} ${t.slab ? "slabs" : "cards"} inside are worth more than the tin.</p>`;
    };
    const cell = (c) => `<button type="button" class="bz-cell" data-look="${esc(c.id)}"><span class="bz-cell-pic"><img src="${esc(c.image)}" alt="" loading="lazy" decoding="async" />${c.grade ? `<i class="bz-grade" data-g="${c.grade}">${c.grade}</i>` : ""}</span>
      <b>${esc(c.name)}</b><small>${esc(c.setName || "")}${c.number ? ` ${esc(c.number)}` : ""}</small><span class="bz-cell-fig"><i>${pct(c.odds)}</i>${coinTag(c.price)}</span></button>`;
    const viewHTML = (t) => `<div class="bz-view" data-tier="${esc(t.tier)}" style="--paint:${paintOf(t)}">
      <div class="bz-view-head"><a class="bz-view-back" href="/casino/tins" data-bt-link>All tins</a>
        <h2 class="bz-view-name">${jaTag(t)}${esc(t.name)}</h2><p class="bz-note">${esc(t.line || "")} ${countOf(t)} ${t.slab ? "slabs" : "cards"} inside.</p></div>
      <div class="bz-view-show" data-stage>${stageHTML(t)}</div>
      <div data-keys>${keysHTML(t)}</div>
      ${statsHTML(t)}
      <section class="cs-section bz-all" data-all>${allHTML(t)}</section></div>`;
    /** Every card and its odds, in two parts: the hits (worth at least the tin) up top, the bulk folded away under them. */
    const allHTML = (t) => {
      const kind = t.slab ? "slabs" : "cards";
      if (t.full === false) return `<h2 class="cs-h">All ${countOf(t)} ${kind} and odds</h2><div class="rt-skel bz-skel"></div>`;
      const hits = t.cards.filter((c) => c.price >= t.price);
      const bulk = t.cards.filter((c) => c.price < t.price);
      const share = (cards) => cards.reduce((sum, c) => sum + c.odds, 0);
      const one = (n) => (n === 1 ? kind.slice(0, -1) : kind);
      return `<h2 class="cs-h">The hits <span>${hits.length}</span></h2>
        <p class="bz-note bz-all-note">${hits.length ? `Worth more than the tin, most valuable first. ${pct(share(hits))} of opens land one.` : "Nothing in this tin is worth more than it costs."}</p>
        ${hits.length ? `<div class="bz-cards">${hits.map(cell).join("")}</div>` : ""}
        ${bulk.length ? `<details class="bz-bulk"><summary><b>The bulk</b><span>${bulk.length} ${one(bulk.length)}, ${pct(share(bulk))} of opens</span></summary>
          <p class="bz-note bz-all-note">Worth less than the tin, most valuable first.</p><div class="bz-cards">${bulk.map(cell).join("")}</div></details>` : ""}`;
    };

    function paint() {
      const t = viewId ? tinOf(viewId) : null;
      if (t) shelf = t.tier; // "All tins" goes back to the shelf this tin sits on
      root.innerHTML = `<div class="cs-page bz-page bz-tins">${p.head("Mystery Tins")}
        ${viewId && !tins ? `<div class="rt-skel bz-skel"></div>` : t ? viewHTML(t) : shelfHTML()}</div>`;
      if (t) {
        watcher?.disconnect();
        lightFaces(t.cards.slice(0, TIN_CHASE));
        // The rest of the tin arrives once and fills the list in place.
        if (t.full === false) fill(t).then(() => { const el = viewId === t.id && root.querySelector("[data-all]"); if (el) el.innerHTML = t.full !== false ? allHTML(t) : `<h2 class="cs-h">All ${countOf(t)} ${t.slab ? "slabs" : "cards"} and odds</h2><p class="rt-empty bz-note">The full list did not load. Refresh to see every card and its odds.</p>`; });
      } else lightShelf();
    }
    const paintView = () => {
      const t = tinOf(viewId);
      const el = root.querySelector("[data-stage]");
      if (!t || !el) return paint();
      el.innerHTML = stageHTML(t);
      root.querySelector("[data-keys]").innerHTML = keysHTML(t);
    };
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));

    /** The spin: a strip of the tin's cards, picked at their real odds, runs under the marker and stops on yours. */
    async function spin(tin, cards) {
      const moving = ctx.motion();
      stage = { phase: "reel", cards };
      paintView();
      window.ppSfx?.("tinOpen");
      // One reel's ticks stand for all of them; five at once is only noise.
      if (moving) window.ppSfxReel?.(4400, 30, 0.2);
      const box = root.querySelector(".bz-stage");
      box?.scrollIntoView?.({ block: "start", behavior: moving ? "smooth" : "auto" });
      /* Filler only: the card you land on comes from the server. Weighted by the cards' real odds over the whole tin
         (scaled to what this page holds, so a short list still spins through all of it and never piles onto its last
         card), and never the same card twice in a row while the tin has another to show. */
      const pool = tin.cards.some((c) => c.odds > 0) ? tin.cards.filter((c) => c.odds > 0) : tin.cards;
      const sum = pool.reduce((s, c) => s + c.odds, 0);
      const draw = () => { let u = Math.random() * sum; for (const c of pool) { if (u < c.odds) return c; u -= c.odds; } return pool[Math.floor(Math.random() * pool.length)]; };
      const pick = (prev) => { let c = draw(); for (let i = 0; i < 8 && prev && c.id === prev.id && c.grade === prev.grade; i++) c = draw(); return c; };
      const stripOf = (n) => { const out = []; for (let i = 0; i < n; i++) out.push(pick(out[i - 1])); return out; };
      // The real faces load while the reels turn (they are only needed where each one lands).
      const lit = lightFaces(cards);
      // Every reel starts together; each stops a beat after the one above it.
      const reels = [...root.querySelectorAll(".bz-reel")].map((reel, n) => {
        const card = cards[n];
        const strip = stripOf(36);
        // A chase card or two always goes by, so the spin shows what the tin holds.
        strip[9] = tin.cards[Math.floor(Math.random() * Math.min(3, tin.cards.length))];
        strip[31] = tin.cards[Math.floor(Math.random() * Math.min(TIN_CHASE, tin.cards.length))];
        strip[30] = card;
        // Nothing next to your card is the same card.
        const same = (c) => c.id === card.id && c.grade === card.grade;
        for (const i of [29, 31]) for (let k = 0; k < 8 && same(strip[i]); k++) strip[i] = pick(card);
        reel.innerHTML = strip.map((c, i) => `<span class="bz-reel-card${i === 30 ? " is-won" : ""}"><img src="${esc(c.image)}" alt="" decoding="async" />${c.grade ? `<i class="bz-grade" data-g="${c.grade}">${c.grade}</i>` : ""}</span>`).join("");
        return { reel, card, item: reel.children[30], n };
      });
      await Promise.all(reels.map(async ({ reel, card, item, n }) => {
        // Stop a little off centre, like a wheel does, but always well inside the card.
        const off = (Math.random() - 0.5) * item.offsetWidth * 0.5;
        const target = item.offsetLeft + item.offsetWidth / 2 - reel.parentElement.clientWidth / 2;
        if (moving) {
          await reel.animate([{ transform: "translateX(0)" }, { transform: `translateX(${-(target + off)}px)` }], { duration: 4400 + n * 550, easing: "cubic-bezier(.1,.62,.1,1)", fill: "forwards" }).finished.catch(() => {});
          await reel.animate([{ transform: `translateX(${-(target + off)}px)` }, { transform: `translateX(${-target}px)` }], { duration: 320, easing: "cubic-bezier(.2,.8,.2,1)", fill: "forwards" }).finished.catch(() => {});
        } else reel.style.transform = `translateX(${-target}px)`;
        await lit;
        // The card grows where it landed, as the real face with its foil, and lights itself.
        item.innerHTML = `<button type="button" class="bz-chase-face" data-look="${esc(card.id)}" aria-label="Look at ${esc(label(card))}">${face(card, cards.length === 1)}</button>`;
        reel.parentElement.classList.add("is-landed");
        if (big(tin, card)) reel.parentElement.classList.add("is-hit");
        window.ppSfx?.("reelStop");
        if (big(tin, card)) window.ppSfx?.("tinHit", { delay: 0.15 });
        item.classList.add("is-land");
        ctx.presentFace?.(item.querySelector(".tcg"));
        if (big(tin, card)) ctx.buzz?.(cards.length > 1 ? [40, 30, 40] : [40, 30, 40, 30, 80]);
      }));
      box.classList.replace("is-reel", "is-landed");
      if (moving) await wait(450);
      stage = { phase: "landed", cards };
      if (cards.length === 1 && big(tin, cards[0])) box.classList.add("is-hit");
      box.insertAdjacentHTML("beforeend", revealHTML(tin, cards));
    }

    root.addEventListener("click", async (e) => {
      if (e.target.closest("[data-close]")) { stage = null; paintView(); return; }
      const look = e.target.closest("[data-look]");
      if (look) {
        try { await ctx.cardsById?.([look.dataset.look]); ctx.inspect?.({ id: look.dataset.look }); } catch { /* the picture is still there */ }
        return;
      }
      const pickShelf = e.target.closest("[data-shelf]");
      if (pickShelf && tins && !viewId) {
        shelf = pickShelf.dataset.shelf;
        for (const b of root.querySelectorAll("[data-shelf]")) { const on = b === pickShelf; b.classList.toggle("on", on); b.setAttribute("aria-selected", String(on)); }
        root.querySelector("[data-shelfbody]").innerHTML = shelfBody();
        lightShelf();
        return;
      }
      const pickCount = e.target.closest("[data-count]");
      if (pickCount && !p.state.busy) {
        count = Math.max(1, Math.min(TIN_MAX_OPEN, Number(pickCount.dataset.count) || 1));
        const t = tinOf(viewId);
        if (t) root.querySelector("[data-keys]").innerHTML = keysHTML(t);
        return;
      }
      const b = e.target.closest("[data-open]");
      if (!b || p.state.busy) return;
      const tin = tinOf(b.dataset.open);
      if (!tin) return;
      p.state.busy = true;
      root.querySelectorAll("[data-open]").forEach((x) => (x.disabled = true));
      try {
        const n = Math.max(1, Math.min(TIN_MAX_OPEN, Number(b.dataset.n) || 1)); // the shelf's key opens one
        const res = await post("/api/casino/beta/tins/open", { tin: tin.id, price: tin.price, count: n, requestId: uuid() });
        const runs = res.runs || [res.run];
        // Opening from the shelf moves to the tin's own page, where the spin plays.
        if (viewId !== tin.id) { viewId = tin.id; ctx.navigate(`/casino/tins/${tin.id}`); paint(); window.scrollTo?.(0, 0); }
        await fill(tin); // the reel runs through the whole tin at its real odds
        await spin(tin, runs.map((r) => r.card));
        p.apply(res);
        ctx.invalidateCards?.();
        recent = [...runs, ...recent].slice(0, 8);
        root.querySelector("[data-keys]").innerHTML = keysHTML(tin);
      } catch (err) { p.fail(err); stage = null; paintView(); } finally {
        p.state.busy = false;
        root.querySelectorAll("[data-open]").forEach((x) => (x.disabled = false));
      }
    });
    async function load() {
      try {
        const res = await api("/api/casino/beta/tins");
        tins = res.tins;
        recent = res.recent || [];
        if (viewId && !tinOf(viewId)) viewId = "";
        if (p.visible() && !p.state.busy) paint();
      } catch (err) { p.fail(err); }
    }
    return {
      show(id) {
        if (p.state.busy) return;
        const first = !tins;
        viewId = id || "";
        stage = null;
        paint();
        window.scrollTo?.(0, 0);
        if (first || !viewId) load();
      },
    };
  });
}

/** Every beta page, keyed like the casino's routes. */
export function createBetaPages(ctx, roots) {
  return {
    beta: homePage(ctx, roots.beta),
    tins: tinsPage(ctx, roots.tins),
  };
}
export const BETA_KEYS = ["beta", "tins"];
export { ART as BETA_ART };
