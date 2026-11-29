/* poke-pack.rip/mail: messages from Poke Pack (the owner, worker/admin-mail.js), some with a gift to claim.

   initMail(deps) -> { show(), refresh(), unread() }
     deps.root, deps.api, deps.esc, deps.toast
     deps.signedIn(), deps.signIn()
     deps.applySave(save)     the save a claim answers with
     deps.onCount(n)          how many need a look (unread, or a gift not claimed yet), for the menu pip
     deps.navigate(path) */
const when = (t) => new Date(t).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export function initMail(deps) {
  const { root, api, esc } = deps;
  let mail = null;
  let open = "";
  let busy = "";
  let got = {};
  let count = 0;

  const setCount = (n) => { count = n; deps.onCount?.(n); };
  const needs = (m) => !m.read || (m.gift && !m.gift.claimed && !m.gift.off);

  async function refresh() {
    if (!deps.signedIn()) { mail = []; setCount(0); return; }
    try {
      const res = await api("/api/mail");
      mail = res.mail;
      setCount(res.unread);
    } catch { mail = mail || []; }
  }

  function row(m) {
    const isOpen = open === m.id;
    const g = m.gift;
    const gift = !g ? "" : g.claimed
      ? `<p class="ml-gift is-done"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#i-gift"/></svg><span>${esc(got[m.id] || g.summary)}<small>Claimed</small></span></p>`
      : g.off
        ? `<p class="ml-gift is-off"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#i-gift"/></svg><span>${esc(g.summary)}<small>No longer available</small></span></p>`
        : `<div class="ml-gift"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#i-gift"/></svg><span>${esc(g.summary)}<small>A gift for you</small></span>
            <button class="solid rt-go" type="button" data-ml-claim="${esc(m.id)}"${busy === m.id ? " disabled" : ""}>${busy === m.id ? "Claiming" : "Claim"}</button></div>`;
    return `<li class="ml-item${needs(m) ? " is-new" : ""}${isOpen ? " is-open" : ""}">
      <button class="ml-head" type="button" data-ml-open="${esc(m.id)}" aria-expanded="${isOpen}">
        <span class="ml-subj">${esc(m.subject)}${g && !g.claimed && !g.off ? ' <span class="ml-tag">Gift</span>' : ""}</span>
        <span class="ml-when">${esc(when(m.at))}</span></button>
      ${isOpen ? `<div class="ml-body"><p class="ml-text">${esc(m.body).replace(/\n/g, "<br>")}</p>${gift}</div>` : ""}</li>`;
  }

  function paint() {
    if (!deps.signedIn()) {
      root.innerHTML = `<div class="ml-page"><header class="ml-headbar"><h1 class="page-title">Mail</h1></header>
        <p class="ml-note">Sign in to read messages from Poke Pack.</p><button class="solid rt-go" type="button" data-ml-signin>Sign in</button></div>`;
      return;
    }
    const list = mail || [];
    const unread = list.filter((m) => !m.read).length;
    root.innerHTML = `<div class="ml-page">
      <header class="ml-headbar"><h1 class="page-title">Mail</h1>${unread ? `<button class="ghost sm" type="button" data-ml-readall>Mark all read</button>` : ""}</header>
      ${mail == null ? `<div class="rt-skel ml-skel"></div>` : list.length ? `<ul class="ml-list">${list.map(row).join("")}</ul>`
        : `<p class="ml-note">No messages yet. News and gifts from Poke Pack land here.</p>`}</div>`;
  }

  async function markRead(m) {
    if (m.read) return;
    m.read = true;
    setCount(mail.filter(needs).length);
    try { await api("/api/mail/read", { method: "POST", body: JSON.stringify({ id: m.id }) }); } catch {}
  }

  root.addEventListener("click", async (e) => {
    if (e.target.closest("[data-ml-signin]")) return deps.signIn();
    const o = e.target.closest("[data-ml-open]");
    if (o) {
      const m = mail.find((x) => x.id === o.dataset.mlOpen);
      open = open === m?.id ? "" : m?.id || "";
      paint();
      if (m && open) markRead(m);
      return;
    }
    if (e.target.closest("[data-ml-readall]")) {
      for (const m of mail) m.read = true;
      setCount(mail.filter(needs).length);
      paint();
      try { await api("/api/mail/read", { method: "POST", body: JSON.stringify({ all: true }) }); } catch {}
      return;
    }
    const c = e.target.closest("[data-ml-claim]");
    if (c && !busy) {
      const m = mail.find((x) => x.id === c.dataset.mlClaim);
      busy = m.id;
      paint();
      try {
        const res = await api("/api/mail/claim", { method: "POST", body: JSON.stringify({ id: m.id }) });
        m.gift.claimed = true;
        got[m.id] = res.summary;
        deps.applySave?.(res.save);
        deps.toast?.(res.packs?.length ? "Claimed. Your packs were opened into your collection." : "Claimed. It's in your account.");
      } catch (err) {
        if (err?.status === 409) m.gift.claimed = true;
        else if (err?.status === 410 || /no longer/.test(err?.message || "")) m.gift.off = true;
        deps.toast?.(err?.message || "That didn't work.");
      }
      busy = "";
      setCount(mail.filter(needs).length);
      paint();
    }
  });

  return {
    async show() {
      paint();
      await refresh();
      paint();
    },
    refresh,
    unread: () => count,
  };
}
