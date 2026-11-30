// Layout checker: opens every page in scripts/layout-check-routes.mjs at phone and
// computer sizes in Chromium (Chrome, Edge) and WebKit (Safari), scrolls through it
// and flags text or buttons covered by something else, things cut off by their box
// or the screen edge, sideways page scroll, broken images, white rims on cut-out
// photos, console errors and failed requests. See docs/layout-check.md.
//
//   node scripts/layout-check.mjs            full sweep (both engines, 5 sizes)
//   node scripts/layout-check.mjs --quick    pre-merge run (quick routes, 3 configs)
//   options: --engines chromium,webkit  --sizes phone,se,1280,1440,1920
//            --routes /home,/bulk  --workers 4  --out <dir>  --update-baseline
//            --all (list known issues too)  --base-url http://127.0.0.1:5174 (skip dev-serve)
//
// Exit code 1 when something new turns up that is not in
// scripts/layout-check-baseline.json. Truncated text (an ellipsis) is listed, never fails.
import { createRequire } from "node:module";
import { spawn, execSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync, existsSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { ROUTES } from "./layout-check-routes.mjs";
import { layoutProbe } from "./lib/layout-probe.js";

const require = createRequire(import.meta.url);
const pw = (() => {
  try { return require("playwright"); } catch {
    return require(execSync("npm root -g").toString().trim() + "/playwright");
  }
})();

const argv = process.argv.slice(2);
const flag = (n) => argv.includes(n);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const QUICK = flag("--quick");
const SIZES = {
  phone: { width: 390, height: 664, phone: true },
  se: { width: 375, height: 548, phone: true },
  1280: { width: 1280, height: 800 },
  1440: { width: 1440, height: 900 },
  1920: { width: 1920, height: 1080 },
};
const engines = opt("--engines", "chromium,webkit").split(",");
const sizes = opt("--sizes", "phone,se,1280,1440,1920").split(",");
const configs = QUICK && !opt("--sizes") && !opt("--engines")
  ? [["chromium", "phone"], ["chromium", "1440"], ["webkit", "phone"]]
  : engines.flatMap((e) => sizes.map((s) => [e, s]));
const onlyRoutes = opt("--routes", "") ? opt("--routes").split(",") : null;
const routes = ROUTES.filter((r) => (!QUICK || r.quick || onlyRoutes) && (!onlyRoutes || onlyRoutes.includes(r.path)));
const WORKERS = Number(opt("--workers", 4));
const root = new URL("..", import.meta.url);
const OUT = opt("--out", new URL(".layout-check/", root).pathname);
const BASELINE = new URL("scripts/layout-check-baseline.json", root);
const SHOW_ALL = flag("--all");

const baseline = existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, "utf8")) : { issues: {} };
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT + "shots", { recursive: true });

// ---------- the local site ----------
const freePort = () => new Promise((res) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); });
let server = null;
let BASE = opt("--base-url", "");
if (!BASE) {
  const port = await freePort();
  BASE = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, [new URL("scripts/dev-serve.mjs", root).pathname, "--port", String(port)], { stdio: ["ignore", "pipe", "pipe"] });
  server.stderr.on("data", () => {});
  await new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error("dev-serve did not start")), 30000);
    server.stdout.on("data", (d) => { if (/dev-serve: http/.test(String(d))) { clearTimeout(t); res(); } });
    server.on("exit", (c) => rej(new Error("dev-serve exited " + c)));
  });
}
const stop = () => { try { server?.kill(); } catch {} };
process.on("exit", stop);
process.on("SIGINT", () => { stop(); process.exit(130); });

// Hotlinked images are fetched by Node (the browsers don't trust the sandbox proxy) and cached.
const remote = new Map();
const routeRemote = async (route) => {
  const url = route.request().url();
  if (url.startsWith(BASE) || url.startsWith("data:")) return route.continue();
  if (!/\.(png|jpe?g|webp|avif|gif|svg)(\?|$)|images\.|cdn|scrydex|tcgplayer/i.test(url)) return route.abort();
  try {
    let hit = remote.get(url);
    if (!hit) {
      const r = await fetch(url, { signal: AbortSignal.timeout(15000) });
      hit = { status: r.status, body: Buffer.from(await r.arrayBuffer()), type: r.headers.get("content-type") || "application/octet-stream" };
      remote.set(url, hit);
    }
    return route.fulfill({ status: hit.status, body: hit.body, headers: { "content-type": hit.type, "access-control-allow-origin": "*" } });
  } catch { return route.abort(); }
};

// ---------- jobs ----------
const routeKey = (r, state) => `${r.path}${r.guest ? " (signed out)" : ""}${state ? " #" + state : ""}`;
const jobs = [];
for (const r of routes) for (const state of [null, ...Object.keys(r.states || {})]) for (const [engine, size] of configs) jobs.push({ r, state, engine, size });

