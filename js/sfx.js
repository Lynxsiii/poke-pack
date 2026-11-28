/* Sound effects. Every sound is synthesized here with Web Audio (noise, sine, a small FM mallet):
 * no audio files, nothing recorded, nothing from a game. The set and its listening page were drafted
 * 2026-11-28; Noah picked the Mallet tone.
 *
 *   sfx("revRare")                 play one sound now
 *   sfx("coinToss", { dur: 3.2 })  some sounds stretch to the animation they sit under
 *   sfx("flipWin", { delay: 0.4 }) seconds from now
 *   sfxReel(4400, 30)              the decelerating ticks of a reel that eases out over 4.4s
 *   configureSfx({ mode, vol })    Settings: mode "off" | "hits" | "all", vol "quiet" | "normal" | "loud"
 *
 * Nothing plays before the first tap (browsers forbid it) or while the tab is hidden. Each entry in
 * SOUNDS is [hit, recipe]: hit sounds are the ones "Hits only" keeps. The notes are one D pentatonic
 * scale, so the reveals climb it by rarity and a pack plays as a phrase.
 *
 * Game modules that are loaded with their own ?v= tags call window.ppSfx / window.ppSfxReel, so there
 * is one audio context however the module graph is versioned.
 */
const N = { D3: 146.83, A3: 220, D4: 293.66, Fs4: 369.99, A4: 440, B4: 493.88, D5: 587.33, E5: 659.26, Fs5: 739.99, A5: 880, B5: 987.77, D6: 1174.66, E6: 1318.51, Fs6: 1479.98, A6: 1760, B6: 1975.53, D7: 2349.32, Fs7: 2959.96, A7: 3520 };
const rnd = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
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
function impulse(ctx) {
  let b = impulseCache.get(ctx);
  if (!b) {
    const len = Math.floor(ctx.sampleRate * 1.5);
    b = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = b.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2);
    }
    impulseCache.set(ctx, b);
  }
  return b;
}
/** dry + reverb send into one master gain. */
function bus(ctx, dest, level = 1) {
  const master = ctx.createGain();
  master.gain.value = level;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -9; comp.ratio.value = 8; comp.attack.value = 0.003; comp.release.value = 0.16; comp.knee.value = 6;
  master.connect(comp).connect(dest);
  const dry = ctx.createGain();
  const wet = ctx.createGain();
  const conv = ctx.createConvolver();
  conv.buffer = impulse(ctx);
  const wetOut = ctx.createGain();
  wetOut.gain.value = 0.5;
  dry.connect(master);
  wet.connect(conv).connect(wetOut).connect(master);
  return { master, dry, wet };
}

