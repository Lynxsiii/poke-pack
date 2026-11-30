/* Sound effects. Every sound is synthesized here with Web Audio (noise, sine, a small FM mallet):
 * no audio files, nothing recorded, nothing from a game. This is the second set (2026-11-28), the one
 * Noah shipped: stereo, a fuller mallet, a darker room, and small random changes in pitch and level
 * so a sound never repeats exactly. The first set is kept in the project files in case it is wanted back.
 *
 *   sfx("revRare")                  play one sound now
 *   sfx("coinToss", { dur: 3.2 })   some sounds stretch to the animation they sit under
 *   sfx("flipWin", { delay: 0.4 })  seconds from now
 *   sfx("revChase", { breath: false })  skip the breath in when "charge" already played under a build-up
 *   sfx("potGrow", { step: 2 })     climbs a note per stake
 *   sfxReel(4400, 30)               the decelerating ticks of a reel that eases out over 4.4s
 *   configureSfx({ mode, vol })     Settings: mode "off" | "hits" | "all", vol "quiet" | "normal" | "loud"
 *
 * Nothing plays before the first tap (browsers forbid it) or while the tab is hidden. Each entry in
 * SOUNDS is [hit, recipe]: hit sounds are the ones "Hits only" keeps. The notes are one D pentatonic
 * scale, so the reveals climb it by rarity and a pack plays as a phrase.
 *
 * Game modules that are loaded with their own ?v= tags call window.ppSfx / window.ppSfxReel, so there
 * is one audio context however the module graph is versioned.
 */
const N = { D2: 73.42, A2: 110, D3: 146.83, A3: 220, B3: 246.94, D4: 293.66, E4: 329.63, Fs4: 369.99, A4: 440, B4: 493.88, D5: 587.33, E5: 659.26, Fs5: 739.99, A5: 880, B5: 987.77, D6: 1174.66, E6: 1318.51, Fs6: 1479.98, A6: 1760, B6: 1975.53, D7: 2349.32, E7: 2637.02, Fs7: 2959.96, A7: 3520 };
const PENTA = [N.D5, N.E5, N.Fs5, N.A5, N.B5, N.D6, N.E6, N.Fs6, N.A6, N.B6, N.D7];
const rnd = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const vary = (x, pct) => x * (1 + rnd(-pct, pct));
const noiseCache = new WeakMap();
const impulseCache = new WeakMap();

function noiseBuf(ctx) {
  let b = noiseCache.get(ctx);
  if (!b) {
    b = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    noiseCache.set(ctx, b);
  }
  return b;
}
/** A small dark room: a few early reflections, then a tail that loses its top as it fades. */
function impulse(ctx) {
  let b = impulseCache.get(ctx);
  if (!b) {
    const sr = ctx.sampleRate, len = Math.floor(sr * 1.9);
    b = ctx.createBuffer(2, len, sr);
    for (let c = 0; c < 2; c++) {
      const d = b.getChannelData(c);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const t = i / sr;
        const k = 0.55 - 0.47 * Math.min(1, t / 1.2); // filter closes over time
        lp += k * ((Math.random() * 2 - 1) - lp);
        d[i] = lp * Math.exp(-6.9 * t / 1.5) * Math.min(1, t / 0.02);
      }
      for (let r = 0; r < 7; r++) {
        const at = Math.floor(sr * (0.006 + Math.random() * 0.055));
        d[at] += (Math.random() > 0.5 ? 1 : -1) * (0.7 - r * 0.07);
      }
    }
    impulseCache.set(ctx, b);
  }
  return b;
}
function bus(ctx, dest, level = 1) {
  const master = ctx.createGain();
  master.gain.value = level;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -9; comp.ratio.value = 8; comp.attack.value = 0.003; comp.release.value = 0.16; comp.knee.value = 6;
  master.connect(comp).connect(dest);
  const dry = ctx.createGain();
  const wet = ctx.createGain();
  const pre = ctx.createDelay(0.1); pre.delayTime.value = 0.014;
  const conv = ctx.createConvolver(); conv.buffer = impulse(ctx);
  const wetOut = ctx.createGain(); wetOut.gain.value = 0.62;
  dry.connect(master);
  wet.connect(pre).connect(conv).connect(wetOut).connect(master);
  return { master, dry, wet };
}

