/* poke-pack.rip/redeem (and /redeem/<CODE>, so an ad can link straight to a code): type a promo code, get what it holds.
   The server does every check (worker/promos.js); this page only asks and shows what landed.

   initRedeem(deps) -> { show(path) }
     deps.root               the view's element
     deps.api                js/api.js api()
     deps.esc                HTML escape
     deps.signedIn()         true when there is an account to put things on
     deps.signIn()           open the sign-in sheet
     deps.applySave(save)    the save the answer carries (coins, cards, the header)
     deps.cardFace(id, opts) async HTML for one card face (loads its set first), or ""
     deps.navigate(path)     move to another page */
const num = (n) => Number(n || 0).toLocaleString("en-US");

export function initRedeem(deps) {
  const { root, api, esc } = deps;
  let code = "";
  let busy = false;
  let error = "";
  let result = null;

  const clean = (raw) => String(raw || "").toUpperCase().replace(/[\s_]+/g, "-").replace(/[^A-Z0-9-]/g, "").slice(0, 32);

  function form() {
    const signed = deps.signedIn();
    return `<form class="rd-form" data-rd-form novalidate>
      <label class="rd-field" for="rd-code"><span>Code</span></label>
      <input class="rd-input" id="rd-code" name="code" value="${esc(code)}" maxlength="40" autocomplete="off" autocapitalize="characters" spellcheck="false"
        placeholder="TYPE-IT-HERE" aria-describedby="rd-msg" ${signed ? "" : "disabled"} />
      <p class="rd-msg${error ? " is-bad" : ""}" id="rd-msg" role="status" aria-live="polite">${error ? esc(error) : signed ? "" : "Sign in first, so the prize has somewhere to go."}</p>
      ${signed
        ? `<button class="solid rt-go rd-go" type="submit"${busy ? " disabled" : ""}>${busy ? "Checking" : "Redeem"}</button>`
        : `<button class="solid rt-go rd-go" type="button" data-rd-signin>Sign in to redeem</button>`}
    </form>`;
  }

  function prizeRows(r) {
    const rows = [];
    const row = (lab, name, val = "") => rows.push(`<li class="rt-row rd-row"><span class="rt-row-lab">${esc(lab)}</span><span class="rt-row-name">${name}</span><span class="rt-row-val">${val}</span></li>`);
    const rw = r.rewards || {};
    if (rw.coins) row("Coins", `<span class="rd-coin"><img src="assets/coins/pp-coin-v2.svg" alt="" width="18" height="18" />${num(rw.coins)}</span>`);
    if (rw.xp) row("XP", `${num(rw.xp)} XP`);
    for (const p of rw.packs || []) row("Packs", `${p.qty} ${esc(p.name)} pack${p.qty === 1 ? "" : "s"}`, "Opened below");
    for (const s of rw.sealed || []) row("Sealed", `${s.qty > 1 ? `${s.qty} x ` : ""}${esc(s.name)}`, `<a class="tlink" href="/bulk/sealed" data-rd-link>In your sealed</a>`);
    for (const c of rw.cards || []) row("Card", `${c.qty > 1 ? `${c.qty} x ` : ""}${esc(c.name)}${c.reverse ? " <small>Reverse holo</small>" : ""}`);
    for (const g of rw.gear || []) row(g.kind === "coin" ? "Coin" : "Sleeves", esc(g.name), `<a class="tlink" href="/gear" data-rd-link>Gear</a>`);
    for (const e of rw.editions || []) row("Binder", `${esc(e.name)} edition`, `<a class="tlink" href="/binder" data-rd-link>Binder</a>`);
    if (rw.beta) row("Beta", "Beta tester access", `<a class="tlink" href="/casino/beta" data-rd-link>Beta games</a>`);
    return `<ul class="rd-rows">${rows.join("")}</ul>`;
  }

  function done() {
    const r = result;
    return `<section class="rd-done" aria-labelledby="rd-got">
      <h2 class="rd-h" id="rd-got">You got it</h2>
      <p class="rd-from">${esc(r.promo || "")}</p>
      ${prizeRows(r)}
      ${r.packsFailed ? `<p class="rd-msg is-bad">A pack didn't open. It's noted on our side and will be sorted.</p>` : ""}
      <div class="rd-cards" data-rd-cards aria-label="Cards from this code"></div>
      <div class="rd-again"><button class="ghost" type="button" data-rd-again>Redeem another</button></div>
    </section>`;
  }

  function paint() {
    root.innerHTML = `<div class="rd-page">
      <header class="rd-head"><h1 class="page-title">Redeem a code</h1></header>
      ${result ? done() : form()}
    </div>`;
    if (result) fillCards();
  }

  async function fillCards() {
    const box = root.querySelector("[data-rd-cards]");
    if (!box || !result) return;
    const ids = [];
    for (const c of result.rewards?.cards || []) ids.push({ id: c.id, reverse: Boolean(c.reverse) });
    for (const p of result.packs || []) for (const c of p.cards || []) ids.push({ id: c.id, reverse: Boolean(c.reverse) });
    const faces = [];
    for (const { id, reverse } of ids.slice(0, 120)) {
      const html = await deps.cardFace(id, { reverse }).catch(() => "");
      if (html) faces.push(`<div class="rd-card">${html}</div>`);
    }
    if (box.isConnected) box.innerHTML = faces.join("");
  }

  async function redeem() {
    if (busy) return;
    if (clean(code).length < 3) {
      error = "Type the code.";
      return paint();
    }
    busy = true;
    error = "";
    paint();
    try {
      const res = await api("/api/redeem", { method: "POST", body: JSON.stringify({ code }) });
      result = res;
      if (res.save) deps.applySave(res.save);
      history.replaceState(history.state, "", "/redeem");
    } catch (err) {
      error = err?.message || "That didn't work. Try again.";
    } finally {
      busy = false;
      paint();
      if (!result) root.querySelector("#rd-code")?.focus();
    }
  }

  root.addEventListener("input", (e) => {
    if (e.target.id !== "rd-code") return;
    code = e.target.value;
    if (error) {
      error = "";
      const msg = root.querySelector("#rd-msg");
      if (msg) { msg.textContent = ""; msg.classList.remove("is-bad"); }
    }
  });
  root.addEventListener("submit", (e) => {
    if (!e.target.closest("[data-rd-form]")) return;
    e.preventDefault();
    redeem();
  });
  root.addEventListener("click", (e) => {
    if (e.target.closest("[data-rd-signin]")) return deps.signIn();
    if (e.target.closest("[data-rd-again]")) {
      result = null; code = ""; error = "";
      paint();
      root.querySelector("#rd-code")?.focus();
      return;
    }
    const link = e.target.closest("[data-rd-link]");
    if (link && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      deps.navigate(link.getAttribute("href"));
    }
  });

  return {
    show(path = "/redeem") {
      const fromPath = String(path).match(/^\/redeem\/([A-Za-z0-9-]{3,40})$/);
      if (fromPath) { code = clean(fromPath[1]); result = null; error = ""; }
      paint();
    },
  };
}