const keyOf = (i) => `${i.kind}|${i.route}|${i.el}|${i.by}`;
const isNew = (i) => i.kind !== "truncated" && !baseline.issues[keyOf(i)];
const found = new Map(); // key -> issue with where[]
const skipped = [];
const errors = [];
let shotN = 0;

const norm = (s) => String(s).replace(/https?:\/\/127\.0\.0\.1:\d+/g, "").replace(/\d{3,}/g, "N").replace(/\s+/g, " ").slice(0, 160);

async function runJob(browser, job) {
  const { r, state, engine, size } = job;
  const sz = SIZES[size];
  const context = await browser.newContext({
    viewport: { width: sz.width, height: sz.height },
    deviceScaleFactor: 1,
    hasTouch: Boolean(sz.phone),
    ...(engine === "chromium" && sz.phone ? { isMobile: true } : {}),
    reducedMotion: "reduce",
  });
  if (r.guest) await context.addCookies([{ name: "guest", value: "1", url: BASE }]);
  await context.addInitScript(() => {
    try { localStorage.setItem("pokepack.tour.done", "1"); } catch {}
    document.addEventListener("DOMContentLoaded", () => {
      const s = document.createElement("style");
      s.textContent = "html{scroll-behavior:auto!important}";
      document.head.appendChild(s);
    });
  });
  await context.route("**/*", routeRemote);
  const page = await context.newPage();
  const where = `${engine} ${size}`;
  const route = routeKey(r, state);
  const local = [];
  page.on("console", (m) => { if (m.type() === "error" && !/net::ERR_FAILED|status of 401/.test(m.text())) local.push({ kind: "console", el: norm(m.text()), by: "", text: norm(m.text()) }); });
  page.on("pageerror", (e) => local.push({ kind: "console", el: norm(e.message), by: "page error", text: norm(e.message) }));
  page.on("response", (res) => {
    const u = res.url();
    if (u.startsWith(BASE) && res.status() >= 400 && !(res.status() === 401 && /\/api\/me$/.test(u))) local.push({ kind: "request", el: norm(new URL(u).pathname), by: String(res.status()), text: `${res.status()} ${norm(new URL(u).pathname)}` });
  });
  try {
    await page.goto(BASE + r.path, { waitUntil: "load", timeout: 30000 });
    await page.waitForTimeout(1500);
    // The loading screen (three flipping cards) can still be up on a slow run;
    // its mid-flip letters read as clipped. Wait for it to go, plus its fade.
    if (await page.evaluate(() => !document.body.classList.contains("is-ready"))) {
      await page.waitForFunction(() => document.body.classList.contains("is-ready"), null, { timeout: 15000 }).catch(() => {});
      await page.waitForTimeout(500);
    }
    let scope = null;
    if (state) {
      try { scope = await r.states[state](page, { phone: Boolean(sz.phone), engine, size }); }
      catch (e) {
        if (/^skip:/.test(e.message)) { skipped.push(`${route} @ ${where}: ${e.message.slice(6)}`); return; }
        throw e;
      }
    }
    const seenSrc = [];
    const total = await page.evaluate(() => document.documentElement.scrollHeight);
    const step = Math.round(sz.height * 0.85);
    const maxY = Math.max(0, total - sz.height);
    const stops = [];
    for (let y = 0; y < maxY && stops.length < 9; y += step) stops.push(y);
    stops.push(1e7); // the real end, however much the page grew while scrolling
    let shotsHere = 0;
    for (let k = 0; k < stops.length; k++) {
      // A sheet or dialog: don't scroll the page under it.
      if (k > 0 && state) break;
      await page.evaluate((y) => window.scrollTo({ top: y, behavior: "instant" }), stops[k]);
      await page.waitForTimeout(k === 0 ? 300 : 350);
      // "bottom" only when the page really can't scroll further (a fixed bottom bar then hides content for good).
      const atEnd = await page.evaluate(() => scrollY + innerHeight >= document.documentElement.scrollHeight - 2);
      const phase = k === 0 ? (atEnd ? "both" : "top") : atEnd ? "bottom" : "mid";
      const res = await page.evaluate(`(${layoutProbe.toString()})(${JSON.stringify({ phase, whiteEdges: true, seenSrc, scope })})`);
      if (process.env.LC_DEBUG) console.log(route, where, phase, stops[k], res.scrollY, res.issues.length);
      const fresh = [];
      for (const i of res.issues) {
        if (i.kind === "_seen") { seenSrc.push(i.text); continue; }
        i.route = route;
        if (local.some((x) => keyOf({ ...x, route }) === keyOf(i))) continue;
        local.push(i);
        if (isNew(i) || SHOW_ALL) fresh.push(i);
      }
      // A picture of each new issue, outlined in red, where it is on screen right now.
      for (const i of fresh) {
        if (shotsHere >= 4 || !i.box || found.get(keyOf(i))?.shot) continue;
        const y = await page.evaluate(() => scrollY);
        const vy = i.box.y - y;
        if (vy + i.box.h < 0 || vy > sz.height) continue;
        const file = `shots/${String(++shotN).padStart(3, "0")}-${i.kind}.png`;
        await page.evaluate((b) => {
          const d = document.createElement("div");
          d.id = "__lc_mark";
          d.style.cssText = `position:fixed;left:${b.x - 3}px;top:${b.y - 3}px;width:${b.w + 6}px;height:${b.h + 6}px;outline:3px solid #ff2d55;outline-offset:0;z-index:2147483647;pointer-events:none;box-shadow:0 0 0 9999px rgba(0,0,0,.25)`;
          document.body.appendChild(d);
        }, { ...i.box, y: vy });
        await page.screenshot({ path: OUT + file });
        await page.evaluate(() => document.getElementById("__lc_mark")?.remove());
        i.shot = file;
        shotsHere++;
      }
    }
  } catch (e) {
    errors.push(`${route} @ ${where}: ${e.message.split("\n")[0]}`);
  } finally {
    for (const i of local) {
      i.route = route;
      const k = keyOf(i);
      const cur = found.get(k);
      if (cur) { if (!cur.where.includes(where)) cur.where.push(where); if (!cur.shot && i.shot) cur.shot = i.shot; }
      else found.set(k, { ...i, key: k, where: [where] });
    }
    await context.close().catch(() => {});
  }
}