function kit(ctx, out) {
  const nb = noiseBuf(ctx);
  const route = (node, wet = 0, pan = 0, pan1 = null, t = 0, dur = 0) => {
    let tail = node;
    if (pan || pan1 !== null) {
      const p = ctx.createStereoPanner();
      p.pan.setValueAtTime(pan, t);
      if (pan1 !== null) p.pan.linearRampToValueAtTime(pan1, t + dur);
      node.connect(p); tail = p;
    }
    tail.connect(out.dry);
    if (wet > 0) { const w = ctx.createGain(); w.gain.value = wet; tail.connect(w); w.connect(out.wet); }
  };
  const env = (g, t, a, d, peak) => {
    g.gain.value = 0; // silent until its start, or the first sample leaks through at full level
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
  };
  const shaped = (g, t, dur, curve, peak) => {
    const c = new Float32Array(curve.length);
    for (let i = 0; i < c.length; i++) c[i] = curve[i] * peak;
    g.gain.value = 0;
    g.gain.setValueCurveAtTime(c, t, dur);
    g.gain.setValueAtTime(0, t + dur + 0.002);
  };
  const k = {
    N, PENTA, rnd, pick, vary,
    nz(t, { dur = 0.1, type = "bandpass", f0 = 2000, f1 = f0, q = 1, g = 0.2, a = 0.004, wet = 0, curve = null, pan = 0, pan1 = null } = {}) {
      const src = ctx.createBufferSource(); src.buffer = nb; src.loop = true;
      const f = ctx.createBiquadFilter(); f.type = type; f.Q.value = q;
      f.frequency.setValueAtTime(f0, t);
      if (f1 !== f0) f.frequency.exponentialRampToValueAtTime(f1, t + dur);
      const v = ctx.createGain();
      if (curve) shaped(v, t, dur, curve, g); else env(v, t, a, Math.max(0.005, dur - a), g);
      src.connect(f).connect(v); route(v, wet, pan, pan1, t, dur);
      src.start(t, Math.random() * 1.5); src.stop(t + dur + 0.05);
    },
    tone(t, { f = 440, f1 = null, dur = 0.2, type = "sine", g = 0.2, a = 0.004, wet = 0, lp0 = null, lp1 = null, curve = null, pan = 0, swell = false } = {}) {
      const o = ctx.createOscillator(); o.type = type;
      o.frequency.setValueAtTime(f, t);
      if (f1) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
      const v = ctx.createGain();
      if (curve) shaped(v, t, dur, curve, g);
      else if (swell) { v.gain.value = 0; v.gain.setValueAtTime(0.0001, t); v.gain.linearRampToValueAtTime(g, t + dur * 0.4); v.gain.linearRampToValueAtTime(g * 0.7, t + dur * 0.6); v.gain.exponentialRampToValueAtTime(0.0001, t + dur); }
      else env(v, t, a, Math.max(0.005, dur - a), g);
      if (lp0) {
        const l = ctx.createBiquadFilter(); l.type = "lowpass"; l.frequency.setValueAtTime(lp0, t);
        if (lp1) l.frequency.exponentialRampToValueAtTime(lp1, t + dur);
        o.connect(l).connect(v);
      } else o.connect(v);
      route(v, wet, pan);
      o.start(t); o.stop(t + dur + 0.05);
    },
    /** The mallet. Two FM voices a few cents apart, left and right, with a soft strike and a warm octave under high notes. */
    pluck(t, f, { g = 0.14, dur = 0.5, wet = 0, bright = 1, pan = 0 } = {}) {
      f = vary(f, 0.002); g = vary(g, 0.07);
      [[-1, 0.9985], [1, 1.0015]].forEach(([side, det]) => {
        const car = ctx.createOscillator(); car.frequency.value = f * det;
        const mod = ctx.createOscillator(); mod.frequency.value = f * det * 3.01;
        const idx = ctx.createGain();
        idx.gain.setValueAtTime(f * 1.9 * bright, t);
        idx.gain.exponentialRampToValueAtTime(f * 0.02, t + 0.09);
        mod.connect(idx).connect(car.frequency);
        const v = ctx.createGain(); env(v, t, 0.003, dur, g * 0.62);
        car.connect(v); route(v, wet, Math.max(-1, Math.min(1, pan + side * 0.28)));
        car.start(t); mod.start(t); car.stop(t + dur + 0.05); mod.stop(t + dur + 0.05);
      });
      k.nz(t, { dur: 0.014, f0: Math.min(9000, f * 4), q: 1.4, g: g * 0.22 * bright, a: 0.001, pan });
      if (f > 500) k.tone(t, { f: f / 2, dur: dur * 0.7, g: g * 0.16, a: 0.004, wet: wet * 0.5, pan });
    },
    /** Struck coin: paired partials a hair apart, so it rings with a slow beat like real metal. */
    ting(t, f, { g = 0.12, dur = 0.4, wet = 0, pan = 0 } = {}) {
      f = vary(f, 0.004);
      [[1, 1, 1], [1.593, 0.55, 0.8], [2.136, 0.4, 0.55], [2.653, 0.28, 0.4], [3.6, 0.14, 0.25]].forEach(([r, a, d]) => {
        if (f * r > 15000) return;
        k.tone(t, { f: f * r, dur: dur * d, g: g * a * 0.6, a: 0.001, wet, pan });
        k.tone(t, { f: f * r * 1.004, dur: dur * d * 0.9, g: g * a * 0.4, a: 0.001, wet, pan });
      });
      k.nz(t, { dur: 0.008, type: "highpass", f0: 5000, g: g * 0.5, a: 0.001, pan });
    },
    clack(t, { f = 1800, g = 0.2, q = 3, body = 0.5, pan = 0 } = {}) {
      f = vary(f, 0.04);
      k.nz(t, { dur: 0.022, f0: f, q, g, a: 0.001, pan });
      k.nz(t, { dur: 0.012, f0: f * 2.3, q: 2, g: g * 0.35, a: 0.001, pan });
      if (body) k.tone(t, { f: f * 0.16, f1: f * 0.09, dur: 0.04, g: g * body, a: 0.001, pan });
    },
    thump(t, { f = 110, g = 0.35, dur = 0.16, wet = 0 } = {}) {
      k.tone(t, { f: f * 1.9, f1: f * 0.6, dur, g, a: 0.002, wet });
      k.tone(t, { f: f * 3.6, f1: f * 1.4, dur: dur * 0.35, g: g * 0.25, a: 0.001, type: "triangle" });
    },
    /** Foil: dry clicks plus ringing ones, scattered left and right. */
    crinkle(t, dur, n, g) {
      for (let i = 0; i < n; i++) {
        const at = t + rnd(0, dur), pan = rnd(-0.6, 0.6);
        if (i % 3) k.nz(at, { dur: rnd(0.006, 0.02), type: "highpass", f0: rnd(3800, 7500), q: 0.7, g: g * rnd(0.5, 1), a: 0.001, pan });
        else k.nz(at, { dur: rnd(0.02, 0.05), f0: rnd(3200, 9000), q: rnd(9, 20), g: g * rnd(1.2, 2.2), a: 0.001, pan });
      }
    },
    /** Card stock: a low body and a papery top moving together. */
    paper(t, dur, g, { f0 = 900, f1 = 2800, pan = 0, pan1 = null, a = 0.4 } = {}) {
      k.nz(t, { dur, f0, f1, q: 0.7, g, a: dur * a, pan, pan1 });
      k.nz(t, { dur, f0: f0 * 0.45, f1: f1 * 0.4, q: 1.2, g: g * 0.5, a: dur * a, pan, pan1 });
      k.nz(t, { dur: dur * 0.8, type: "highpass", f0: 5200, q: 0.5, g: g * 0.22, a: dur * a, pan, pan1 });
    },
    whoosh(t, dur, f0, f1, g, { pan = -0.5, pan1 = 0.5, q = 0.9, wet = 0 } = {}) {
      k.nz(t, { dur, f0, f1, q, g, a: dur * 0.6, pan, pan1, wet });
    },
    shimmer(t, dur, g, wet = 0.2) {
      [-0.7, 0.7].forEach((pan, s) => {
        const c = [];
        for (let i = 0; i < 128; i++) { const p = i / 127; c.push(Math.sin(Math.PI * p) ** 0.8 * (0.4 + 0.6 * Math.sin(p * dur * 2 * Math.PI * (6 + s * 2.3) + i + s) ** 2)); }
        k.nz(t, { dur, f0: 6200 + s * 900, f1: 10500 - s * 700, q: 2.2, g: g * 0.8, curve: c, wet, pan });
      });
      const n = Math.max(2, Math.round(dur * 8));
      for (let i = 0; i < n; i++) k.tone(t + rnd(0, dur * 0.85), { f: pick([N.D7, N.Fs7, N.A7, N.B6 * 2, N.E7]), dur: rnd(0.08, 0.2), g: g * 0.32, a: 0.003, wet, pan: rnd(-0.8, 0.8) });
    },
    /** A soft held chord under the big moments. */
    pad(t, notes, dur, g, wet = 0.4) {
      notes.forEach((f, i) => {
        const pan = notes.length > 1 ? -0.5 + i / (notes.length - 1) : 0;
        k.tone(t, { f, dur, g, swell: true, wet, pan });
        k.tone(t, { f: f * 1.003, dur, g: g * 0.6, type: "triangle", swell: true, wet, pan: -pan, lp0: 1800 });
      });
    },
    arp(t, notes, gap, o = {}) {
      notes.forEach((f, i) => k.pluck(t + i * gap, f, { ...o, pan: notes.length > 1 ? -0.4 + 0.8 * (i / (notes.length - 1)) : 0 }));
    },
    /** A quick run of tiny high notes: the sparkle on top of a hit. */
    run(t, n, gap, g, wet = 0.3, from = 4) {
      for (let i = 0; i < n; i++) k.tone(t + i * gap, { f: PENTA[Math.min(PENTA.length - 1, from + i)] * 2, dur: 0.16, g, a: 0.002, wet, pan: -0.6 + 1.2 * (i / Math.max(1, n - 1)) });
    },
  };
  return k;
}

const grainy = (n, attack, release) => {
  const c = []; let hold = 1;
  for (let i = 0; i < n; i++) {
    const p = i / (n - 1);
    if (i % 2 === 0) hold = 0.22 + 0.78 * Math.random() ** 1.6;
    c.push(Math.min(1, p / attack) * Math.min(1, (1 - p) / release) * hold);
  }
  return c;
};
const flip = (k, t, g = 1) => {
  k.paper(t, 0.075, 0.085 * g, { f0: 1400, f1: 3600, pan: -0.25, pan1: 0.2 });
  k.clack(t + 0.082, { f: 2200, g: 0.15 * g, body: 0.6 });
  k.nz(t + 0.082, { dur: 0.05, f0: 420, q: 2.5, g: 0.07 * g, a: 0.001 });
};
const slab = (k, t) => {
  k.clack(t, { f: 3100, q: 5, g: 0.2, body: 0.3, pan: -0.2 });
  k.clack(t + 0.048, { f: 2300, q: 5, g: 0.24, body: 0.5, pan: 0.2 });
  k.thump(t + 0.048, { f: 190, g: 0.14, dur: 0.07 });
  k.nz(t + 0.05, { dur: 0.09, f0: 1250, q: 14, g: 0.3, a: 0.001 });
};
const shower = (k, t, n, g) => {
  let at = t, gap = 0.1;
  for (let i = 0; i < n; i++) {
    k.ting(at, k.pick([N.A5, N.B5, N.D6, N.E6, N.Fs6, N.A6]), { g: g * k.rnd(0.6, 1), dur: 0.3, pan: k.rnd(-0.7, 0.7) });
    at += gap * k.rnd(0.8, 1.2); gap = Math.max(0.042, gap * 0.9);
  }
  k.ting(at + 0.04, N.D6, { g: g * 1.3, dur: 0.8, wet: 0.25 });
  return at - t;
};
const drum = (k, t, dur, g) => {
  // a roll that tightens: used while a grade or a result is held back
  let at = t, gap = 0.11;
  while (at < t + dur) { const p = (at - t) / dur; k.thump(at, { f: 120 + 40 * p, g: g * (0.4 + 0.6 * p), dur: 0.06 }); k.nz(at, { dur: 0.03, f0: 1800, q: 1.5, g: g * 0.3 * (0.4 + 0.6 * p), a: 0.001, pan: (Math.random() - 0.5) * 0.5 }); at += gap; gap = Math.max(0.035, gap * 0.9); }
};

