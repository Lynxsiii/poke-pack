/* Report a player (Report on their profile): a reason, a note, sent to the owner's reports inbox (worker/admin-mail.js
   POST /api/report, 5 a day). openReport(handle, { api, esc, toast }) */
const REASONS = [
  ["cheating", "Cheating or exploiting"],
  ["scam", "Scam or unfair trade"],
  ["abuse", "Rude, hateful or harassing"],
  ["name", "Bad name or picture"],
  ["spam", "Spam"],
  ["other", "Something else"],
];

export function openReport(handle, { api, esc, toast, where = "profile" }) {
  document.getElementById("report-sheet")?.remove();
  const d = document.createElement("dialog");
  d.id = "report-sheet";
  d.className = "rp-sheet";
  d.innerHTML = `<form class="rp-form" method="dialog">
    <h2 class="rp-h">Report @${esc(handle)}</h2>
    <fieldset class="rp-reasons"><legend>What's wrong?</legend>
      ${REASONS.map(([v, l], i) => `<label class="rp-reason"><input type="radio" name="reason" value="${v}"${i === 0 ? " checked" : ""} /> ${esc(l)}</label>`).join("")}</fieldset>
    <label class="rp-field"><span>Anything we should know (optional)</span><textarea name="note" rows="3" maxlength="500"></textarea></label>
    <p class="rp-msg" role="status"></p>
    <div class="rp-keys"><button class="ghost" type="button" data-rp-cancel>Cancel</button><button class="solid" type="submit">Send report</button></div>
  </form>`;
  document.body.append(d);
  const close = () => { d.close(); d.remove(); };
  d.addEventListener("click", (e) => { if (e.target === d || e.target.closest("[data-rp-cancel]")) close(); });
  d.addEventListener("cancel", () => d.remove());
  d.querySelector("form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.currentTarget;
    const key = f.querySelector('[type="submit"]');
    key.disabled = true;
    try {
      await api("/api/report", { method: "POST", body: JSON.stringify({ handle, reason: f.reason.value, note: f.note.value, where }) });
      close();
      toast?.("Thanks. The report was sent and someone will look at it.");
    } catch (err) {
      f.querySelector(".rp-msg").textContent = err?.message || "That didn't send. Try again.";
      key.disabled = false;
    }
  });
  d.showModal();
}
