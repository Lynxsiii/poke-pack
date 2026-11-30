// Every page and state scripts/layout-check.mjs visits. Add a route here when
// you add a page; add a state when a page opens a sheet, a dialog or a flow.
//
// path    the address to open
// guest   open it signed out (dev-serve serves a request with cookie guest=1 signed out)
// quick   part of --quick (the pre-merge run)
// states  extra states: name -> async (page, ctx) => {}. Each runs on a fresh load of
//         the path. ctx.phone is true at phone sizes. Throw to skip a state that
//         doesn't apply at this size ("skip: ..." is reported as skipped, not failed).
//         A state that opens a dropdown returns its selector: only what is inside
//         it is checked, since a dropdown covering the page is the point of it.

const clickFirst = async (page, selectors, what) => {
  for (const sel of selectors) {
    const loc = page.locator(sel);
    const n = await loc.count();
    for (let i = 0; i < n; i++) {
      const el = loc.nth(i);
      if (await el.isVisible().catch(() => false)) {
        await el.click({ timeout: 4000 });
        return el;
      }
    }
  }
  throw new Error(`skip: no visible ${what}`);
};
const settle = (page, ms = 900) => page.waitForTimeout(ms);

const menu = async (page, ctx) => {
  if (ctx.phone) await clickFirst(page, ["#hud-me", ".tabbar .nav-more summary"], "menu button");
  else await clickFirst(page, ["#trainer-chip"], "trainer menu");
  await settle(page);
  return ctx.phone ? null : "#me-menu";
};
const more = async (page, ctx) => {
  if (ctx.phone) throw new Error("skip: the More group is a computer-size menu");
  await clickFirst(page, [".nav-grp-more"], "More group");
  await settle(page);
  return ".nav-more-list";
};
const search = async (page, ctx) => {
  if (ctx.phone) await clickFirst(page, ["#hud-me"], "menu button").then(() => settle(page, 500));
  await clickFirst(page, ["#search-open", "header .tab-search", "[data-search-open]", "#search-open-tab"], "search button");
  await page.locator("#search-input").fill("pikachu");
  await settle(page, 1500);
};
const viewer = (selectors) => async (page) => {
  await clickFirst(page, selectors, "card to open");
  await settle(page, 1500);
};
const rip = async (page) => {
  await clickFirst(page, ["#shop-rip"], "rip button");
  await settle(page, 1500);
  await clickFirst(page, ["#skip-btn"], "Reveal all");
  await settle(page, 2500);
};
// The card game's table: the lesson, set up and one Energy attached, then the attack sheet open.
const tcgClick = (page, sel, ms = 900) => page.evaluate((s) => document.querySelector(s)?.click(), sel).then(() => settle(page, ms));
const tcgTable = async (page) => {
  await tcgClick(page, "[data-lesson]", 5000);
  if (!(await page.locator(".tg-table").count())) throw new Error("skip: the lesson didn't open");
  await tcgClick(page, '[data-act="coach-next"]');
  await tcgClick(page, '.tg-hand [data-hand][aria-label="Hitmonchan"]');
  await tcgClick(page, '.tg-hand [data-hand][aria-label="Machop"]');
  await tcgClick(page, '[data-act="start"]', 7000);
  await tcgClick(page, '[data-act="coach-next"]');
};
const tcgAttacks = async (page) => {
  await tcgTable(page);
  await tcgClick(page, '.tg-hand [data-hand][aria-label="Fighting Energy"]', 500);
  await tcgClick(page, ".tg-spot-me .tg-mon", 1800);
  await tcgClick(page, ".tg-spot-me .tg-mon");
};
const tab = (sel) => async (page) => {
  await clickFirst(page, [sel], sel);
  await settle(page);
};

export const ROUTES = [
  { path: "/home", quick: true, states: { menu, more, search } },
  { path: "/packs", quick: true },
  { path: "/packs/me5", quick: true, states: { rip, viewer: viewer([".chase-row [data-inspect]", "[data-inspect]"]) } },
  { path: "/packs/base1" },
  { path: "/packs/sv3pt5" },
  { path: "/bulk", quick: true, states: { viewer: viewer([".slot-face"]) } },
  { path: "/bulk/sealed" },
  { path: "/binder", quick: true },
  { path: "/binder/sets" },
  { path: "/binder/b/main" },
  { path: "/wishlist" },
  { path: "/cart" },
  { path: "/casino", quick: true },
  { path: "/casino/coinflip", quick: true },
  { path: "/casino/jackpot" },
  { path: "/casino/upgrader" },
  { path: "/casino/tins", quick: true },
  { path: "/casino/fair" },
  { path: "/casino/beta" },
  { path: "/battles", quick: true },
  { path: "/grading", quick: true },
  { path: "/grading/send" },
  { path: "/grading/bulk" },
  { path: "/cert" },
  { path: "/trades" },
  { path: "/gear", quick: true },
  { path: "/account", quick: true, states: { achievements: tab('[data-acct-tab="achievements"]'), levels: tab('[data-acct-tab="levels"]'), picture: tab('[data-acct-tab="picture"]') } },
  { path: "/account/security" },
  { path: "/u/devtester", quick: true },
  { path: "/u/devfriend" },
  { path: "/social", quick: true },
  { path: "/social/devfriend" },
  { path: "/rankings" },
  { path: "/lounge" },
  { path: "/settings" },
  { path: "/notes" },
  { path: "/terms" },
  { path: "/privacy" },
  { path: "/legal" },
  { path: "/home", guest: true, quick: true },
  { path: "/play", quick: true, states: { table: tcgTable, attacks: tcgAttacks } },
  { path: "/signin", guest: true, quick: true },
  { path: "/signup", guest: true },
  { path: "/packs/me5", guest: true },
  { path: "/casino", guest: true },
];