const SOUNDS = {
  packHover: [0, (k, t, o) => k.crinkle(t, 0.14, 5, 0.12)],
  packPick: [0, (k, t, o) => {
    k.crinkle(t, 0.2, 10, 0.1); k.thump(t + 0.02, { f: 95, g: 0.12, dur: 0.1 }); k.whoosh(t, 0.16, 500, 1600, 0.05, { pan: -0.3, pan1: 0 });
  }],
  tear: [1, (k, t, o) => {
    k.nz(t, { dur: 0.52, f0: 1400, f1: 5000, q: 0.8, g: 0.4, curve: grainy(220, 0.07, 0.1), pan: -0.6, pan1: 0.6 });
    k.nz(t, { dur: 0.52, type: "highpass", f0: 6000, q: 0.5, g: 0.1, curve: grainy(260, 0.05, 0.1), pan: -0.6, pan1: 0.6 });
    k.nz(t, { dur: 0.5, f0: 480, f1: 900, q: 1, g: 0.2, curve: grainy(120, 0.1, 0.2), pan: -0.4, pan1: 0.4 });
    k.nz(t, { dur: 0.52, f0: 3300, f1: 7200, q: 11, g: 0.5, curve: grainy(90, 0.1, 0.1), pan: -0.6, pan1: 0.6 });
  }],
  tearSnap: [1, (k, t, o) => {
    k.nz(t, { dur: 0.06, type: "highpass", f0: 2600, q: 0.6, g: 0.24, a: 0.001, pan: 0.4 });
    k.thump(t, { f: 115, g: 0.3, dur: 0.14 }); k.crinkle(t + 0.04, 0.26, 9, 0.06);
    k.whoosh(t + 0.02, 0.2, 1200, 400, 0.05, { pan: 0.3, pan1: -0.2 });
  }],
  boxOpen: [1, (k, t, o) => {
    k.nz(t, { dur: 0.16, f0: 600, f1: 1500, q: 1.2, g: 0.3, curve: grainy(40, 0.1, 0.2) });
    k.thump(t + 0.17, { f: 130, g: 0.3, dur: 0.12 }); k.nz(t + 0.17, { dur: 0.12, f0: 320, q: 3, g: 0.3, a: 0.002 });
    k.paper(t + 0.3, 0.3, 0.1, { f0: 500, f1: 1100, pan: -0.3, pan1: 0.3 }); k.thump(t + 0.62, { f: 90, g: 0.2, dur: 0.12 });
  }],
  cardSlide: [0, (k, t, o) => k.paper(t, 0.13, 0.13, { pan: -0.3, pan1: 0.3 })],
  cardFlip: [0, (k, t, o) => flip(k, t)],
  cardFan: [0, (k, t, o) => {
    for (let i = 0; i < 10; i++) { const p = i / 9; k.nz(t + i * 0.042, { dur: 0.03, f0: 1700 + 900 * p, q: 1.6, g: 0.2, a: 0.002, pan: -0.7 + 1.4 * p }); }
    k.paper(t, 0.42, 0.09, { f0: 700, f1: 1500, pan: -0.6, pan1: 0.6, a: 0.2 });
  }],
  packDone: [0, (k, t, o) => {
    [0, 0.07, 0.13].forEach((d, i) => k.clack(t + d, { f: 1500 - i * 90, g: 0.17 - i * 0.04, body: 0.7 }));
  }],
  revCommon: [0, (k, t, o) => {
    flip(k, t); k.pluck(t + 0.085, k.pick([N.D5, N.D5, N.E5]), { g: 0.045, dur: 0.12, bright: 0.5 });
  }],
  revUncommon: [0, (k, t, o) => { flip(k, t); k.pluck(t + 0.085, N.Fs5, { g: 0.1, dur: 0.3 }); }],
  revReverse: [0, (k, t, o) => {
    flip(k, t); k.pluck(t + 0.085, N.A5, { g: 0.1, dur: 0.35, wet: 0.12 }); k.shimmer(t + 0.1, 0.25, 0.025, 0.15);
  }],
  revRare: [1, (k, t, o) => {
    flip(k, t); k.arp(t + 0.085, [N.D5, N.A5], 0.075, { g: 0.13, dur: 0.45, wet: 0.15 }); k.shimmer(t + 0.12, 0.3, 0.03);
  }],
  revDouble: [1, (k, t, o) => {
    flip(k, t, 1.1); k.thump(t + 0.08, { f: 100, g: 0.16, dur: 0.12 });
    k.arp(t + 0.085, [N.D5, N.Fs5, N.A5], 0.062, { g: 0.14, dur: 0.6, wet: 0.2 }); k.shimmer(t + 0.15, 0.45, 0.04); k.run(t + 0.26, 3, 0.04, 0.02);
  }],
  revIllustration: [1, (k, t, o) => {
    flip(k, t, 1.1); k.thump(t + 0.08, { f: 85, g: 0.24, dur: 0.18 });
    k.pluck(t + 0.085, N.D4, { g: 0.1, dur: 1.1, wet: 0.3, bright: 0.6 });
    k.arp(t + 0.085, [N.D5, N.Fs5, N.A5, N.D6], 0.058, { g: 0.14, dur: 0.8, wet: 0.3 });
    k.pad(t + 0.3, [N.D4, N.A4], 1.2, 0.022); k.shimmer(t + 0.2, 0.8, 0.045, 0.3); k.run(t + 0.33, 4, 0.045, 0.022);
  }],
  revChase: [1, (k, t, o) => {
    // The site plays "charge" under its own build-up, so a reveal there skips this breath in.
    const b = o.breath === false ? 0 : 0.36;
    if (b) { k.whoosh(t, 0.36, 300, 6000, 0.14, { pan: -0.7, pan1: 0.7 }); k.tone(t, { f: 110, f1: 220, dur: 0.36, g: 0.06, a: 0.33 }); }
    const h = t + b;
    k.thump(h, { f: 62, g: 0.42, dur: 0.55, wet: 0.2 }); k.clack(h, { f: 2200, g: 0.2 });
    k.arp(h, [N.D5, N.Fs5, N.A5, N.D6, N.Fs6, N.A6], 0.068, { g: 0.15, dur: 0.9, wet: 0.4 });
    [N.D4, N.A4, N.D5, N.Fs5].forEach((f, i) => k.pluck(h + 0.46, f, { g: 0.085, dur: 1.8, wet: 0.4, bright: 0.7, pan: -0.45 + i * 0.3 }));
    k.pad(h + 0.4, [N.D3, N.A3, N.Fs4], 2.2, 0.03); k.shimmer(h + 0.1, 1.7, 0.05, 0.4); k.run(h + 0.42, 6, 0.05, 0.025, 0.4);
    for (let i = 0; i < 7; i++) k.ting(h + 0.6 + k.rnd(0, 1.3), k.pick([N.D6, N.Fs6, N.A6, N.D7]), { g: 0.028, dur: 0.4, wet: 0.4, pan: k.rnd(-0.8, 0.8) });
  }],
  revGold: [1, (k, t, o) => {
    const b = o.breath === false ? 0 : 0.3;
    if (b) k.whoosh(t, 0.3, 400, 7000, 0.12, { pan: 0.7, pan1: -0.7 });
    const h = t + b;
    k.thump(h, { f: 58, g: 0.5, dur: 0.6, wet: 0.2 });
    [N.D5, N.A5, N.D6, N.Fs6, N.A6].forEach((f, i) => { k.ting(h + i * 0.075, f, { g: 0.1, dur: 1.1, wet: 0.4, pan: -0.5 + i * 0.25 }); k.pluck(h + i * 0.075, f, { g: 0.07, dur: 0.6, wet: 0.3 }); });
    k.ting(h + 0.5, N.D4, { g: 0.12, dur: 2.2, wet: 0.5 }); k.pad(h + 0.4, [N.D3, N.A3, N.D4, N.Fs4], 2.2, 0.026);
    k.shimmer(h + 0.1, 1.9, 0.055, 0.45); k.run(h + 0.45, 7, 0.045, 0.024, 0.4, 3);
  }],
  revShiny: [1, (k, t, o) => {
    flip(k, t);
    [0.09, 0.3].forEach((d, n) => { k.run(t + d, 4, 0.028, 0.075, 0.3, 5 + n); k.nz(t + d, { dur: 0.12, type: "highpass", f0: 7000, g: 0.03, a: 0.002, wet: 0.3, pan: n ? 0.5 : -0.5 }); });
    k.shimmer(t + 0.35, 0.6, 0.035, 0.35);
  }],
  newCard: [0, (k, t, o) => {
    k.clack(t, { f: 1300, g: 0.12, body: 0.8 }); k.arp(t + 0.03, [N.B5, N.E6], 0.06, { g: 0.07, dur: 0.25, wet: 0.15 });
  }],
  holoShimmer: [0, (k, t, o) => k.shimmer(t, 0.7, 0.05, 0.15)],
  binderOpen: [0, (k, t, o) => {
    k.whoosh(t, 0.28, 300, 900, 0.09, { pan: -0.5, pan1: 0.3, q: 0.7 }); k.thump(t + 0.3, { f: 85, g: 0.3, dur: 0.14 });
    k.nz(t + 0.3, { dur: 0.1, f0: 380, q: 2, g: 0.2, a: 0.002 }); k.clack(t + 0.34, { f: 3400, q: 6, g: 0.07, body: 0 });
  }],
  pageTurn: [0, (k, t, o) => {
    k.paper(t, 0.24, 0.12, { f0: 700, f1: 2600, pan: 0.5, pan1: -0.5, a: 0.5 }); k.crinkle(t + 0.05, 0.16, 4, 0.03);
    k.clack(t + 0.25, { f: 1100, g: 0.09, body: 0.9, pan: -0.4 });
  }],
  cardPlace: [0, (k, t, o) => {
    k.paper(t, 0.1, 0.1, { f0: 2400, f1: 900, a: 0.2 }); k.clack(t + 0.1, { f: 1250, g: 0.13, body: 0.9 }); k.pluck(t + 0.1, N.A4, { g: 0.04, dur: 0.12, bright: 0.4 });
  }],
  cardLift: [0, (k, t, o) => { k.paper(t, 0.09, 0.08, { f0: 900, f1: 2600, a: 0.6 }); k.tone(t + 0.02, { f: 520, f1: 780, dur: 0.07, g: 0.03 }); }],
  zoomIn: [0, (k, t, o) => { k.whoosh(t, 0.18, 500, 2400, 0.06, { pan: 0, pan1: 0, q: 0.8 }); k.pluck(t + 0.12, N.D5, { g: 0.04, dur: 0.15, bright: 0.5 }); }],
  zoomOut: [0, (k, t, o) => { k.whoosh(t, 0.16, 2400, 500, 0.05, { pan: 0, pan1: 0, q: 0.8 }); k.clack(t + 0.15, { f: 1300, g: 0.07, body: 0.8 }); }],
  wishAdd: [0, (k, t, o) => { k.clack(t, { f: 2600, g: 0.11, q: 5, body: 0.2 }); k.arp(t + 0.02, [N.E6, N.A6], 0.05, { g: 0.06, dur: 0.22, wet: 0.15 }); }],
  sortShuffle: [0, (k, t, o) => {
    for (let i = 0; i < 14; i++) k.nz(t + i * 0.022 + k.rnd(0, 0.006), { dur: 0.016, f0: k.rnd(1500, 2600), q: 2, g: 0.07, a: 0.001, pan: -0.5 + i / 13 });
    k.clack(t + 0.34, { f: 1400, g: 0.11, body: 0.8 });
  }],
  setComplete: [1, (k, t, o) => {
    k.thump(t, { f: 65, g: 0.38, dur: 0.5, wet: 0.2 });
    k.arp(t, [N.D4, N.A4, N.D5, N.Fs5, N.A5, N.D6], 0.085, { g: 0.14, dur: 0.8, wet: 0.35 });
    k.arp(t + 0.62, [N.E5, N.A5, N.B5, N.E6], 0.085, { g: 0.13, dur: 0.8, wet: 0.35 });
    [N.D4, N.A4, N.D5, N.Fs5, N.A5].forEach((f, i) => k.pluck(t + 1.1, f, { g: 0.09, dur: 2.2, wet: 0.45, pan: -0.5 + i * 0.25 }));
    k.pad(t + 0.9, [N.D3, N.A3, N.D4, N.Fs4], 2.5, 0.03); k.shimmer(t + 1.1, 1.8, 0.05, 0.45); k.run(t + 1.12, 7, 0.05, 0.025, 0.4, 3);
  }],
  coinSmall: [0, (k, t, o) => { k.ting(t, N.B5, { g: 0.11, dur: 0.35, pan: -0.2 }); k.ting(t + 0.07, N.E6, { g: 0.13, dur: 0.6, wet: 0.1, pan: 0.2 }); }],
  coinTick: [0, (k, t, o) => k.ting(t, k.pick([N.A6, N.B6, N.D7]), { g: 0.035, dur: 0.07, pan: k.rnd(-0.3, 0.3) })],
  hourlyClaim: [1, (k, t, o) => {
    k.clack(t, { f: 900, g: 0.16, body: 0.9 }); shower(k, t + 0.05, 6, 0.08); k.arp(t + 0.1, [N.D5, N.A5], 0.09, { g: 0.07, dur: 0.4, wet: 0.2 });
  }],
  coinShower: [1, (k, t, o) => { shower(k, t, 14, 0.075); }],
  spend: [0, (k, t, o) => {
    k.clack(t, { f: 950, g: 0.2, body: 0.9 }); k.pluck(t + 0.02, N.A4, { g: 0.09, dur: 0.18 }); k.pluck(t + 0.1, N.D4, { g: 0.1, dur: 0.28, bright: 0.6 });
  }],
  spendBig: [1, (k, t, o) => {
    k.whoosh(t, 0.18, 900, 300, 0.1, { pan: 0.4, pan1: 0, q: 0.8 }); k.thump(t + 0.18, { f: 75, g: 0.3, dur: 0.2 }); k.clack(t + 0.18, { f: 800, g: 0.22, body: 0.9 });
    k.ting(t + 0.2, N.A5, { g: 0.06, dur: 0.5, wet: 0.2 }); k.arp(t + 0.24, [N.A4, N.Fs4, N.D4], 0.07, { g: 0.09, dur: 0.35, bright: 0.6 });
  }],
  cartAdd: [0, (k, t, o) => { k.paper(t, 0.08, 0.07, { f0: 1800, f1: 900, a: 0.3 }); k.clack(t + 0.08, { f: 1000, g: 0.13, body: 0.9 }); k.pluck(t + 0.08, N.D5, { g: 0.05, dur: 0.14 }); }],
  sell: [0, (k, t, o) => {
    k.paper(t, 0.13, 0.12, { pan: 0, pan1: 0.6 }); k.ting(t + 0.12, N.B5, { g: 0.1, dur: 0.3, pan: -0.2 }); k.ting(t + 0.19, N.E6, { g: 0.12, dur: 0.5, wet: 0.1, pan: 0.2 });
  }],
  sellMany: [0, (k, t, o) => {
    for (let i = 0; i < 6; i++) k.paper(t + i * 0.05, 0.07, 0.07, { pan: -0.2, pan1: 0.6 });
    shower(k, t + 0.32, 8, 0.075);
  }],
  stakePlace: [0, (k, t, o) => {
    k.paper(t, 0.07, 0.08, { f0: 2200, f1: 1000, a: 0.3 }); k.clack(t + 0.07, { f: 1150, g: 0.17, body: 1 }); k.ting(t + 0.09, N.A5, { g: 0.03, dur: 0.15 });
  }],
  seatJoin: [0, (k, t, o) => { k.thump(t, { f: 140, g: 0.14, dur: 0.07 }); k.arp(t + 0.02, [N.A4, N.D5], 0.08, { g: 0.08, dur: 0.3, wet: 0.15 }); }],
  coinToss: [1, (k, t, o) => {
    const d = o.dur || 1.15;
    k.clack(t, { f: 3200, g: 0.22, q: 4, body: 0.2 }); k.ting(t, 2350, { g: 0.07, dur: 0.25 });
    const c = [], c2 = []; let ph = 0;
    for (let i = 0; i < 256; i++) { const p = i / 255; ph += (34 - 16 * p) * (d / 256) * 2 * Math.PI; const e = Math.pow(1 - p, 1.3); c.push(e * (0.5 + 0.5 * Math.sin(ph))); c2.push(e * (0.5 - 0.5 * Math.sin(ph))); }
    [[2350, 1], [3744, 0.55], [5020, 0.35], [6235, 0.2]].forEach(([f, a]) => { k.tone(t, { f, dur: d, g: 0.07 * a, curve: c, wet: 0.1, pan: -0.5 }); k.tone(t, { f: f * 1.004, dur: d, g: 0.07 * a, curve: c2, wet: 0.1, pan: 0.5 }); });
    k.nz(t, { dur: d, type: "highpass", f0: 5000, g: 0.02, curve: c });
  }],
  coinLand: [1, (k, t, o) => {
    [0, 0.16, 0.27, 0.34, 0.385, 0.415, 0.436, 0.45].forEach((d, i) => {
      const g = 0.13 * Math.pow(0.72, i);
      k.clack(t + d, { f: 2600, q: 3.5, g, body: 0.4, pan: (i % 2 ? 0.15 : -0.15) }); k.ting(t + d, 1900 + i * 25, { g: g * 0.45, dur: 0.1 });
    });
    k.thump(t, { f: 160, g: 0.16, dur: 0.06 });
  }],
  flipWin: [1, (k, t, o) => {
    k.arp(t, [N.A5, N.D6], 0.09, { g: 0.15, dur: 0.6, wet: 0.2 }); k.ting(t + 0.18, N.D7, { g: 0.05, dur: 0.5, wet: 0.2 }); k.run(t + 0.2, 3, 0.04, 0.018);
  }],
  flipLose: [1, (k, t, o) => {
    k.pluck(t, N.Fs4, { g: 0.12, dur: 0.3, bright: 0.35 }); k.pluck(t + 0.13, N.D4, { g: 0.12, dur: 0.42, bright: 0.3 }); k.thump(t + 0.13, { f: 70, g: 0.1, dur: 0.2 });
  }],
  potGrow: [0, (k, t, o) => {
    const f = PENTA[Math.min(PENTA.length - 1, o.step ?? Math.floor(Math.random() * 5))];
    k.clack(t, { f: 1150, g: 0.14, body: 1 }); k.ting(t + 0.02, f, { g: 0.07, dur: 0.3, wet: 0.15 }); k.pluck(t + 0.02, f / 2, { g: 0.06, dur: 0.25 });
  }],
  countTick: [1, (k, t, o) => { k.clack(t, { f: 1500, g: 0.13, body: 0.6 }); k.pluck(t, N.A4, { g: 0.07, dur: 0.12, bright: 0.5 }); }],
  countGo: [1, (k, t, o) => { k.thump(t, { f: 90, g: 0.3, dur: 0.16 }); k.pluck(t, N.D5, { g: 0.12, dur: 0.4, wet: 0.2 }); k.pluck(t, N.A5, { g: 0.1, dur: 0.4, wet: 0.2 }); k.whoosh(t, 0.25, 600, 3000, 0.06); }],
  tick: [0, (k, t, o) => k.clack(t, { f: 2000, g: 0.14, q: 4, body: 0.5, pan: k.rnd(-0.15, 0.15) })],
  reelStop: [1, (k, t, o) => { k.thump(t, { f: 95, g: 0.32, dur: 0.16 }); k.clack(t, { f: 720, g: 0.22, body: 0.8 }); }],
  jackpotWin: [1, (k, t, o) => {
    k.thump(t, { f: 62, g: 0.4, dur: 0.5, wet: 0.2 });
    k.arp(t, [N.D5, N.A5, N.D6, N.Fs6, N.A6, N.D7], 0.08, { g: 0.14, dur: 0.9, wet: 0.35 });
    [N.D4, N.A4, N.Fs5].forEach((f, i) => k.pluck(t + 0.5, f, { g: 0.09, dur: 1.9, wet: 0.4, bright: 0.7, pan: -0.4 + i * 0.4 }));
    k.pad(t + 0.45, [N.D3, N.A3, N.Fs4], 2.4, 0.03);
    shower(k, t + 0.55, 18, 0.06); k.shimmer(t + 0.2, 1.6, 0.04, 0.4); k.run(t + 0.5, 6, 0.05, 0.022, 0.4);
  }],
  jackpotLose: [1, (k, t, o) => {
    k.whoosh(t, 0.3, 2000, 500, 0.07, { pan: 0, pan1: 0.8 }); for (let i = 0; i < 4; i++) k.ting(t + 0.05 + i * 0.06, N.A5 * Math.pow(0.92, i), { g: 0.04, dur: 0.15, pan: 0.2 + i * 0.2 });
    k.pluck(t + 0.3, N.Fs4, { g: 0.1, dur: 0.3, bright: 0.3 }); k.pluck(t + 0.43, N.D4, { g: 0.11, dur: 0.45, bright: 0.3 });
  }],
  upgCharge: [1, (k, t, o) => {
    const d = o.dur || 1.45;
    const c = []; let ph = 0;
    for (let i = 0; i < 256; i++) { const p = i / 255; ph += (6 + 26 * p * p) * (d / 256) * 2 * Math.PI; c.push(Math.pow(p, 1.4) * (0.6 + 0.4 * Math.sin(ph)) * Math.min(1, (1 - p) / 0.03)); }
    k.tone(t, { f: 110, f1: 330, dur: d, type: "sawtooth", g: 0.07, curve: c, lp0: 400, lp1: 3200, pan: -0.3 });
    k.tone(t, { f: 110.6, f1: 331.5, dur: d, type: "sawtooth", g: 0.07, curve: c, lp0: 400, lp1: 3200, pan: 0.3 });
    k.tone(t, { f: 220, f1: 660, dur: d, g: 0.07, curve: c }); k.tone(t, { f: 55, f1: 110, dur: d, g: 0.09, curve: c });
    k.nz(t, { dur: d, f0: 500, f1: 5000, q: 1.5, g: 0.05, curve: c, pan: -0.6, pan1: 0.6 });
  }],
  upgWin: [1, (k, t, o) => {
    k.nz(t, { dur: 0.08, type: "highpass", f0: 3000, g: 0.18, a: 0.001 }); k.thump(t, { f: 85, g: 0.32, dur: 0.24 });
    [N.D5, N.A5, N.D6].forEach((f, i) => k.pluck(t, f, { g: 0.11, dur: 0.9, wet: 0.3, pan: -0.4 + i * 0.4 }));
    k.ting(t + 0.09, N.D7, { g: 0.05, dur: 0.6, wet: 0.3 }); k.shimmer(t + 0.05, 0.6, 0.035, 0.3); k.run(t + 0.1, 5, 0.04, 0.022, 0.35);
  }],
  upgNear: [1, (k, t, o) => {
    k.pluck(t, N.A5, { g: 0.1, dur: 0.25, wet: 0.15 }); k.pluck(t + 0.1, N.B5, { g: 0.1, dur: 0.3, wet: 0.15 });
    k.tone(t + 0.22, { f: N.B5, f1: N.A4, dur: 0.35, g: 0.06, type: "triangle", lp0: 2400, lp1: 500 }); k.thump(t + 0.55, { f: 65, g: 0.28, dur: 0.22 });
  }],
  upgFail: [1, (k, t, o) => {
    k.tone(t, { f: 330, f1: 55, dur: 0.5, type: "triangle", g: 0.15, lp0: 1400, lp1: 200 }); k.tone(t, { f: 333, f1: 54, dur: 0.5, type: "sawtooth", g: 0.04, lp0: 900, lp1: 150 });
    k.thump(t + 0.42, { f: 60, g: 0.32, dur: 0.22 }); k.nz(t + 0.42, { dur: 0.14, type: "lowpass", f0: 420, g: 0.16, a: 0.002 });
  }],
  tinShake: [0, (k, t, o) => {
    [0, 0.09, 0.2, 0.28].forEach((d, i) => { k.nz(t + d, { dur: 0.05, f0: k.pick([640, 900, 1530]), q: 14, g: 0.9, a: 0.001, pan: i % 2 ? 0.4 : -0.4 }); k.clack(t + d + 0.012, { f: 1700, g: 0.14, body: 0.5, pan: i % 2 ? 0.4 : -0.4 }); });
  }],
  tinOpen: [1, (k, t, o) => {
    k.nz(t, { dur: 0.09, f0: 2600, f1: 1200, q: 1.2, g: 0.09, a: 0.07 });
    const p = t + 0.09;
    k.thump(p, { f: 150, g: 0.22, dur: 0.08 });
    [[640, 18, 0.9, 0.28, -0.3], [1012, 20, 0.5, 0.24, 0.3], [1530, 22, 0.6, 0.2, -0.1], [2310, 24, 0.35, 0.16, 0.2]].forEach(([f, q, g, d, pan]) => k.nz(p, { dur: d, f0: f, q, g, a: 0.001, pan, wet: 0.1 }));
    k.ting(p, 820, { g: 0.06, dur: 0.4, wet: 0.2 });
  }],
  tinHit: [1, (k, t, o) => {
    k.thump(t, { f: 90, g: 0.34, dur: 0.2 }); k.nz(t, { dur: 0.22, f0: 640, q: 18, g: 0.5, a: 0.001 });
    k.arp(t + 0.05, [N.A5, N.D6, N.Fs6], 0.06, { g: 0.13, dur: 0.7, wet: 0.3 }); k.shimmer(t + 0.1, 0.7, 0.04, 0.3); k.run(t + 0.2, 4, 0.045, 0.022);
  }],
  battleStart: [1, (k, t, o) => {
    k.thump(t, { f: 80, g: 0.45, dur: 0.18 }); k.thump(t + 0.16, { f: 80, g: 0.45, dur: 0.18 });
    k.whoosh(t + 0.2, 0.3, 400, 3200, 0.1); [N.D5, N.A5].forEach((f, i) => k.pluck(t + 0.5, f, { g: 0.12, dur: 0.7, wet: 0.25, pan: i ? 0.4 : -0.4 }));
  }],
  battleRound: [0, (k, t, o) => {
    [-0.6, 0.6].forEach((pan, i) => k.paper(t + i * 0.07, 0.1, 0.09, { pan: 0, pan1: pan })); k.clack(t + 0.2, { f: 1400, g: 0.12, body: 0.8 }); k.pluck(t + 0.2, N.A4, { g: 0.07, dur: 0.2 });
  }],
  leadChange: [0, (k, t, o) => { k.whoosh(t, 0.16, 800, 2600, 0.06, { pan: -0.6, pan1: 0.6 }); k.arp(t + 0.1, [N.E5, N.A5], 0.06, { g: 0.08, dur: 0.25, wet: 0.15 }); }],
  battleWin: [1, (k, t, o) => {
    k.thump(t, { f: 70, g: 0.42, dur: 0.4, wet: 0.2 }); k.arp(t, [N.A4, N.D5, N.Fs5, N.A5, N.D6], 0.075, { g: 0.14, dur: 0.7, wet: 0.3 });
    [N.D4, N.A4, N.Fs5, N.D6].forEach((f, i) => k.pluck(t + 0.45, f, { g: 0.09, dur: 1.6, wet: 0.4, pan: -0.45 + i * 0.3 }));
    for (let i = 0; i < 7; i++) k.paper(t + 0.5 + i * 0.07, 0.08, 0.05, { pan: 0.7, pan1: -0.2 });
    k.shimmer(t + 0.45, 1.1, 0.04, 0.35); k.run(t + 0.47, 5, 0.05, 0.022);
  }],
  battleLose: [1, (k, t, o) => {
    for (let i = 0; i < 5; i++) k.paper(t + i * 0.06, 0.08, 0.05, { pan: -0.2, pan1: 0.7 });
    k.arp(t + 0.1, [N.A4, N.Fs4, N.D4], 0.13, { g: 0.11, dur: 0.4, bright: 0.3 }); k.thump(t + 0.36, { f: 65, g: 0.14, dur: 0.25 });
  }],
  gradeSubmit: [0, (k, t, o) => {
    k.paper(t, 0.14, 0.1, { f0: 2200, f1: 900, a: 0.3 }); k.clack(t + 0.15, { f: 2700, q: 5, g: 0.13, body: 0.3 });
    k.whoosh(t + 0.2, 0.25, 700, 2400, 0.07, { pan: 0, pan1: 0.8 });
  }],
  gradeDrum: [1, (k, t, o) => drum(k, t, 1.2, 0.2)],
  slabClose: [1, (k, t, o) => slab(k, t)],
  gradeLow: [0, (k, t, o) => { slab(k, t); k.pluck(t + 0.12, N.D4, { g: 0.09, dur: 0.3, bright: 0.3 }); }],
  gradeMid: [1, (k, t, o) => { slab(k, t); k.arp(t + 0.12, [N.A5, N.D6], 0.07, { g: 0.11, dur: 0.5, wet: 0.2 }); }],
  gradeTen: [1, (k, t, o) => {
    slab(k, t); k.thump(t + 0.12, { f: 85, g: 0.22, dur: 0.2 }); k.arp(t + 0.13, [N.A5, N.D6, N.Fs6, N.A6], 0.055, { g: 0.13, dur: 0.9, wet: 0.35 });
    k.ting(t + 0.36, N.D7, { g: 0.05, dur: 0.7, wet: 0.35 }); k.shimmer(t + 0.2, 0.9, 0.04, 0.35); k.run(t + 0.36, 5, 0.045, 0.022);
  }],
  blackLabel: [1, (k, t, o) => {
    slab(k, t); k.thump(t + 0.1, { f: 48, g: 0.42, dur: 0.9, wet: 0.3 });
    k.tone(t + 0.1, { f: N.D2, dur: 2.6, g: 0.075, swell: true, wet: 0.3 }); k.tone(t + 0.1, { f: N.D2 * 2.005, dur: 2.6, g: 0.06, type: "triangle", swell: true, wet: 0.3, lp0: 600 });
    [N.D4, N.A4, N.D5].forEach((f, i) => k.ting(t + 0.5 + i * 0.32, f, { g: 0.1, dur: 2, wet: 0.55, pan: -0.4 + i * 0.4 }));
    k.pad(t + 0.5, [N.D3, N.A3], 2.4, 0.03, 0.5); k.shimmer(t + 1.2, 1.5, 0.03, 0.5);
  }],
  xpTick: [0, (k, t, o) => k.arp(t, [N.D6, N.E6, N.Fs6], 0.035, { g: 0.04, dur: 0.12 })],
  questStep: [0, (k, t, o) => { k.tone(t, { f: N.A5, f1: N.B5, dur: 0.12, g: 0.04 }); k.clack(t, { f: 1800, g: 0.05, body: 0.3 }); }],
  questDone: [1, (k, t, o) => {
    k.thump(t, { f: 110, g: 0.3, dur: 0.1 }); k.clack(t, { f: 900, g: 0.25, body: 0.6 }); k.nz(t, { dur: 0.08, f0: 300, q: 2, g: 0.15, a: 0.001 });
    k.arp(t + 0.13, [N.Fs5, N.A5], 0.07, { g: 0.11, dur: 0.5, wet: 0.15 });
  }],
  achievement: [1, (k, t, o) => {
    k.ting(t, N.D5, { g: 0.13, dur: 1.0, wet: 0.3 }); k.thump(t, { f: 120, g: 0.2, dur: 0.1 });
    k.arp(t + 0.1, [N.A5, N.D6, N.A6], 0.07, { g: 0.11, dur: 0.6, wet: 0.3 }); k.shimmer(t + 0.2, 0.5, 0.03, 0.3);
  }],
  levelUp: [1, (k, t, o) => {
    k.thump(t, { f: 80, g: 0.3, dur: 0.25 }); k.whoosh(t, 0.4, 300, 2600, 0.05);
    k.arp(t, [N.D4, N.A4, N.D5, N.Fs5, N.A5], 0.075, { g: 0.14, dur: 0.6, wet: 0.25 });
    [N.D5, N.Fs5, N.A5, N.D6].forEach((f, i) => k.pluck(t + 0.42, f, { g: 0.085, dur: 1.5, wet: 0.35, pan: -0.45 + i * 0.3 }));
    k.pad(t + 0.4, [N.D4, N.A4], 1.6, 0.025); k.shimmer(t + 0.42, 0.8, 0.035, 0.3); k.run(t + 0.44, 5, 0.045, 0.022);
  }],
  rewardClaim: [1, (k, t, o) => {
    k.clack(t, { f: 1200, g: 0.14, body: 0.9 }); k.arp(t + 0.03, [N.D5, N.Fs5, N.B5], 0.06, { g: 0.1, dur: 0.45, wet: 0.2 }); k.ting(t + 0.2, N.Fs6, { g: 0.04, dur: 0.4, wet: 0.2 });
  }],
  rankUp: [1, (k, t, o) => {
    k.thump(t, { f: 75, g: 0.3, dur: 0.3 }); [N.A4, N.D5, N.A5].forEach((f, i) => k.ting(t + i * 0.11, f, { g: 0.09, dur: 1.0, wet: 0.35, pan: -0.4 + i * 0.4 }));
    k.arp(t + 0.36, [N.D6, N.Fs6], 0.07, { g: 0.1, dur: 0.7, wet: 0.3 }); k.shimmer(t + 0.36, 0.7, 0.035, 0.3);
  }],
  streak: [0, (k, t, o) => { k.whoosh(t, 0.2, 500, 3500, 0.06, { pan: 0, pan1: 0 }); k.arp(t + 0.14, [N.A5, N.B5, N.D6], 0.045, { g: 0.08, dur: 0.3, wet: 0.15 }); }],
  uiTap: [0, (k, t, o) => {
    k.nz(t, { dur: 0.018, f0: k.vary(2400, 0.06), q: 2, g: 0.1, a: 0.001 }); k.tone(t, { f: 520, f1: 380, dur: 0.03, g: 0.06, a: 0.001 });
  }],
  uiMain: [0, (k, t, o) => {
    k.clack(t, { f: 1500, g: 0.14, body: 0.9 }); k.thump(t, { f: 130, g: 0.14, dur: 0.06 }); k.pluck(t + 0.01, N.D5, { g: 0.05, dur: 0.12 });
  }],
  uiPage: [0, (k, t, o) => {
    k.whoosh(t, 0.08, 1200, 2800, 0.05, { pan: -0.4, pan1: 0.4 }); k.tone(t + 0.03, { f: 660, dur: 0.05, g: 0.035 });
  }],
  menuOpen: [0, (k, t, o) => { k.whoosh(t, 0.14, 500, 1800, 0.06, { pan: 0, pan1: 0 }); k.tone(t + 0.08, { f: N.A4, f1: N.D5, dur: 0.08, g: 0.035 }); }],
  menuClose: [0, (k, t, o) => { k.whoosh(t, 0.12, 1800, 500, 0.05, { pan: 0, pan1: 0 }); k.clack(t + 0.11, { f: 900, g: 0.06, body: 0.9 }); }],
  toggleOn: [0, (k, t, o) => { k.clack(t, { f: 2000, g: 0.06, body: 0.4 }); k.pluck(t, N.A5, { g: 0.07, dur: 0.1 }); k.pluck(t + 0.055, N.D6, { g: 0.08, dur: 0.16 }); }],
  toggleOff: [0, (k, t, o) => { k.clack(t, { f: 1700, g: 0.06, body: 0.4 }); k.pluck(t, N.D6, { g: 0.07, dur: 0.1 }); k.pluck(t + 0.055, N.A5, { g: 0.08, dur: 0.16 }); }],
  typeKey: [0, (k, t, o) => k.nz(t, { dur: 0.012, f0: k.pick([2900, 3300, 3700]), q: 3, g: 0.16, a: 0.001, pan: k.rnd(-0.3, 0.3) })],
  copyDone: [0, (k, t, o) => { k.clack(t, { f: 2400, g: 0.07, body: 0.3 }); k.arp(t + 0.02, [N.D6, N.D6], 0.07, { g: 0.05, dur: 0.1 }); }],
  uiError: [0, (k, t, o) => {
    [0, 0.11].forEach((d) => { k.thump(t + d, { f: 150, g: 0.24, dur: 0.08 }); k.nz(t + d, { dur: 0.03, type: "lowpass", f0: 600, g: 0.12, a: 0.001 }); });
  }],
  removeItem: [0, (k, t, o) => { k.paper(t, 0.12, 0.08, { f0: 2400, f1: 600, a: 0.2, pan: 0, pan1: 0.5 }); k.thump(t + 0.14, { f: 110, g: 0.12, dur: 0.08 }); }],
  welcome: [1, (k, t, o) => {
    k.crinkle(t, 0.15, 5, 0.04); k.arp(t + 0.05, [N.D5, N.A5, N.Fs5, N.D6], 0.1, { g: 0.09, dur: 0.8, wet: 0.35 }); k.shimmer(t + 0.35, 0.6, 0.02, 0.35);
  }],
  notify: [0, (k, t, o) => { k.pluck(t, N.A5, { g: 0.09, dur: 0.25, wet: 0.15 }); k.pluck(t + 0.085, N.E6, { g: 0.1, dur: 0.5, wet: 0.2 }); }],
  chatPop: [0, (k, t, o) => { k.tone(t, { f: 700, f1: 1100, dur: 0.05, g: 0.06, a: 0.002 }); k.pluck(t + 0.03, N.B5, { g: 0.04, dur: 0.1 }); }],
  tradeSend: [0, (k, t, o) => { k.paper(t, 0.22, 0.11, { pan: -0.6, pan1: 0.7, f0: 800, f1: 2200 }); k.pluck(t + 0.2, N.A5, { g: 0.05, dur: 0.2, pan: 0.5 }); }],
  tradeIn: [1, (k, t, o) => { k.paper(t, 0.22, 0.11, { pan: 0.7, pan1: -0.2, f0: 800, f1: 2200 }); k.arp(t + 0.2, [N.E5, N.A5, N.E6], 0.06, { g: 0.08, dur: 0.3, wet: 0.15 }); }],
  tradeDone: [1, (k, t, o) => {
    k.paper(t, 0.2, 0.09, { pan: -0.7, pan1: 0.7 }); k.paper(t + 0.03, 0.2, 0.09, { pan: 0.7, pan1: -0.7 });
    k.clack(t + 0.24, { f: 1300, g: 0.13, body: 0.9, pan: -0.5 }); k.clack(t + 0.27, { f: 1450, g: 0.13, body: 0.9, pan: 0.5 });
    k.arp(t + 0.3, [N.D5, N.A5, N.D6], 0.07, { g: 0.11, dur: 0.6, wet: 0.25 });
  }],
  tradeNo: [0, (k, t, o) => { k.paper(t, 0.2, 0.09, { pan: 0.6, pan1: -0.4, f0: 2000, f1: 800 }); k.arp(t + 0.18, [N.A4, N.Fs4], 0.1, { g: 0.08, dur: 0.3, bright: 0.3 }); }],
  /* ---- The card game (/play, js/tcg-page.js) ----------------------------------------------------------
   * Cards on a table: paper, a soft knock on the mat, and the mallet for the moments that count. A match
   * plays dozens of these, so they are short and quiet. "Hits only" keeps a heavy or Weakness hit, a Knock
   * Out, a prize card, and the result. Coin flips use coinToss and coinLand. */
  tgDraw: [0, (k, t, o) => {
    // o.n cards, 0.11s apart like their flights; o.foe is the other side of the table (further, darker)
    const n = Math.min(4, o.n || 1), far = o.foe ? 0.6 : 1;
    for (let i = 0; i < n; i++) {
      k.paper(t + i * 0.11, 0.1, 0.12 * far, { f0: o.foe ? 800 : 1100, f1: o.foe ? 2000 : 3000, pan: 0.5, pan1: o.foe ? 0.3 : 0, a: 0.5 });
      if (!o.foe) k.clack(t + i * 0.11 + 0.1, { f: 2100, g: 0.07, body: 0.4, pan: 0.05 });
    }
  }],
  tgSlide: [0, (k, t, o) => k.paper(t, 0.16, 0.1, { f0: 1000, f1: 2300, pan: o.foe ? 0.2 : -0.2, pan1: 0, a: 0.5 })],
  tgPlace: [0, (k, t, o) => {
    k.clack(t, { f: 1150, g: o.foe ? 0.09 : 0.13, body: 1 }); k.thump(t, { f: 105, g: o.foe ? 0.07 : 0.11, dur: 0.07 });
    k.nz(t, { dur: 0.06, type: "lowpass", f0: 700, g: 0.05, a: 0.001 });
  }],
  tgEnergy: [0, (k, t, o) => {
    // climbs a note for each Energy attached in a turn
    const f = PENTA[Math.min(PENTA.length - 5, o.step || 0)];
    k.paper(t, 0.07, 0.05, { f0: 1600, f1: 3200 });
    k.pluck(t + 0.06, f, { g: o.foe ? 0.06 : 0.09, dur: 0.3, wet: 0.2 }); k.tone(t + 0.06, { f: f * 2, dur: 0.22, g: 0.018, a: 0.002, wet: 0.3 });
  }],
  tgTool: [0, (k, t, o) => { k.paper(t, 0.07, 0.05, { f0: 1600, f1: 3200 }); k.clack(t + 0.06, { f: 2600, q: 5, g: 0.1, body: 0.3 }); k.pluck(t + 0.07, N.E5, { g: 0.05, dur: 0.16, bright: 0.6 }); }],
  tgEvolve: [0, (k, t, o) => {
    k.whoosh(t, 0.26, 500, 4200, 0.07, { pan: -0.4, pan1: 0.4, wet: 0.1 });
    k.arp(t + 0.2, [N.D5, N.A5, N.D6], 0.07, { g: 0.1, dur: 0.5, wet: 0.3 }); k.run(t + 0.36, 4, 0.045, 0.016);
    k.thump(t + 0.2, { f: 100, g: 0.12, dur: 0.12 });
  }],
  tgTrainer: [0, (k, t, o) => {
    k.paper(t, 0.14, 0.08, { f0: 900, f1: 2600, pan: -0.3, pan1: 0 }); k.clack(t + 0.14, { f: 1500, g: 0.08, body: 0.7 });
    k.arp(t + 0.15, [N.A5, N.E6], 0.07, { g: o.foe ? 0.05 : 0.07, dur: 0.3, wet: 0.2 });
  }],
  tgStadium: [0, (k, t, o) => {
    k.paper(t, 0.16, 0.08, { f0: 800, f1: 2200 }); k.thump(t + 0.16, { f: 80, g: 0.2, dur: 0.22, wet: 0.2 });
    k.pad(t + 0.16, [N.D4, N.A4, N.Fs5], 0.9, 0.022, 0.5);
  }],
  tgAbility: [0, (k, t, o) => { k.arp(t, [N.Fs5, N.B5], 0.08, { g: 0.08, dur: 0.4, wet: 0.3 }); k.shimmer(t + 0.06, 0.3, 0.018, 0.3); }],
  tgWindUp: [0, (k, t, o) => {
    k.whoosh(t, 0.4, 260, 1700, 0.06, { pan: 0, pan1: 0, q: 1.4 }); k.tone(t, { f: 82, f1: 150, dur: 0.4, g: 0.05, a: 0.34 });
  }],
  tgHit: [0, (k, t, o) => {
    k.thump(t, { f: 130, g: 0.26, dur: 0.1 }); k.clack(t, { f: 1700, g: 0.18, body: 0.6 });
    k.nz(t, { dur: 0.07, f0: 900, f1: 400, q: 0.9, g: 0.1, a: 0.001 });
  }],
  tgHitHeavy: [1, (k, t, o) => {
    k.thump(t, { f: 85, g: 0.36, dur: 0.2, wet: 0.15 }); k.clack(t, { f: 1400, g: 0.2, body: 0.8 });
    k.nz(t, { dur: 0.14, f0: 1100, f1: 300, q: 0.8, g: 0.16, a: 0.001, wet: 0.1 }); k.pluck(t, N.D4, { g: 0.07, dur: 0.25, bright: 0.5 });
  }],
  tgHitWeak: [1, (k, t, o) => {
    k.thump(t, { f: 85, g: 0.36, dur: 0.2, wet: 0.15 }); k.clack(t, { f: 2900, q: 5, g: 0.22, body: 0.5 });
    k.nz(t, { dur: 0.12, f0: 3200, f1: 700, q: 1.2, g: 0.16, a: 0.001, wet: 0.1 });
    k.arp(t + 0.01, [N.D6, N.A5], 0.06, { g: 0.1, dur: 0.3, wet: 0.2 });
  }],
  tgHitBench: [0, (k, t, o) => { k.thump(t, { f: 150, g: 0.12, dur: 0.07 }); k.clack(t, { f: 2000, g: 0.08, body: 0.4 }); }],
  tgMiss: [0, (k, t, o) => {
    k.whoosh(t, 0.2, 2600, 700, 0.09, { pan: -0.5, pan1: 0.6, q: 1.6 }); k.pluck(t + 0.16, N.Fs4, { g: 0.07, dur: 0.2, bright: 0.25 });
  }],
  tgKo: [1, (k, t, o) => {
    k.thump(t, { f: 65, g: 0.4, dur: 0.32, wet: 0.2 }); k.clack(t, { f: 1200, g: 0.2, body: 0.9 });
    k.nz(t + 0.02, { dur: 0.34, f0: 2400, f1: 500, q: 0.8, g: 0.14, curve: grainy(60, 0.05, 0.7), pan: -0.3, pan1: 0.3 });
    k.pluck(t + 0.05, N.A4, { g: 0.1, dur: 0.3, bright: 0.4, wet: 0.2 }); k.pluck(t + 0.2, N.D4, { g: 0.11, dur: 0.5, bright: 0.35, wet: 0.25 });
  }],
  tgPrize: [1, (k, t, o) => {
    if (o.foe) { k.paper(t, 0.14, 0.07, { f0: 2200, f1: 900, pan: -0.4, pan1: 0 }); k.pluck(t + 0.12, N.E4, { g: 0.07, dur: 0.3, bright: 0.3 }); return; }
    flip(k, t, 0.9);
    k.arp(t + 0.42, [N.A5, N.D6, N.Fs6], 0.07, { g: 0.11, dur: 0.6, wet: 0.3 }); k.run(t + 0.58, 3, 0.045, 0.016);
  }],
  tgHeal: [0, (k, t, o) => {
    k.tone(t, { f: N.A5, f1: N.D6, dur: 0.22, g: 0.05, a: 0.03, wet: 0.35 }); k.pluck(t + 0.16, N.Fs6, { g: 0.05, dur: 0.35, wet: 0.35 });
    k.shimmer(t + 0.05, 0.3, 0.014, 0.3);
  }],
  tgCondition: [0, (k, t, o) => {
    // a sour wobble: two low notes a whisker apart, and a hiss
    k.tone(t, { f: N.B3, f1: N.A3, dur: 0.36, g: 0.07, type: "triangle", a: 0.02, wet: 0.2, pan: -0.2 });
    k.tone(t, { f: N.B3 * 1.03, f1: N.A3 * 1.035, dur: 0.36, g: 0.06, type: "triangle", a: 0.02, wet: 0.2, pan: 0.2 });
    k.nz(t, { dur: 0.3, type: "highpass", f0: 4200, q: 0.6, g: 0.035, a: 0.1 });
  }],
  tgShuffle: [0, (k, t, o) => {
    k.nz(t, { dur: 0.34, f0: 1500, f1: 3000, q: 0.8, g: 0.12, curve: grainy(46, 0.1, 0.15), pan: 0.5, pan1: 0.2 });
    k.nz(t + 0.2, { dur: 0.3, f0: 1700, f1: 3400, q: 0.8, g: 0.11, curve: grainy(46, 0.1, 0.15), pan: 0.2, pan1: 0.5 });
    k.clack(t + 0.54, { f: 1250, g: 0.11, body: 1, pan: 0.35 });
  }],
  tgDiscard: [0, (k, t, o) => { k.paper(t, 0.12, 0.1, { f0: 2400, f1: 900, pan: 0.2, pan1: 0.6, a: 0.3 }); k.clack(t + 0.3, { f: 1000, g: 0.08, body: 0.8, pan: 0.5 }); }],
  tgTurnMe: [0, (k, t, o) => {
    k.whoosh(t, 0.22, 600, 2400, 0.045, { pan: -0.6, pan1: 0.6 }); k.arp(t + 0.12, [N.A5, N.D6], 0.09, { g: 0.1, dur: 0.5, wet: 0.25 });
  }],
  tgTurnFoe: [0, (k, t, o) => {
    k.whoosh(t, 0.22, 2000, 500, 0.04, { pan: 0.6, pan1: -0.6 }); k.arp(t + 0.12, [N.E5, N.B4], 0.1, { g: 0.07, dur: 0.4, bright: 0.45, wet: 0.2 });
  }],
  tgPick: [0, (k, t, o) => k.paper(t, 0.08, 0.09, { f0: 1000, f1: 2800, a: 0.6 })],
  tgNo: [0, (k, t, o) => {
    [0, 0.09].forEach((d) => { k.thump(t + d, { f: 160, g: 0.13, dur: 0.06 }); k.nz(t + d, { dur: 0.025, type: "lowpass", f0: 650, g: 0.07, a: 0.001 }); });
  }],
  tgSheet: [0, (k, t, o) => { k.whoosh(t, 0.12, 500, 1700, 0.07, { pan: 0, pan1: 0 }); k.paper(t + 0.03, 0.08, 0.06); }],
  tgEndTurn: [0, (k, t, o) => { k.clack(t, { f: 1350, g: 0.14, body: 0.9 }); k.pluck(t + 0.01, N.D5, { g: 0.09, dur: 0.2, bright: 0.6 }); }],
  tgDeal: [0, (k, t, o) => {
    // seven cards each, dealt across the table, then the decks squared up
    for (let i = 0; i < 7; i++) {
      k.paper(t + i * 0.085, 0.08, 0.07, { f0: 1200, f1: 2800, pan: 0.5, pan1: i % 2 ? -0.5 : 0.1 });
      k.clack(t + i * 0.085 + 0.08, { f: i % 2 ? 1900 : 1500, g: 0.045, body: 0.5, pan: i % 2 ? -0.4 : 0.1 });
    }
    k.clack(t + 0.72, { f: 1200, g: 0.13, body: 1 }); k.pluck(t + 0.73, N.D5, { g: 0.07, dur: 0.4, wet: 0.2 });
  }],
  tgWin: [1, (k, t, o) => {
    k.thump(t, { f: 75, g: 0.3, dur: 0.3, wet: 0.2 }); k.arp(t, [N.D5, N.Fs5, N.A5, N.D6], 0.085, { g: 0.13, dur: 0.7, wet: 0.3 });
    [N.D4, N.A4, N.Fs5, N.A5].forEach((f, i) => k.pluck(t + 0.42, f, { g: 0.08, dur: 1.4, wet: 0.4, pan: -0.45 + i * 0.3 }));
    k.shimmer(t + 0.42, 0.9, 0.03, 0.35); k.run(t + 0.44, 5, 0.05, 0.02);
  }],
  tgLose: [1, (k, t, o) => {
    k.arp(t, [N.A4, N.Fs4, N.D4], 0.14, { g: 0.11, dur: 0.45, bright: 0.3, wet: 0.2 }); k.thump(t + 0.3, { f: 62, g: 0.15, dur: 0.3, wet: 0.2 });
    k.paper(t + 0.34, 0.22, 0.05, { f0: 2200, f1: 700, pan: -0.2, pan1: 0.5 });
  }],
  tgClock: [0, (k, t, o) => { k.clack(t, { f: 1500, g: 0.14, body: 0.6 }); k.pluck(t, o.last ? N.D5 : N.A4, { g: 0.1, dur: 0.14, bright: 0.5 }); }],
  /* Driven by the site rather than played whole */
  tearGrain: [1, (k, t, o) => {
    const p = Math.min(1, Math.max(0, o.at || 0));
    const pan = -0.6 + 1.2 * p;
    k.nz(t, { dur: 0.075, f0: 1400 + 3200 * p, f1: 1800 + 3400 * p, q: 0.8, g: 0.32, curve: grainy(28, 0.15, 0.3), pan });
    k.nz(t, { dur: 0.06, type: "highpass", f0: 6000, q: 0.5, g: 0.08, curve: grainy(24, 0.15, 0.3), pan });
    k.nz(t, { dur: 0.07, f0: 3300 + 3900 * p, q: 11, g: 0.4, curve: grainy(16, 0.15, 0.3), pan });
  }],
  charge: [1, (k, t, o) => {
    const d = o.dur || 0.5;
    k.whoosh(t, d, 300, 6000, 0.13, { pan: -0.7, pan1: 0.7 });
    k.tone(t, { f: 110, f1: 220, dur: d, g: 0.06, a: d * 0.9 });
  }],
};

