/* Coinflip (/casino/coinflip and /casino/coinflip/<id>).

   The list is the open tables; the table is one flip: the host's pile, the
   coin, the challenger's pile. Everything real happens in the Worker at the
   moment a challenger matches (worker/casino.js): the cards move and the coin is
   decided in one transaction. This module presents that result, timing the toss
   from the server's flippedAt so the host, who was waiting, sees the same flip
   the challenger just made. */
import { api, esc, coins, coinTag, icon, uuid, timeLeft, plural, countLine, stakeStack, pileTiles, playerChip, playerName, emptyLine, emptyBox, seatAvatar, receiptHTML, coinArtHTML, loadingPage, arrivals, rollCoins } from "./casino-kit.js";
import { COINFLIP_RULES } from "./casino-rules.js";
import { coinStageHTML, flipCoin, restCoin } from "./coin.js?v=9";
import { mountWinnings, winningsSlot } from "./casino-winnings.js";
import { gateLock, gateNoticeHTML, gateRefusal } from "./gate-notice.js";

const LIST_POLL_MS = 6000;
const TABLE_POLL_MS = 2500;
const TOSS_MS = 3200;
const FRESH_MS = 30000; // a flip newer than this is played, not just shown
const SEEN = "pp.coinflip.seen.v1";

const post = (path, body = {}) => api(path, { method: "POST", body: JSON.stringify(body) });
const seenSet = () => {
  try { return new Set(JSON.parse(sessionStorage.getItem(SEEN) || "[]")); } catch { return new Set(); }
};
const markSeen = (id) => {
  try {
    const set = seenSet();
    set.add(id);
    sessionStorage.setItem(SEEN, JSON.stringify([...set].slice(-40)));
  } catch { /* private mode: the flip just isn't remembered as seen */ }
};