const started = Date.now();
const browsers = {};
for (const e of new Set(configs.map((c) => c[0]))) browsers[e] = await pw[e].launch();
let next = 0, done = 0;
const tick = () => { if (process.stdout.isTTY) process.stdout.write(`\r${done}/${jobs.length} pages`); };
await Promise.all(Array.from({ length: WORKERS }, async () => {
  while (next < jobs.length) {
    const job = jobs[next++];
    let timer;
    await Promise.race([runJob(browsers[job.engine], job), new Promise((res) => { timer = setTimeout(() => { errors.push(`${routeKey(job.r, job.state)} @ ${job.engine} ${job.size}: timed out`); res(); }, 90000); })]);
    clearTimeout(timer);
    done++;
    tick();
  }
}));
for (const b of Object.values(browsers)) await b.close();
stop();

// ---------- report ----------
const all = [...found.values()];
const fresh = all.filter(isNew);
const known = all.filter((i) => i.kind !== "truncated" && !isNew(i));
const truncated = all.filter((i) => i.kind === "truncated");
const gone = Object.keys(baseline.issues).filter((k) => !found.has(k) && routes.some((r) => k.split("|")[1].startsWith(r.path)));
const secs = Math.round((Date.now() - started) / 1000);
const line = (i) => `- **${i.kind}** on \`${i.route}\` (${i.where.join(", ")}): \`${i.el}\`${i.by ? ` by \`${i.by}\`` : ""}${i.text ? ` — "${i.text}"` : ""}${i.byText ? ` under "${i.byText}"` : ""}${i.cut ? ` (${i.cut}px)` : ""}${i.shot ? ` [shot](${i.shot})` : ""}`;
const md = [
  `# Layout check`,
  ``,
  `${jobs.length} page loads (${routes.length} routes, ${configs.map((c) => c.join(" ")).join(", ")}) in ${secs}s.`,
  ``,
  `## New (${fresh.length})`,
  ...fresh.map(line),
  ``,
  `## Known, in the baseline (${known.length})`,
  ...known.map((i) => line(i) + (baseline.issues[i.key]?.note ? ` — ${baseline.issues[i.key].note}` : "")),
  ``,
  `## Truncated with an ellipsis (${truncated.length}, never fails)`,
  ...truncated.map(line),
  ``,
  `## Baseline entries no longer seen (${gone.length})`,
  ...gone.map((k) => `- ${k}`),
  ``,
  `## Skipped states (${skipped.length})`,
  ...skipped.map((s) => `- ${s}`),
  ``,
  `## Pages that failed to check (${errors.length})`,
  ...errors.map((s) => `- ${s}`),
].join("\n");
writeFileSync(OUT + "report.md", md);
writeFileSync(OUT + "report.json", JSON.stringify({ secs, jobs: jobs.length, fresh, known, truncated, gone, skipped, errors }, null, 1));

if (flag("--update-baseline")) {
  const issues = {};
  for (const i of [...fresh, ...known]) issues[i.key] = baseline.issues[i.key] || { kind: i.kind, route: i.route, note: "" };
  // Entries for routes this run didn't visit stay.
  for (const [k, v] of Object.entries(baseline.issues)) if (!routes.some((r) => k.split("|")[1].startsWith(r.path))) issues[k] = v;
  writeFileSync(BASELINE, JSON.stringify({ about: "Known layout-check issues that are on purpose or not yet fixed. Give each a note saying why. See docs/layout-check.md.", issues }, null, 1) + "\n");
  console.log(`\nbaseline: ${Object.keys(issues).length} entries written`);
}
console.log(`\n${fresh.length} new, ${known.length} known, ${truncated.length} truncated, ${errors.length} pages failed, ${secs}s. Report: ${OUT}report.md`);
process.exit(fresh.length || errors.length ? 1 : 0);