const VOL = { quiet: 0.22, normal: 0.4, loud: 0.7 };
let ctx = null;
let live = null;
let mode = "all";
let level = VOL.normal;

function context() {
  if (ctx) return ctx;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  try {
    ctx = new AC();
    live = bus(ctx, ctx.destination, level);
  } catch {
    ctx = null;
  }
  return ctx;
}

export function configureSfx(next = {}) {
  if (next.mode) mode = next.mode;
  if (next.vol) level = VOL[next.vol] ?? VOL.normal;
  if (live) live.master.gain.setTargetAtTime(level, ctx.currentTime, 0.015);
}

function allowed(id) {
  const s = SOUNDS[id];
  if (!s || mode === "off" || document.hidden) return false;
  return mode === "all" || Boolean(s[0]);
}

const lastAt = {};

export function sfx(id, o = {}) {
  if (!allowed(id)) return;
  // The same sound twice inside a blink is one sound, louder: a fast loop (bulk regrading) would stack them.
  if (!o.delay) {
    const now = performance.now();
    if (now - (lastAt[id] || 0) < 45) return;
    lastAt[id] = now;
  }
  const c = context();
  // A context that is not running yet would hold everything and play it in one burst later.
  if (!c || c.state !== "running") return;
  try {
    SOUNDS[id][1](kit(c, live), c.currentTime + 0.02 + (o.delay || 0), o);
  } catch {
    /* a sound is never worth breaking the page for */
  }
}

/** Ticks for a reel that eases out over `ms`, passing `n` items. */
export function sfxReel(ms, n = 26, delay = 0) {
  const d = ms / 1000;
  for (let i = 1; i < n; i++) sfx("tick", { delay: delay + d * (1 - Math.cbrt(1 - i / n)) * 0.92 });
}

// The first touch or key wakes the audio context; iOS and Chrome both need a gesture.
function wake() {
  if (mode === "off") return;
  const c = context();
  if (c && c.state === "suspended") c.resume().catch(() => {});
}
if (typeof window !== "undefined") {
  window.addEventListener("pointerdown", wake, { capture: true, passive: true });
  window.addEventListener("keydown", wake, { capture: true, passive: true });
  window.ppSfx = sfx;
  window.ppSfxReel = sfxReel;
}