function kit(ctx, out) {
  const nb = noiseBuf(ctx);
  const route = (node, wet) => {
    node.connect(out.dry);
    if (wet > 0) { const w = ctx.createGain(); w.gain.value = wet; node.connect(w); w.connect(out.wet); }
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
    N, rnd, pick,
    nz(t, { dur = 0.1, type = "bandpass", f0 = 2000, f1 = f0, q = 1, g = 0.2, a = 0.004, wet = 0, curve = null } = {}) {
      const src = ctx.createBufferSource(); src.buffer = nb; src.loop = true;
      const f = ctx.createBiquadFilter(); f.type = type; f.Q.value = q;
      f.frequency.setValueAtTime(f0, t);
      if (f1 !== f0) f.frequency.exponentialRampToValueAtTime(f1, t + dur);
      const v = ctx.createGain();
      if (curve) shaped(v, t, dur, curve, g); else env(v, t, a, Math.max(0.005, dur - a), g);
      src.connect(f).connect(v); route(v, wet);
      src.start(t, Math.random() * 1.5); src.stop(t + dur + 0.05);
    },
    tone(t, { f = 440, f1 = null, dur = 0.2, type = "sine", g = 0.2, a = 0.004, wet = 0, lp0 = null, lp1 = null, curve = null } = {}) {
      const o = ctx.createOscillator(); o.type = type;
      o.frequency.setValueAtTime(f, t);
      if (f1) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
      const v = ctx.createGain();
      if (curve) shaped(v, t, dur, curve, g); else env(v, t, a, Math.max(0.005, dur - a), g);
      if (lp0) {
        const l = ctx.createBiquadFilter(); l.type = "lowpass"; l.frequency.setValueAtTime(lp0, t);
        if (lp1) l.frequency.exponentialRampToValueAtTime(lp1, t + dur);
        o.connect(l).connect(v);
      } else o.connect(v);
      route(v, wet);
      o.start(t); o.stop(t + dur + 0.05);
    },
    /** The tuned note: a soft FM mallet bar (Noah's pick, 2026-11-28). */
    pluck(t, f, { g = 0.14, dur = 0.5, wet = 0, bright = 1 } = {}) {
      const car = ctx.createOscillator(); car.frequency.value = f;
      const mod = ctx.createOscillator(); mod.frequency.value = f * 3.01;
      const idx = ctx.createGain();
      idx.gain.setValueAtTime(f * 1.9 * bright, t);
      idx.gain.exponentialRampToValueAtTime(f * 0.02, t + 0.09);
      mod.connect(idx).connect(car.frequency);
      const v = ctx.createGain(); env(v, t, 0.003, dur, g);
      car.connect(v); route(v, wet);
      car.start(t); mod.start(t); car.stop(t + dur + 0.05); mod.stop(t + dur + 0.05);
    },
    /** Struck metal: the partials of a small bar. */
    ting(t, f, { g = 0.12, dur = 0.4, wet = 0 } = {}) {
      [[1, 1, 1], [2.76, 0.5, 0.6], [5.4, 0.25, 0.35], [8.93, 0.1, 0.2]].forEach(([r, a, d]) => {
        if (f * r < 16000) k.tone(t, { f: f * r, dur: dur * d, g: g * a, a: 0.001, wet });
      });
    },
    clack(t, { f = 1800, g = 0.2, q = 3, body = 0.5 } = {}) {
      k.nz(t, { dur: 0.022, f0: f, q, g, a: 0.001 });
      if (body) k.tone(t, { f: f * 0.16, f1: f * 0.09, dur: 0.035, g: g * body, a: 0.001 });
    },
    thump(t, { f = 110, g = 0.35, dur = 0.16, wet = 0 } = {}) {
      k.tone(t, { f: f * 1.9, f1: f * 0.6, dur, g, a: 0.002, wet });
    },
    crinkle(t, dur, n, g) {
      for (let i = 0; i < n; i++) k.nz(t + rnd(0, dur), { dur: rnd(0.008, 0.022), type: "highpass", f0: rnd(3800, 7500), q: 0.7, g: g * rnd(0.5, 1), a: 0.001 });
    },
    shimmer(t, dur, g, wet = 0.2) {
      const c = [];
      for (let i = 0; i < 128; i++) { const p = i / 127; c.push(Math.sin(Math.PI * p) ** 0.8 * (0.45 + 0.55 * Math.sin(p * dur * 2 * Math.PI * 7 + i) ** 2)); }
      k.nz(t, { dur, f0: 6500, f1: 10500, q: 2.2, g, curve: c, wet });
      const n = Math.max(2, Math.round(dur * 7));
      for (let i = 0; i < n; i++) k.tone(t + rnd(0, dur * 0.85), { f: pick([N.D7, N.Fs7, N.A7, N.B6 * 2]), dur: rnd(0.08, 0.18), g: g * 0.35, a: 0.003, wet });
    },
    arp(t, notes, gap, o) { notes.forEach((f, i) => k.pluck(t + i * gap, f, o)); },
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
  k.nz(t, { dur: 0.07, f0: 1500, f1: 3600, q: 0.8, g: 0.09 * g, a: 0.035 });
  k.clack(t + 0.082, { f: 2200, g: 0.15 * g, body: 0.6 });
};
const slab = (k, t) => {
  k.clack(t, { f: 3100, q: 5, g: 0.2, body: 0.3 });
  k.clack(t + 0.048, { f: 2300, q: 5, g: 0.24, body: 0.5 });
  k.thump(t + 0.048, { f: 190, g: 0.14, dur: 0.07 });
};
const shower = (k, t, n, g) => {
  let at = t, gap = 0.1;
  for (let i = 0; i < n; i++) {
    k.ting(at, k.pick([N.A5, N.B5, N.D6, N.E6, N.Fs6, N.A6]), { g: g * k.rnd(0.6, 1), dur: 0.3 });
    at += gap * k.rnd(0.8, 1.2); gap = Math.max(0.042, gap * 0.9);
  }
  k.ting(at + 0.04, N.D6, { g: g * 1.3, dur: 0.7, wet: 0.25 });
  return at - t;
};

const SOUNDS = {
  packPick: [0, (k, t, o) => {
    k.crinkle(t, 0.17, 7, 0.13); k.thump(t + 0.02, { f: 95, g: 0.12, dur: 0.1 });
  }],
  tear: [1, (k, t, o) => {
    k.nz(t, { dur: 0.52, f0: 1400, f1: 5000, q: 0.8, g: 0.42, curve: grainy(220, 0.07, 0.1) });
    k.nz(t, { dur: 0.52, type: "highpass", f0: 6000, q: 0.5, g: 0.1, curve: grainy(260, 0.05, 0.1) });
    k.nz(t, { dur: 0.5, f0: 480, f1: 900, q: 1, g: 0.2, curve: grainy(120, 0.1, 0.2) });
  }],
  tearSnap: [1, (k, t, o) => {
    k.nz(t, { dur: 0.06, type: "highpass", f0: 2600, q: 0.6, g: 0.24, a: 0.001 });
    k.thump(t, { f: 115, g: 0.3, dur: 0.14 }); k.crinkle(t + 0.05, 0.2, 5, 0.07);
  }],
  cardSlide: [0, (k, t, o) => {
    k.nz(t, { dur: 0.13, f0: 900, f1: 2800, q: 0.7, g: 0.15, a: 0.05 });
  }],
  cardFlip: [0, (k, t, o) => flip(k, t)],
  packDone: [0, (k, t, o) => {
    [0, 0.07, 0.13].forEach((d, i) => k.clack(t + d, { f: 1500 - i * 90, g: 0.17 - i * 0.04, body: 0.7 }));
  }],
  revCommon: [0, (k, t, o) => {
    flip(k, t); k.pluck(t + 0.085, N.D5, { g: 0.045, dur: 0.12, bright: 0.5 });
  }],
  revUncommon: [0, (k, t, o) => {
    flip(k, t); k.pluck(t + 0.085, N.D5, { g: 0.1, dur: 0.3 });
  }],
  revRare: [1, (k, t, o) => {
    flip(k, t); k.arp(t + 0.085, [N.D5, N.A5], 0.075, { g: 0.13, dur: 0.45, wet: 0.15 }); k.shimmer(t + 0.12, 0.3, 0.03);
  }],
  revDouble: [1, (k, t, o) => {
    flip(k, t, 1.1); k.thump(t + 0.08, { f: 100, g: 0.16, dur: 0.12 });
    k.arp(t + 0.085, [N.D5, N.Fs5, N.A5], 0.062, { g: 0.14, dur: 0.6, wet: 0.2 }); k.shimmer(t + 0.15, 0.45, 0.04);
  }],
  revIllustration: [1, (k, t, o) => {
    flip(k, t, 1.1); k.thump(t + 0.08, { f: 85, g: 0.24, dur: 0.18 });
    k.pluck(t + 0.085, N.D4, { g: 0.1, dur: 1.1, wet: 0.3, bright: 0.6 });
    k.arp(t + 0.085, [N.D5, N.Fs5, N.A5, N.D6], 0.058, { g: 0.14, dur: 0.8, wet: 0.3 }); k.shimmer(t + 0.2, 0.8, 0.045, 0.3);
  }],
  revChase: [1, (k, t, o) => {
    const h = t;
    k.thump(h, { f: 68, g: 0.5, dur: 0.5, wet: 0.2 }); k.clack(h, { f: 2200, g: 0.2 });
    k.arp(h, [N.D5, N.Fs5, N.A5, N.D6, N.Fs6, N.A6], 0.068, { g: 0.15, dur: 0.9, wet: 0.4 });
    [N.D4, N.A4, N.D5, N.Fs5].forEach((f) => k.pluck(h + 0.46, f, { g: 0.085, dur: 1.7, wet: 0.4, bright: 0.7 }));
    k.shimmer(h + 0.1, 1.5, 0.05, 0.4);
    for (let i = 0; i < 6; i++) k.ting(h + 0.5 + k.rnd(0, 1.1), k.pick([N.D6, N.Fs6, N.A6, N.D7]), { g: 0.03, dur: 0.4, wet: 0.4 });
  }],
  holoShimmer: [0, (k, t, o) => k.shimmer(t, 0.7, 0.05, 0.15)],
  coinSmall: [0, (k, t, o) => {
    k.ting(t, N.B5, { g: 0.11, dur: 0.3 }); k.ting(t + 0.07, N.E6, { g: 0.13, dur: 0.5, wet: 0.1 });
  }],
  coinShower: [1, (k, t, o) => { shower(k, t, 13, 0.09); }],
  spend: [0, (k, t, o) => {
    k.clack(t, { f: 950, g: 0.2, body: 0.9 }); k.pluck(t + 0.02, N.A4, { g: 0.09, dur: 0.18 }); k.pluck(t + 0.1, N.D4, { g: 0.1, dur: 0.28, bright: 0.6 });
  }],
  sell: [0, (k, t, o) => {
    k.nz(t, { dur: 0.13, f0: 900, f1: 2800, q: 0.7, g: 0.14, a: 0.05 });
    k.ting(t + 0.12, N.B5, { g: 0.1, dur: 0.3 }); k.ting(t + 0.19, N.E6, { g: 0.12, dur: 0.45, wet: 0.1 });
  }],
  coinToss: [1, (k, t, o) => {
    const d = o.dur || 1.15;
    k.clack(t, { f: 3200, g: 0.22, q: 4, body: 0.2 });
    const c = []; let ph = 0;
    for (let i = 0; i < 256; i++) { const p = i / 255; ph += (34 - 16 * p) * (d / 256) * 2 * Math.PI; c.push(Math.pow(1 - p, 1.3) * (0.5 + 0.5 * Math.sin(ph))); }
    [[2350, 1], [3890, 0.5], [5210, 0.3]].forEach(([f, a]) => k.tone(t, { f, dur: d, g: 0.08 * a, curve: c, wet: 0.1 }));
  }],
  coinLand: [1, (k, t, o) => {
    [0, 0.16, 0.27, 0.34, 0.385, 0.415, 0.436].forEach((d, i) => {
      const g = 0.3 * Math.pow(0.72, i);
      k.clack(t + d, { f: 2600, q: 6, g, body: 0.4 }); k.ting(t + d, 1900 + i * 25, { g: g * 0.3, dur: 0.09 });
    });
  }],
  flipWin: [1, (k, t, o) => {
    k.arp(t, [N.A5, N.D6], 0.09, { g: 0.15, dur: 0.6, wet: 0.2 }); k.ting(t + 0.18, N.D7, { g: 0.05, dur: 0.5, wet: 0.2 });
  }],
  flipLose: [1, (k, t, o) => {
    k.pluck(t, N.Fs4, { g: 0.12, dur: 0.3, bright: 0.35 }); k.pluck(t + 0.13, N.D4, { g: 0.12, dur: 0.42, bright: 0.3 });
  }],
  tick: [0, (k, t, o) => k.clack(t, { f: 2000, g: 0.14, q: 4, body: 0.5 })],
  reelStop: [1, (k, t, o) => {
    k.thump(t, { f: 95, g: 0.32, dur: 0.16 }); k.clack(t, { f: 720, g: 0.22, body: 0.8 });
  }],
  jackpotWin: [1, (k, t, o) => {
    k.thump(t, { f: 70, g: 0.45, dur: 0.4, wet: 0.2 });
    k.arp(t, [N.D5, N.A5, N.D6, N.Fs6, N.A6, N.D7], 0.08, { g: 0.14, dur: 0.9, wet: 0.35 });
    [N.D4, N.A4, N.Fs5].forEach((f) => k.pluck(t + 0.5, f, { g: 0.09, dur: 1.8, wet: 0.35, bright: 0.7 }));
    shower(k, t + 0.55, 14, 0.06); k.shimmer(t + 0.2, 1.3, 0.04, 0.35);
  }],
  upgCharge: [1, (k, t, o) => {
    const d = o.dur || 1.45;
    const c = []; let ph = 0;
    for (let i = 0; i < 256; i++) { const p = i / 255; ph += (6 + 26 * p * p) * (d / 256) * 2 * Math.PI; c.push(Math.pow(p, 1.4) * (0.6 + 0.4 * Math.sin(ph)) * Math.min(1, (1 - p) / 0.03)); }
    k.tone(t, { f: 110, f1: 330, dur: d, type: "sawtooth", g: 0.07, curve: c, lp0: 400, lp1: 3200 });
    k.tone(t, { f: 220, f1: 660, dur: d, g: 0.07, curve: c });
    k.nz(t, { dur: d, f0: 500, f1: 5000, q: 1.5, g: 0.05, curve: c });
  }],
  upgWin: [1, (k, t, o) => {
    k.nz(t, { dur: 0.08, type: "highpass", f0: 3000, g: 0.18, a: 0.001 }); k.thump(t, { f: 90, g: 0.3, dur: 0.2 });
    [N.D5, N.A5, N.D6].forEach((f) => k.pluck(t, f, { g: 0.11, dur: 0.9, wet: 0.3 }));
    k.ting(t + 0.09, N.D7, { g: 0.05, dur: 0.6, wet: 0.3 }); k.shimmer(t + 0.05, 0.5, 0.035, 0.3);
  }],
  upgFail: [1, (k, t, o) => {
    k.tone(t, { f: 330, f1: 55, dur: 0.5, type: "triangle", g: 0.15, lp0: 1400, lp1: 200 });
    k.thump(t + 0.42, { f: 60, g: 0.32, dur: 0.22 }); k.nz(t + 0.42, { dur: 0.14, type: "lowpass", f0: 420, g: 0.16, a: 0.002 });
  }],
  tinOpen: [1, (k, t, o) => {
    k.nz(t, { dur: 0.09, f0: 2600, f1: 1200, q: 1.2, g: 0.09, a: 0.07 });
    const p = t + 0.09;
    k.thump(p, { f: 150, g: 0.22, dur: 0.08 });
    k.nz(p, { dur: 0.26, f0: 640, q: 18, g: 0.9, a: 0.001 }); k.nz(p, { dur: 0.2, f0: 1530, q: 22, g: 0.6, a: 0.001 });
    k.ting(p, 820, { g: 0.07, dur: 0.35, wet: 0.15 });
  }],
  uiTap: [0, (k, t, o) => {
    k.nz(t, { dur: 0.018, f0: 2400, q: 2, g: 0.1, a: 0.001 }); k.tone(t, { f: 520, f1: 380, dur: 0.03, g: 0.06, a: 0.001 });
  }],
  uiPage: [0, (k, t, o) => {
    k.nz(t, { dur: 0.07, f0: 1200, f1: 2800, q: 0.8, g: 0.05, a: 0.035 }); k.tone(t + 0.03, { f: 660, dur: 0.05, g: 0.035 });
  }],
  toggleOn: [0, (k, t, o) => {
    k.pluck(t, N.A5, { g: 0.07, dur: 0.1 }); k.pluck(t + 0.055, N.D6, { g: 0.08, dur: 0.16 });
  }],
  toggleOff: [0, (k, t, o) => {
    k.pluck(t, N.D6, { g: 0.07, dur: 0.1 }); k.pluck(t + 0.055, N.A5, { g: 0.08, dur: 0.16 });
  }],
  uiError: [0, (k, t, o) => {
    [0, 0.11].forEach((d) => { k.thump(t + d, { f: 150, g: 0.24, dur: 0.08 }); k.nz(t + d, { dur: 0.03, type: "lowpass", f0: 600, g: 0.12, a: 0.001 }); });
  }],
  notify: [0, (k, t, o) => {
    k.pluck(t, N.A5, { g: 0.09, dur: 0.25, wet: 0.15 }); k.pluck(t + 0.085, N.E6, { g: 0.1, dur: 0.5, wet: 0.2 });
  }],
  questDone: [1, (k, t, o) => {
    k.thump(t, { f: 110, g: 0.3, dur: 0.1 }); k.clack(t, { f: 900, g: 0.25, body: 0.6 });
    k.arp(t + 0.13, [N.Fs5, N.A5], 0.07, { g: 0.11, dur: 0.5, wet: 0.15 });
  }],
  levelUp: [1, (k, t, o) => {
    k.thump(t, { f: 80, g: 0.3, dur: 0.25 });
    k.arp(t, [N.D4, N.A4, N.D5, N.Fs5, N.A5], 0.075, { g: 0.14, dur: 0.6, wet: 0.25 });
    [N.D5, N.Fs5, N.A5, N.D6].forEach((f) => k.pluck(t + 0.42, f, { g: 0.085, dur: 1.4, wet: 0.3 }));
    k.shimmer(t + 0.42, 0.7, 0.035, 0.3);
  }],
  slabClose: [1, (k, t, o) => slab(k, t)],
  gradeTen: [1, (k, t, o) => {
    slab(k, t); k.arp(t + 0.13, [N.A5, N.D6, N.Fs6, N.A6], 0.055, { g: 0.13, dur: 0.9, wet: 0.35 });
    k.ting(t + 0.36, N.D7, { g: 0.05, dur: 0.7, wet: 0.35 }); k.shimmer(t + 0.2, 0.9, 0.04, 0.35);
  }],
  battleStart: [1, (k, t, o) => {
    k.thump(t, { f: 80, g: 0.45, dur: 0.18 }); k.thump(t + 0.16, { f: 80, g: 0.45, dur: 0.18 });
    k.nz(t + 0.2, { dur: 0.3, f0: 400, f1: 3200, q: 1, g: 0.1, a: 0.28 });
    [N.D5, N.A5].forEach((f) => k.pluck(t + 0.5, f, { g: 0.12, dur: 0.6, wet: 0.2 }));
  }],
  /* Driven by the site rather than played whole */
  tearGrain: [1, (k, t, o) => {
    const p = Math.min(1, Math.max(0, o.at || 0));
    k.nz(t, { dur: 0.075, f0: 1400 + 3200 * p, f1: 1800 + 3400 * p, q: 0.8, g: 0.34, curve: grainy(28, 0.15, 0.3) });
    k.nz(t, { dur: 0.06, type: "highpass", f0: 6000, q: 0.5, g: 0.08, curve: grainy(24, 0.15, 0.3) });
  }],
  charge: [1, (k, t, o) => {
    const d = o.dur || 0.5;
    k.nz(t, { dur: d, f0: 300, f1: 6000, q: 0.9, g: 0.13, a: d * 0.92 });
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

export function sfx(id, o = {}) {
  if (!allowed(id)) return;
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