export function createCoinflip(ctx) {
  const root = ctx.root;
  let visible = false;
  let mode = "list";
  let flipId = "";
  let timer = 0;
  let token = 0; // bumped on every navigation so a slow response never paints the wrong page
  let list = null;
  let table = null; // { flip, animated }
  let playing = 0;
  let openCount = 0; // the open count on the last paint: its tag bumps when it moves
  let listSeen = null; // row keys on the last list paint: new rows slide in, the rest stay put

  const me = () => ctx.user?.() || null;
  const signedIn = () => Boolean(me());
  const isMine = (flip) => Boolean(me() && flip?.host?.userId === me().id);
  const isGuest = (flip) => Boolean(me() && flip?.guest?.userId === me().id);
  const clockNow = () => ctx.clock.now();
  const hostSlabs = (flip) => flip?.hostSlabs || [];
  const guestSlabs = (flip) => flip?.guestSlabs || [];
  // Level gate (js/levels.js GATES): shut for a level-too-low player with no flips of their own on the page.
  const lock = () => {
    if (!list) return null;
    const used = Boolean(list.record?.played) || (list.open || []).some(isMine) || (list.done || []).some((f) => isMine(f) || isGuest(f));
    return gateLock("coinflip", me(), used);
  };
  const stakeWord = (flip) => (hostSlabs(flip).length ? "cards and slabs" : "cards");
  const stop = () => { clearTimeout(timer); timer = 0; };
  const later = (fn, ms) => { stop(); timer = setTimeout(fn, ms); };

  // ---- Data ---------------------------------------------------------------
  async function loadList() {
    const at = ++token;
    try {
      const data = await api("/api/casino/coinflips");
      if (at !== token || !visible || mode !== "list") return;
      ctx.clock.sync(data.serverNow);
      list = data;
      paintList();
    } catch (err) {
      if (at !== token) return;
      if (!list) root.innerHTML = `<div class="cs-page">${emptyLine("Couldn't reach the casino. Try again in a moment.")}</div>`;
    }
    if (visible && mode === "list") later(loadList, LIST_POLL_MS);
  }

  async function loadTable(first = false) {
    const at = ++token;
    try {
      const data = await api(`/api/casino/coinflips/${encodeURIComponent(flipId)}`);
      if (at !== token || !visible || mode !== "table") return;
      ctx.clock.sync(data.serverNow);
      applyFlip(data.flip, { fromPoll: true });
    } catch (err) {
      if (at !== token) return;
      if (first) root.innerHTML = `<div class="cs-page cf-page"><a class="cs-back" href="/casino/coinflip">${icon("back")}Coinflip</a>${emptyLine(err?.status === 404 ? "That flip doesn't exist." : "Couldn't load that flip.")}</div>`;
    }
    if (visible && mode === "table" && (!table?.flip || table.flip.status === "open")) later(loadTable, TABLE_POLL_MS);
  }

  // ---- The list -----------------------------------------------------------
  function paintList() {
    if (mode !== "list" || !list) return;
    const open = list.open || [];
    const done = list.done || [];
    const rec = list.record;
    const scroll = window.scrollY;
    const pctWin = Math.round(COINFLIP_RULES.tolerance * 100);
    const gated = lock() ? ' aria-disabled="true"' : "";
    const rows = arrivals(listSeen);
    const fresh = !listSeen;
    root.innerHTML = `<div class="cs-page cf-page${fresh ? " is-fresh" : ""}">
      <header class="cs-head">
        <h1 class="page-title">Coinflip</h1>
        <p class="cs-lede">Your pile against theirs. One toss takes both.</p>
      </header>
      ${gateNoticeHTML(lock())}
      <div class="cs-cols">
        <div class="cs-col-play">
          <section class="rt-box cs-new cs-mode" aria-labelledby="cf-new">
            <div class="cs-mode-art" aria-hidden="true">${coinArtHTML({ size: 116 })}</div>
            <div class="plate-head"><h2 id="cf-new">New flip</h2><span class="cs-tag">Bots are free</span></div>
            <dl class="cs-facts">
              <div><dt>You put up</dt><dd>Cards or slabs</dd></div>
              <div><dt>A match has to be</dt><dd>Within ${pctWin}%</dd></div>
              <div><dt>Nobody matches</dt><dd>Back in ${COINFLIP_RULES.openHours}h</dd></div>
              ${rec?.played ? `<div><dt>Your record</dt><dd>${rec.won} won of ${rec.played}</dd></div>` : ""}
            </dl>
            <div class="cs-actions">
              <button class="solid rt-go${lock() ? " is-gated" : ""}"${gated} type="button" data-new>Put up cards</button>
              <button class="ghost${lock() ? " is-gated" : ""}"${gated} type="button" data-bot>Flip a bot</button>
            </div>
          </section>
        </div>
        <div class="cs-col-live">
          <section class="cs-section" aria-labelledby="cf-open">
            <h2 class="cs-h" id="cf-open">Open flips${open.length ? ` <span${listSeen && openCount !== open.length ? ' class="is-bump"' : ""}>${open.length}</span>` : ""}</h2>
            <div class="cs-rows">${open.length ? open.map((f) => rowHTML(f, rows.attr(`o${f.id}`))).join("") : emptyBox("No open flips. Put up cards and wait for a match, or flip a bot.")}</div>
          </section>
          <section class="cs-section" aria-labelledby="cf-done">
            <h2 class="cs-h" id="cf-done">Recent flips</h2>
            <div class="cs-rows">${done.length ? done.slice(0, 12).map((f) => doneRowHTML(f, rows.attr(`d${f.id}`))).join("") : emptyBox("No flips have finished yet.")}</div>
          </section>
          ${howItWorks()}
        </div>
      </div>
    </div>`;
    listSeen = rows.next;
    openCount = open.length;
    if (Math.abs(window.scrollY - scroll) > 2) window.scrollTo(0, scroll);
  }

  const rowHTML = (flip, attr = "") => {
    const mine = isMine(flip);
    const left = timeLeft(flip.expiresAt - clockNow());
    return `<article class="rt-row cs-row cf-row" data-id="${esc(flip.id)}"${attr}>
      <a class="rt-row-lab cs-row-lab" href="/casino/coinflip/${esc(flip.id)}" data-open="${esc(flip.id)}" tabindex="-1" aria-hidden="true">${seatAvatar(flip.host)}</a>
      <a class="cs-row-main" href="/casino/coinflip/${esc(flip.id)}" data-open="${esc(flip.id)}">
        <span class="cs-row-line"><b>${esc(playerName(flip.host))}</b><small>${countLine(flip.hostStake, flip.hostSlabs)}${left ? `, ${left} left` : ""}</small></span>
        ${stakeStack(flip.hostStake, 3, "cs-row-stack", flip.hostSlabs)}
      </a>
      <span class="cs-row-end"><span class="cs-row-fig">${coinTag(flip.hostValue)}</span>${
        mine ? `<button class="ghost sm cs-act is-quiet" type="button" data-cancel="${esc(flip.id)}">Cancel</button>` : `<button class="ghost sm cs-act" type="button" data-match="${esc(flip.id)}">Match</button>`
      }</span>
    </article>`;
  };

  const doneRowHTML = (flip, attr = "") => {
    const winner = flip.winner === "host" ? flip.host : flip.guest;
    const loser = flip.winner === "host" ? flip.guest : flip.host;
    return `<a class="rt-row cs-row cs-row-link cf-row is-done" href="/casino/coinflip/${esc(flip.id)}" data-open="${esc(flip.id)}"${attr}>
      <span class="rt-row-lab cs-row-lab">${seatAvatar(winner)}</span>
      <span class="cs-row-main">
        <span class="cs-row-line"><b>${esc(playerName(winner))}</b><small>beat ${esc(playerName(loser))}${flip.bot ? ", a bot" : ""}</small></span>
        ${stakeStack([...(flip.hostStake || []), ...(flip.guestStake || [])], 3, "cs-row-stack", [...hostSlabs(flip), ...guestSlabs(flip)])}
      </span>
      <span class="cs-row-end"><span class="cs-row-fig">${coinTag(flip.hostValue + flip.guestValue)}</span></span>
    </a>`;
  };

  const howItWorks = () => `<details class="cs-how"><summary>How the flip stays fair</summary>
    <p>The moment a challenger matches, the server flips the coin. Their cards and yours move in the same step, so nothing can be taken back and nothing can be faked from a browser.</p>
    <p>Cards are priced at the current market price, the same price selling uses. A graded slab counts at its graded value, what it sells for, and the winner takes the slab itself. A challenger can be within ${Math.round(COINFLIP_RULES.tolerance * 100)}% of the stake, and a flip nobody matches returns your cards and slabs after ${COINFLIP_RULES.openHours} hours.</p>
    <p>Calling a bot is free. It puts up new cards, and when the stake is big or holds slabs, new graded slabs, worth up to ${Math.round(COINFLIP_RULES.botEdge * 100)}% less than yours. Win and you receive them, slabs included. Lose and yours leave the game. Either way the bot never gives away value.</p>
    <p>A slab that loses to a bot leaves the game. A guard on it stays with you.</p></details>`;

  // ---- The table ----------------------------------------------------------
  // A versus screen: the two players on slanted halves facing each other, the
  // coin between them, then the result and each pile in full under it.
  const sideHTML = (flip, side) => {
    const player = flip[side];
    const stake = side === "host" ? flip.hostStake : flip.guestStake;
    const slabs = (side === "host" ? flip.hostSlabs : flip.guestSlabs) || [];
    const label = side === "host" ? "Heads" : "Tails";
    if (!player || !stake) {
      const w = flip.window;
      return `<section class="cf-side is-${side} is-open-seat" data-side="${side}"><header class="cf-side-head"><span class="cf-face-tag">${label}</span><b>Open seat</b></header>
        <div class="cf-pile-empty rt-empty"><span class="rt-ball e" aria-hidden="true"></span>${flip.status === "open" ? `<p>Waiting for cards or slabs worth ${coins(w?.min)} to ${coins(w?.max)}.</p>` : `<p>Nobody matched.</p>`}</div></section>`;
    }
    return `<section class="cf-side is-${side}" data-side="${side}"><header class="cf-side-head"><span class="cf-face-tag">${label}</span><b>${esc(playerName(player))}</b><small>${countLine(stake, slabs)}</small></header>
      <div class="cf-pile">${pileTiles(stake, slabs)}</div></section>`;
  };

  /** One half of the versus band: who, their face of the coin, their pile as a stack and its value. */
  const halfHTML = (flip, side) => {
    const label = side === "host" ? "Heads" : "Tails";
    const player = side === "host" ? flip.host : flip.guestStake ? flip.guest : null;
    const stake = side === "host" ? flip.hostStake : flip.guestStake;
    const slabs = (side === "host" ? flip.hostSlabs : flip.guestSlabs) || [];
    const value = side === "host" ? flip.hostValue : flip.guestValue;
    const fig = player
      ? `<span class="cf-half-val">${coinTag(value)}</span><small class="cf-half-count">${esc(countLine(stake, slabs))}</small>`
      : `<span class="cf-half-val is-wait">${flip.status === "open" ? `${coins(flip.window?.min)} to ${coins(flip.window?.max)}` : "Nobody matched"}</span><small class="cf-half-count">${flip.status === "open" ? "Open seat" : "No challenger"}</small>`;
    return `<div class="cf-half is-${side}${player ? "" : " is-empty"}">
      <span class="cf-face-tag">${label}</span>
      ${playerChip(player)}
      <span class="cf-half-pile">${player ? stakeStack(stake, 4, "cf-half-stack", slabs) : `<span class="cf-half-slot" aria-hidden="true"></span>`}</span>
      ${fig}
    </div>`;
  };

  const centerHTML = (flip) => {
    const mine = isMine(flip);
    let body = "";
    if (flip.status === "open") {
      const left = timeLeft(flip.expiresAt - clockNow());
      body = mine
        ? `<p class="cf-line"><b>Waiting for a challenger.</b> ${left ? `Your ${stakeWord(flip)} come back in ${left} if nobody matches.` : ""}</p>
           <div class="cf-btns is-pair"><button class="ghost" type="button" data-copy>${icon("link")}Copy link</button><button class="ghost" type="button" data-cancel="${esc(flip.id)}">Cancel</button></div>`
        : `<p class="cf-line"><b>Match ${coinTag(flip.hostValue)}</b> with cards or slabs worth ${coins(flip.window?.min)} to ${coins(flip.window?.max)}.</p>
           <div class="cf-btns"><button class="solid rt-go" type="button" data-match="${esc(flip.id)}">Match and flip</button></div>`;
    } else if (flip.status === "cancelled" || flip.status === "expired") {
      body = `<p class="cf-line"><b>This flip was cancelled.</b> The ${stakeWord(flip)} went back to ${esc(playerName(flip.host))}.</p><div class="cf-btns"><a class="ghost" href="/casino/coinflip" data-nav>Back to coinflip</a></div>`;
    } else {
      body = `<p class="cf-line cf-result" aria-live="polite"></p><div class="cf-tally"></div><div class="cf-btns is-pair cf-after" hidden></div>`;
    }
    return `<div class="cf-center">${body}</div>`;
  };

  const coinFor = (id) => (id && ctx.coinArt ? ctx.coinArt(id) : null);

  function paintTable(flip) {
    root.innerHTML = `<div class="cs-page cf-page cf-table" data-status="${esc(flip.status)}">
      <a class="cs-back" href="/casino/coinflip" data-nav>${icon("back")}Coinflip</a>
      <div class="cf-versus">
        ${halfHTML(flip, "host")}
        <div class="cf-mid"><div class="cf-coin-wrap">${coinStageHTML({ heads: coinFor(flip.hostCoin), tails: coinFor(flip.guestCoin), size: 150 })}</div><b class="cf-vs" aria-hidden="true">VS</b></div>
        ${halfHTML(flip, "guest")}
      </div>
      ${centerHTML(flip)}
      <div class="cf-arena">${sideHTML(flip, "host")}${sideHTML(flip, "guest")}</div>
    </div>`;
  }

  /** The call in a few words; the receipt under it carries the figures. */
  const headline = (flip) => {
    const hostWon = flip.winner === "host";
    if (isMine(flip) || isGuest(flip)) return hostWon === isMine(flip) ? "You take it" : `${playerName(hostWon ? flip.host : flip.guest)} takes it`;
    return `${playerName(hostWon ? flip.host : flip.guest)} takes it`;
  };

  /** Both piles and who took them, as a receipt. The viewer's win is the red row. */
  const tallyHTML = (flip) => {
    const hostWon = flip.winner === "host";
    const playing = isMine(flip) || isGuest(flip);
    const won = playing && hostWon === isMine(flip);
    const name = (p, side) => ((side === "host" ? isMine(flip) : isGuest(flip)) ? "Your pile" : `${esc(playerName(p))}'s pile`);
    const rows = [
      [`${name(flip.host, "host")} <small>Heads</small>`, flip.hostValue],
      [`${name(flip.guest, "guest")} <small>Tails</small>`, flip.guestValue],
    ];
    if (won) rows.push(["You win", flip.hostValue + flip.guestValue, "hit"]);
    else if (playing) rows.push(["You lose", isMine(flip) ? flip.hostValue : flip.guestValue, "total"]);
    else rows.push([`${esc(playerName(hostWon ? flip.host : flip.guest))} wins`, flip.hostValue + flip.guestValue, "total"]);
    return receiptHTML(rows);
  };

  const outcome = (flip) => {
    const total = coins(flip.hostValue + flip.guestValue);
    const hostWon = flip.winner === "host";
    const winner = hostWon ? flip.host : flip.guest;
    const anySlab = hostSlabs(flip).length + guestSlabs(flip).length > 0;
    const of = anySlab ? "cards and slabs" : "cards";
    if (isMine(flip) || isGuest(flip)) {
      const won = hostWon === isMine(flip);
      const mineValue = isMine(flip) ? flip.hostValue : flip.guestValue;
      const mine = isMine(flip) ? hostSlabs(flip) : guestSlabs(flip);
      if (won) return `You take it. ${total} coins of ${of} are yours.`;
      return `${playerName(winner)} takes it. You lose ${coins(mineValue)} coins of ${mine.length ? "cards and slabs" : "cards"}.`;
    }
    return `${playerName(winner)} takes ${total} coins of ${of}.`;
  };

  /** A quiet second line when the viewer lost a slab: where it went, and that its guard stays. */
  const outcomeNote = (flip) => {
    if (!(isMine(flip) || isGuest(flip))) return "";
    const hostWon = flip.winner === "host";
    if (hostWon === isMine(flip)) return "";
    const mine = isMine(flip) ? hostSlabs(flip) : guestSlabs(flip);
    if (!mine.length) return "";
    const winner = hostWon ? flip.host : flip.guest;
    const gone = winner?.bot
      ? `${mine.length === 1 ? "Your slab leaves" : "Your slabs leave"} the game with the house bot.`
      : `${mine.length === 1 ? "Your slab goes" : "Your slabs go"} to ${playerName(winner)}.`;
    return `${gone}${mine.some((sl) => sl.guard) ? " A guard stays with you." : ""}`;
  };

  /** Show one flip. A fresh finished flip plays its toss once; everything else just shows. */
  function applyFlip(flip, { fromPoll = false } = {}) {
    const prev = table?.flip;
    table = { flip };
    const fresh = flip.status === "done" && clockNow() - flip.flippedAt < FRESH_MS && !seenSet().has(flip.id);
    // The joiner's own answer and the table poll can both deliver the same finished flip: paint it once.
    if (prev && flip.status === "done" && prev.id === flip.id && prev.status === "done") return;
    const changed = !prev || prev.status !== flip.status || prev.guest?.userId !== flip.guest?.userId;
    if (!changed && fromPoll && flip.status === "open") {
      // Only the countdown moves while it waits.
      const line = root.querySelector(".cf-line");
      if (line && isMine(flip)) line.innerHTML = `<b>Waiting for a challenger.</b> ${timeLeft(flip.expiresAt - clockNow()) ? `Your ${stakeWord(flip)} come back in ${timeLeft(flip.expiresAt - clockNow())} if nobody matches.` : ""}`;
      return;
    }
    if (!changed && fromPoll) return;
    paintTable(flip);
    if (flip.status !== "done") return;
    if (fresh) play(flip);
    else settle(flip, false);
  }

  function settle(flip, animated) {
    const page = root.querySelector(".cf-table");
    if (!page) return;
    const coin = root.querySelector(".cf-coin");
    if (coin) restCoin(coin, flip.winner === "host" ? "heads" : "tails");
    page.classList.add("is-decided", flip.winner === "host" ? "host-won" : "guest-won");
    // The result plate: yellow for a win (or a flip you only watched), ink when you lost. It slams in after a live toss.
    if (isMine(flip) || isGuest(flip)) page.classList.add((flip.winner === "host") === isMine(flip) ? "you-won" : "you-lost");
    page.classList.toggle("is-live", Boolean(animated));
    const line = root.querySelector(".cf-result");
    if (line) {
      line.textContent = headline(flip);
      line.setAttribute("aria-label", outcome(flip));
    }
    const tally = root.querySelector(".cf-tally");
    if (tally && !tally.firstChild) {
      tally.outerHTML = tallyHTML(flip);
      // A live win counts up from your own pile to both piles: what just came over.
      const hit = animated ? root.querySelector(".cf-center .is-hit .bt-coins") : null;
      if (hit) setTimeout(() => rollCoins(hit, isMine(flip) ? flip.hostValue : flip.guestValue, flip.hostValue + flip.guestValue, 700), 380);
    }
    const note = outcomeNote(flip);
    if (line && note && !root.querySelector(".cf-note")) root.querySelector(".cf-after")?.insertAdjacentHTML("beforebegin", `<p class="cs-note cf-note">${esc(note)}</p>`);
    const after = root.querySelector(".cf-after");
    if (after) {
      after.hidden = false;
      after.classList.toggle("is-pair", isMine(flip) || isGuest(flip));
      after.innerHTML = `<a class="ghost" href="/casino/coinflip" data-nav>All flips</a>${
        isMine(flip) || isGuest(flip) ? `<button class="solid" type="button" data-new>Flip again</button>` : ""}`;
      const won = (flip.winner === "host") === isMine(flip);
      if ((isMine(flip) || isGuest(flip)) && won && !root.querySelector("[data-winnings]")) {
        after.insertAdjacentHTML("beforebegin", winningsSlot("coinflip", flip.id));
        mountWinnings(root.querySelector("[data-winnings]"), { source: "coinflip", id: flip.id, ctx });
      }
    }
    if (animated) {
      ctx.buzz?.([18, 40, 26]);
      window.ppSfx?.("coinLand");
      if (isMine(flip) || isGuest(flip)) {
        const won = (flip.winner === "host") === isMine(flip);
        window.ppSfx?.(won ? "flipWin" : "flipLose", { delay: 0.5 });
        if (won) window.ppSfx?.("coinShower", { delay: 0.85 });
      }
    }
  }

  async function play(flip) {
    const mark = ++playing;
    markSeen(flip.id);
    const page = root.querySelector(".cf-table");
    const coin = root.querySelector(".cf-coin");
    const line = root.querySelector(".cf-result");
    if (line) line.textContent = "In the air";
    page?.classList.add("is-flipping");
    if (coin && ctx.motion?.() !== false) window.ppSfx?.("coinToss", { dur: TOSS_MS / 1000 - 0.15 });
    if (coin) await flipCoin(coin, flip.winner === "host" ? "heads" : "tails", { ms: TOSS_MS });
    if (mark !== playing || !visible) return;
    page?.classList.remove("is-flipping");
    settle(flip, true);
    ctx.applySave?.(pendingSave);
    pendingSave = null;
  }
  let pendingSave = null;

  // ---- Actions ------------------------------------------------------------
  const needSignIn = () => {
    if (signedIn()) return false;
    ctx.toast?.("Sign in to flip. Your cards and slabs are what you put up.");
    ctx.signIn?.();
    return true;
  };

  function openCreate({ withBot }) {
    if (needSignIn()) return;
    if (lock()) return ctx.toast?.(gateRefusal(lock()));
    ctx.picker.open({
      title: withBot ? "Flip a bot" : "Put up cards or slabs",
      lede: withBot ? "Pick the cards or slabs to risk. The bot answers with cards or slabs worth a little less." : `Pick the cards or slabs to put on the table. A player matches them within ${Math.round(COINFLIP_RULES.tolerance * 100)}%.`,
      confirmLabel: (total) => (withBot ? `Flip a bot for ${coins(total)}` : `Put up ${coins(total)}`),
      busyLabel: withBot ? "Tossing" : "Putting them up",
      onConfirm: async (cards, _total, _choices, slabIds) => {
        const data = await post(withBot ? "/api/casino/coinflips/bot" : "/api/casino/coinflips", { requestId: uuid(), cards, slabs: slabIds || [] });
        ctx.clock.sync(data.serverNow);
        if (withBot) pendingSave = data.save;
        else ctx.applySave?.(data.save);
        ctx.navigate(`/casino/coinflip/${data.flip.id}`);
        if (withBot) {
          // The table page mounts on navigation; hand it the flip so the toss starts at once.
          setTimeout(() => { if (mode === "table" && flipId === data.flip.id) applyFlip(data.flip); }, 0);
        }
      },
    });
  }

  function openMatch(id) {
    if (needSignIn()) return;
    if (lock()) return ctx.toast?.(gateRefusal(lock()));
    const flip = (table?.flip?.id === id ? table.flip : list?.open?.find((f) => f.id === id));
    if (!flip?.window) return;
    ctx.picker.open({
      title: `Match ${coins(flip.hostValue)} coins`,
      lede: `${playerName(flip.host)} is risking ${countLine(flip.hostStake, flip.hostSlabs)}. Match them with cards or slabs and the coin decides.`,
      target: { min: flip.window.min, max: flip.window.max, value: flip.hostValue },
      confirmLabel: (total) => `Match and flip ${coins(total)}`,
      busyLabel: "Flipping",
      onConfirm: async (cards, _total, _choices, slabIds) => {
        const data = await post(`/api/casino/coinflips/${encodeURIComponent(id)}/join`, { cards, slabs: slabIds || [] });
        ctx.clock.sync(data.serverNow);
        pendingSave = data.save;
        if (mode === "table" && flipId === id) { table = { flip: data.flip }; paintTable(data.flip); play(data.flip); }
        else {
          ctx.navigate(`/casino/coinflip/${id}`);
          setTimeout(() => { if (mode === "table" && flipId === id) applyFlip(data.flip); }, 0);
        }
      },
    });
  }

  async function cancelFlip(id) {
    try {
      const data = await post(`/api/casino/coinflips/${encodeURIComponent(id)}/cancel`);
      ctx.applySave?.(data.save);
      ctx.toast?.(`Flip cancelled. Your ${stakeWord(data.flip)} are back.`);
      if (mode === "table") applyFlip(data.flip);
      else loadList();
    } catch (err) {
      ctx.toast?.(err?.message || "Couldn't cancel that flip.");
    }
  }

  root.addEventListener("click", (e) => {
    if (!visible) return;
    const nav = e.target.closest("[data-nav], [data-open]");
    if (nav && !(e.metaKey || e.ctrlKey || e.shiftKey || e.button)) {
      e.preventDefault();
      ctx.navigate(nav.getAttribute("href"));
      return;
    }
    if (e.target.closest("[data-new]")) return openCreate({ withBot: false });
    if (e.target.closest("[data-bot]")) return openCreate({ withBot: true });
    const match = e.target.closest("[data-match]");
    if (match) return openMatch(match.dataset.match);
    const cancel = e.target.closest("[data-cancel]");
    if (cancel) return cancelFlip(cancel.dataset.cancel);
    if (e.target.closest("[data-copy]")) {
      const url = `${location.origin}/casino/coinflip/${flipId}`;
      navigator.clipboard?.writeText(url).then(() => ctx.toast?.("Link copied."), () => ctx.toast?.(url));
      return;
    }
    const card = e.target.closest("[data-inspect]");
    if (card) ctx.inspect?.({ id: card.dataset.inspect, reverse: card.dataset.rev === "1" });
  });

  // ---- Lifecycle ----------------------------------------------------------
  function show(id = "") {
    const nextMode = id ? "table" : "list";
    if (visible && mode === nextMode && flipId === id) return;
    visible = true;
    stop();
    playing++;
    mode = nextMode;
    flipId = id;
    table = null;
    listSeen = null;
    root.innerHTML = loadingPage("cf-page", mode === "list" ? "Coinflip" : "");
    if (mode === "list") loadList();
    else loadTable(true);
  }
  function hide() {
    visible = false;
    stop();
    token++;
    playing++;
    mode = "list";
    flipId = "";
    ctx.picker.close();
  }
  return { show, hide };
}
