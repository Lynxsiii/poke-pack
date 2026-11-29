// The in-page half of scripts/layout-check.mjs. Everything here runs inside the
// browser (Playwright page.evaluate), so it must stay plain DOM code with no imports.
//
// layoutProbe({phase}) looks at what is on screen right now and returns issues:
//   covered      text or a control sits under something else that paints over it
//   clipped      text, an image, an icon or a small badge is partly cut off by a box
//   offscreen    content runs past the left or right edge of the screen
//   overflow     the page itself scrolls sideways
//   truncated    text cut with an ellipsis or a line clamp (reported, never fails)
//   broken-image an <img> that failed to load
//   white-edge   a cut-out photo with a leftover white rim
// phase: "top" (scrolled to the top), "mid", "bottom" (scrolled to the end), "both" (a page that doesn't scroll). Fixed
// bars cover scrolled content by design, so a fixed cover only counts at the top
// (a top bar) or at the bottom (a bottom bar), where the content can't be scrolled
// out from under it.
export function layoutProbe(opts = {}) {
  const phase = opts.phase || "top";
  const vw = document.documentElement.clientWidth;
  const vh = window.innerHeight;
  const out = [];
  const csCache = new Map();
  const cs = (el) => {
    let s = csCache.get(el);
    if (!s) csCache.set(el, (s = getComputedStyle(el)));
    return s;
  };
  const NOISY_CLASS = /^(is-|has-)?(active|on|off|hover|open|opened|show|shown|visible|entered|loaded|in|ready|done|selected|current|focus|lit|live|new|seen|now)$/;
  const part = (e) => {
    let s = e.tagName.toLowerCase();
    if (e.id && !/\d{3,}/.test(e.id)) return s + "#" + e.id;
    const cls = [...e.classList].filter((c) => !NOISY_CLASS.test(c) && !/\d{3,}|^[a-z]{1,2}\d|^js-/.test(c)).slice(0, 3);
    if (cls.length) s += "." + cls.join(".");
    return s;
  };
  const sig = (el) => {
    const parts = [];
    let e = el;
    for (let i = 0; i < 4 && e && e !== document.body && e !== document.documentElement; i++, e = e.parentElement) {
      parts.unshift(part(e));
      if (e.id && !/\d{3,}/.test(e.id)) break;
    }
    return parts.join(" > ");
  };
  const label = (el) => {
    const t = (el.getAttribute?.("aria-label") || el.textContent || el.getAttribute?.("alt") || el.getAttribute?.("src") || "").replace(/\s+/g, " ").trim();
    return t.slice(0, 60);
  };
  const box = (r) => ({ x: Math.round(r.left + scrollX), y: Math.round(r.top + scrollY), w: Math.round(r.width), h: Math.round(r.height) });
  const opCache = new Map();
  const effOpacity = (el) => {
    if (!el || el.nodeType !== 1) return 1;
    if (opCache.has(el)) return opCache.get(el);
    const s = cs(el);
    let o = parseFloat(s.opacity);
    if (s.visibility === "hidden" || s.display === "none") o = 0;
    o *= effOpacity(el.parentElement);
    opCache.set(el, o);
    return o;
  };
  const shown = (el) => {
    if (!el || !el.isConnected) return false;
    if (el.closest("[hidden],[inert],[aria-hidden='true'] [aria-hidden='true']")) return false;
    if (el.checkVisibility && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true })) return false;
    return effOpacity(el) > 0.15;
  };
  const alpha = (c) => {
    if (!c || c === "transparent") return 0;
    const m = c.match(/rgba?\(([^)]+)\)/);
    if (!m) return 1;
    const p = m[1].split(/[ ,/]+/).filter(Boolean);
    return p.length > 3 ? parseFloat(p[3]) : 1;
  };
  const isFixedish = (el) => {
    for (let e = el; e && e !== document.documentElement; e = e.parentElement) {
      const p = cs(e).position;
      if (p === "fixed" || p === "sticky") return e;
    }
    return null;
  };
  // Does el itself put pixels at (x, y)? Transparent wrappers and full-tile links don't.
  const paintsAt = (el, x, y) => {
    if (effOpacity(el) < 0.15) return false;
    const s = cs(el);
    if (s.visibility === "hidden") return false;
    const tag = el.tagName.toLowerCase();
    if (["img", "video", "canvas", "picture", "input", "textarea", "select", "iframe"].includes(tag)) return true;
    if (el instanceof SVGElement) return tag !== "svg" && tag !== "g" && tag !== "defs" && tag !== "use" ? true : s.fill !== "none" || tag === "use";
    // Glare, blend and masked layers (a slab's glass shine, a guard ring) are see-through by design.
    if (s.mixBlendMode && s.mixBlendMode !== "normal") return false;
    const mask = s.maskImage || s.webkitMaskImage;
    if (mask && mask !== "none") return false;
    if (alpha(s.backgroundColor) > 0.15) return true;
    if (s.backgroundImage && s.backgroundImage !== "none") {
      if (/url\(/.test(s.backgroundImage)) return true;
      const alphas = [...s.backgroundImage.matchAll(/rgba?\([^)]+\)/g)].map((m) => alpha(m[0]));
      if (!alphas.length || Math.max(...alphas) >= 0.5) return true;
    }
    if (s.backdropFilter && s.backdropFilter !== "none") return true;
    for (const n of el.childNodes) {
      if (n.nodeType !== 3 || !n.data.trim()) continue;
      const r = document.createRange();
      r.selectNodeContents(n);
      for (const q of r.getClientRects()) if (x >= q.left && x <= q.right && y >= q.top && y <= q.bottom) return true;
    }
    return false;
  };
  const related = (a, b) => a === b || a.contains(b) || b.contains(a);
  // Hit testing inside 3D-transformed card faces doesn't follow what is painted
  // (a tilted card "covers" a fixed bar drawn on top of it), so covers there don't count.
  const d3 = new Map();
  const in3d = (el) => {
    if (d3.has(el)) return d3.get(el);
    let v = false;
    for (let e = el, k = 0; e && k < 8 && e !== document.body; e = e.parentElement, k++) {
      const s = cs(e);
      if (s.transformStyle === "preserve-3d" || /matrix3d/.test(s.transform) || e.classList.contains("tcg")) { v = true; break; }
    }
    d3.set(el, v);
    return v;
  };
  const inside = (b, x, y) => x >= b.L && x <= b.R && y >= b.T && y <= b.B;

  // Make every element hit-testable, so a decorative layer with pointer-events: none
  // that paints over text still shows up in elementsFromPoint.
  const force = document.createElement("style");
  force.textContent = "*,*::before,*::after{pointer-events:auto!important}";
  document.head.appendChild(force);

  // A modal or sheet covering most of the screen: only what is inside it counts.
  let root = (opts.scope && document.querySelector(opts.scope)) || document.body;
  if (root === document.body) for (const el of document.elementsFromPoint(vw / 2, vh / 2)) {
    const f = isFixedish(el);
    if (!f || f === el.ownerDocument.body) continue;
    const r = f.getBoundingClientRect();
    if (r.width * r.height > vw * vh * 0.7 && cs(f).position === "fixed") {
      root = f;
      break;
    }
  }

  const coverOf = (target, x, y, ignoreFixed) => {
    if (x < 1 || y < 1 || x > vw - 1 || y > vh - 1) return null;
    const stack = document.elementsFromPoint(x, y);
    const i = stack.indexOf(target);
    // Not in the stack: the point misses the element (a round button's corner).
    if (i <= 0) return null;
    for (let k = 0; k < i; k++) {
      const c = stack[k];
      if (related(c, target)) continue;
      if (!paintsAt(c, x, y)) continue;
      if (in3d(c)) continue;
      // Only where the cover itself can be seen (its own boxes don't clip it away).
      const cb = clipChain(c);
      if (cb.hidden || !inside(cb, x, y)) continue;
      const cf = isFixedish(c);
      const tf = isFixedish(target);
      // A sticky bar whose section has ended slides up under the header on its way out.
      if (cf && tf && cs(tf).position === "sticky" && tf.getBoundingClientRect().top < (parseFloat(cs(tf).top) || 0) - 1) continue;
      if (cf && !tf) {
        if (ignoreFixed) continue;
        const fr = cf.getBoundingClientRect();
        const isTopBar = fr.top <= 1 && fr.bottom < vh * 0.5;
        const isBottomBar = fr.bottom >= vh - 1 && fr.top > vh * 0.5;
        if (!(isTopBar && (phase === "top" || phase === "both")) && !(isBottomBar && (phase === "bottom" || phase === "both"))) continue;
      }
      return c;
    }
    return null;
  };

  // ---------- text: covered, clipped, off screen, truncated ----------
  const clipChain = (el) => {
    // The visible box: every ancestor that clips, then the screen's width. Each side
    // remembers which box set it; a side set by a scrolling box is "scroller" (content
    // past a scroller's edge is reachable by scrolling, so it isn't cut off).
    let L = 0, R = vw, T = -1e9, B = 1e9, culprit = null;
    let sL = false, sR = false, sT = false, sB = false;
    for (let e = el; e && e !== document.body && e !== document.documentElement; e = e.parentElement) {
      const s = cs(e);
      const ox = s.overflowX, oy = s.overflowY;
      const paint = s.contain.indexOf("paint") >= 0;
      const clipX = ox !== "visible" || paint, clipY = oy !== "visible" || paint;
      if (!clipX && !clipY) continue;
      const r = e.getBoundingClientRect();
      const bl = parseFloat(s.borderLeftWidth) || 0, bt = parseFloat(s.borderTopWidth) || 0;
      const scrollsX = (ox === "auto" || ox === "scroll") && e.scrollWidth > e.clientWidth + 1;
      const scrollsY = (oy === "auto" || oy === "scroll") && e.scrollHeight > e.clientHeight + 1;
      if (clipX) {
        const l = r.left + bl, rr = l + e.clientWidth;
        // A scroller that runs to the screen edge (a rail bleeding past the gutter) owns that edge.
        if (l > L) { L = l; sL = scrollsX; culprit = e; } else if (scrollsX && l >= L - 1) sL = true;
        if (rr < R) { R = rr; sR = scrollsX; culprit = e; } else if (scrollsX && rr <= R + 1) sR = true;
      }
      if (clipY) {
        const t = r.top + bt, bb = t + e.clientHeight;
        if (t > T) { T = t; sT = scrollsY; culprit = e; }
        if (bb < B) { B = bb; sB = scrollsY; culprit = e; } else if (scrollsY && bb <= B + 1) sB = true;
      }
    }
    // A visually hidden box (sr-only: 1px with overflow hidden) hides its text on purpose.
    let hidden = culprit && (culprit.clientWidth <= 2 || culprit.clientHeight <= 2);
    if (!hidden) {
      const r = el.getBoundingClientRect();
      hidden = r.width <= 2 || r.height <= 2;
    }
    return { L, R, T, B, sL, sR, sT, sB, culprit, hidden };
  };
  // How much of rect r is cut, ignoring sides a scroller sets.
  const cutBy = (r, ch) => {
    const l = ch.sL ? r.left : Math.max(r.left, ch.L), rr = ch.sR ? r.right : Math.min(r.right, ch.R);
    const t = ch.sT ? r.top : Math.max(r.top, ch.T), b = ch.sB ? r.bottom : Math.min(r.bottom, ch.B);
    const visW = rr - l, visH = b - t;
    return { visW, visH, cutX: r.width - visW, cutY: r.height - visH };
  };

  const textSeen = new Set();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.data.trim().length > 0 ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT),
  });
  const range = document.createRange();
  let n;
  let checked = 0;
  while ((n = walker.nextNode()) && checked < 4000) {
    const el = n.parentElement;
    if (!el || textSeen.has(el)) continue;
    const tag = el.tagName.toLowerCase();
    if (["script", "style", "noscript", "template", "option", "title"].includes(tag)) continue;
    if (el.closest("svg") || !shown(el)) continue;
    range.selectNodeContents(n);
    const rects = [...range.getClientRects()].filter((r) => r.width > 2 && r.height > 2);
    if (!rects.length) continue;
    checked++;
    const inView = rects.filter((r) => r.bottom > 0 && r.top < vh && r.right > 0 && r.left < vw);
    const s = cs(el);
    const chain = clipChain(el);
    if (chain.hidden) continue;
    // Clipped or off screen
    {
      for (const r of rects) {
        const { visW, visH, cutX, cutY } = cutBy(r, chain);
        if (visW <= 0 || visH <= 0) continue; // fully hidden (or scrolled away): on purpose
        if (cutX > 3 || cutY > r.height * 0.3) {
          let trunc = false;
          for (let e = el; e && e !== document.body; e = e.parentElement) {
            const es = cs(e);
            if (es.textOverflow === "ellipsis" || (es.webkitLineClamp && es.webkitLineClamp !== "none")) { trunc = true; break; }
            if (e === chain.culprit) break;
          }
          const off = !chain.culprit || (r.left < 0 && chain.L === 0) || (r.right > vw && chain.R === vw);
          out.push({
            kind: trunc ? "truncated" : off ? "offscreen" : "clipped",
            el: sig(el),
            by: chain.culprit ? sig(chain.culprit) : "screen edge",
            text: n.data.replace(/\s+/g, " ").trim().slice(0, 60),
            box: box(r),
            cut: Math.round(Math.max(cutX, cutY)),
          });
          textSeen.add(el);
          break;
        }
      }
    }
    // Covered
    if (!textSeen.has(el)) {
      for (const r of inView) {
        const y = (r.top + r.bottom) / 2;
        const xs = r.width > 24 ? [r.left + 4, (r.left + r.right) / 2, r.right - 4] : [(r.left + r.right) / 2];
        let hit = null;
        let hits = 0;
        for (const x of xs) {
          if (!inside(chain, x, y)) continue;
          const c = coverOf(el, x, y, false);
          if (c) { hit = hit || c; hits++; }
        }
        if (hit) {
          out.push({ kind: "covered", el: sig(el), by: sig(hit), text: n.data.replace(/\s+/g, " ").trim().slice(0, 60), byText: label(hit), box: box(r), points: `${hits}/${xs.length}` });
          textSeen.add(el);
          break;
        }
      }
    }
  }

  // ---------- controls and small badges: covered, clipped ----------
  const controls = root.querySelectorAll("button,a[href],[role=button],input:not([type=hidden]),select,textarea,summary,img,svg,[class*=dot],[class*=badge],[class*=tag],[class*=pip],[class*=chip]");
  let cc = 0;
  for (const el of controls) {
    if (cc > 2500) break;
    if (el.closest("svg") && el.tagName.toLowerCase() !== "svg") continue;
    if (el.tagName.toLowerCase() === "svg" && el.parentElement?.closest("svg")) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) continue;
    if (!shown(el)) continue;
    cc++;
    const tag = el.tagName.toLowerCase();
    const isControl = /^(button|a|input|select|textarea|summary)$/.test(tag) || el.getAttribute("role") === "button";
    const small = r.width <= 64 && r.height <= 64;
    const isGraphic = tag === "img" || tag === "svg";
    // A badge is a small box that paints (dots, pips, tags); a graphic is an image or icon.
    const s = cs(el);
    const badge = !isControl && !isGraphic && small && (alpha(s.backgroundColor) > 0.15 || s.backgroundImage !== "none" || parseFloat(s.borderTopWidth) > 0);
    if (!isControl && !isGraphic && !badge) continue;
    // Clipped
    const chain = clipChain(el.parentElement || el);
    if (chain.hidden) continue;
    if (badge || (small && tag === "svg") || isControl) {
      const { visW, visH } = cutBy(r, chain);
      if (visW > 0 && visH > 0) {
        const cut = Math.max(r.width - visW, r.height - visH);
        const frac = (visW * visH) / (r.width * r.height);
        if (cut > 2 && frac < 0.97 && frac > 0.03) {
          const off = !chain.culprit || (r.left < 0 && chain.L === 0) || (r.right > vw && chain.R === vw);
          out.push({ kind: off ? "offscreen" : "clipped", el: sig(el), by: chain.culprit ? sig(chain.culprit) : "screen edge", text: label(el), box: box(r), cut: Math.round(cut) });
          continue;
        }
      }
    }
    // Covered: controls and badges only (an image under its own caption is normal)
    if ((isControl || badge) && r.bottom > 0 && r.top < vh) {
      const pts = [[(r.left + r.right) / 2, (r.top + r.bottom) / 2]];
      if (r.width > 16 && r.height > 16) pts.push([r.left + 5, r.top + 5], [r.right - 5, r.top + 5], [r.left + 5, r.bottom - 5], [r.right - 5, r.bottom - 5]);
      let hit = null, hits = 0;
      for (const [x, y] of pts) {
        if (!inside(chain, x, y)) continue;
        const c = coverOf(el, x, y, false);
        if (c && !el.contains(c)) { hit = hit || c; hits++; }
      }
      // The centre covered, or most of the corners: a corner graze is normal styling.
      if (hit && (hits >= Math.ceil(pts.length / 2))) out.push({ kind: "covered", el: sig(el), by: sig(hit), text: label(el), byText: label(hit), box: box(r), points: `${hits}/${pts.length}` });
    }
  }

  // ---------- page-level sideways scroll ----------
  const sw = document.documentElement.scrollWidth;
  if (sw > vw + 1) {
    let worst = null;
    for (const el of document.body.querySelectorAll("*")) {
      const r = el.getBoundingClientRect();
      if (r.right > vw + 1 && r.width > 0 && shown(el)) {
        const ch = clipChain(el.parentElement || el);
        if (ch.culprit) continue;
        if (!worst || !worst.contains(el)) { worst = el; }
        if (worst === el) break;
      }
    }
    out.push({ kind: "overflow", el: worst ? sig(worst) : "html", by: "page", text: `page is ${sw}px wide on a ${vw}px screen`, box: worst ? box(worst.getBoundingClientRect()) : { x: 0, y: 0, w: sw, h: 10 }, cut: sw - vw });
  }

  // ---------- images ----------
  for (const img of root.querySelectorAll("img")) {
    if (!shown(img)) continue;
    const r = img.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    const src = img.currentSrc || img.src || "";
    if (!src || src.startsWith("data:")) continue;
    if (img.complete && img.naturalWidth === 0) {
      out.push({ kind: "broken-image", el: sig(img), by: "", text: src.replace(location.origin, "").slice(0, 120), box: box(r) });
      continue;
    }
    if (!img.complete || !opts.whiteEdges) continue;
    let u;
    try { u = new URL(src); } catch { continue; }
    if (u.origin !== location.origin || !/^\/assets\/(products|packs|sealed|boxes|tins|photos|gear|casino)\//.test(u.pathname)) continue;
    if ((opts.seenSrc || []).includes(u.pathname)) continue;
    try {
      const W = Math.min(256, img.naturalWidth), H = Math.max(1, Math.round((img.naturalHeight * W) / img.naturalWidth));
      const c = document.createElement("canvas");
      c.width = W; c.height = H;
      const g = c.getContext("2d", { willReadFrequently: true });
      g.drawImage(img, 0, 0, W, H);
      const d = g.getImageData(0, 0, W, H).data;
      let clear = 0, total = W * H;
      for (let i = 3; i < d.length; i += 4) if (d[i] < 20) clear++;
      // Walk in from each edge to the first solid pixel: is it near-white?
      let solid = 0, white = 0;
      const at = (x, y) => (y * W + x) * 4;
      const probeLine = (x, y, dx, dy, len) => {
        for (let k = 0; k < len; k++, x += dx, y += dy) {
          const i = at(x, y);
          if (d[i + 3] > 200) { solid++; if (d[i] > 238 && d[i + 1] > 238 && d[i + 2] > 238) white++; return; }
        }
      };
      for (let x = 0; x < W; x += 3) { probeLine(x, 0, 0, 1, H); probeLine(x, H - 1, 0, -1, H); }
      for (let y = 0; y < H; y += 3) { probeLine(0, y, 1, 0, W); probeLine(W - 1, y, -1, 0, W); }
      const cutout = clear / total > 0.03;
      if (solid > 20 && white / solid > (cutout ? 0.35 : 0.6)) {
        out.push({ kind: "white-edge", el: sig(img), by: "", text: u.pathname, box: box(r), cut: Math.round((100 * white) / solid) });
      }
      out.push({ kind: "_seen", text: u.pathname });
    } catch { /* tainted or not decodable */ }
  }

  force.remove();
  return { issues: out, scrollHeight: document.documentElement.scrollHeight, vh, vw, scrollY };
}
