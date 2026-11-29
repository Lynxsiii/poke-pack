# Layout check

`scripts/layout-check.mjs` opens every page of the site, signed in and signed out,
at phone and computer sizes in Chromium (Chrome, Edge, most Android phones) and
WebKit (Safari on iPhone and Mac). It scrolls through each page and flags:

| kind | what it means |
| --- | --- |
| `covered` | text, a button or a small badge sits under something else that paints over it (a heart over a rarity tag; text under a fixed bar at the very end of the page) |
| `clipped` | text, an icon, a button or a badge is partly cut off by the box it sits in (a half-cut online dot) |
| `offscreen` | content runs past the left or right edge of the screen |
| `overflow` | the whole page scrolls sideways |
| `broken-image` | an image failed to load |
| `white-edge` | a cut-out product or pack photo with a leftover white rim |
| `console` / `request` | a script error, or a request to the site that failed |
| `truncated` | text cut short with an ellipsis (listed, never fails) |

It runs against `scripts/dev-serve.mjs` (the working tree plus the real Worker on
an in-memory database), so nothing touches the live site.

## Before every merge

```
node scripts/layout-check.mjs --quick
```

About two minutes: the pages marked `quick` in `scripts/layout-check-routes.mjs`
at phone 390×664 and 1440 in Chromium, and phone in WebKit. It exits with code 1
when something new turns up. Fix it, or, if it is on purpose, add it to the
baseline (below) with a note saying why. Open `.layout-check/report.md` for the
list; every new issue has a screenshot with the spot outlined in red in
`.layout-check/shots/`.

Check one page while you work on it:

```
node scripts/layout-check.mjs --routes /bulk --sizes phone,se --engines chromium,webkit
```

## Full sweep (nightly)

```
node scripts/layout-check.mjs
```

Every route and state, phone 390×664, small phone 375×548, and 1280, 1440 and
1920 wide, both engines. About 15 minutes with 4 workers.

## Adding pages and states

Add every new page to `scripts/layout-check-routes.mjs`. A page that opens a
sheet, a dialog or a flow gets a state: a function that clicks it open. Mark the
main pages `quick: true`.

## Baseline

`scripts/layout-check-baseline.json` lists issues that are on purpose (or known
and waiting on a decision). An issue is keyed by kind, page and the two elements
involved, not by size or engine. `--update-baseline` writes every current issue
into it, keeping existing notes; only do that after reading the report, and give
every new entry a `note`.

## Limits

It checks geometry, not taste. It can't tell whether a holo looks right, whether
a colour clashes or whether something is ugly; those still need eyes. It sees
what is on the page at load and in the listed states, so a bug that needs a
specific sequence of clicks needs a state for it. Hit testing inside 3D-tilted
card faces doesn't follow what is painted, so covers inside `.tcg` faces are
ignored.
