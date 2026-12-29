// Makes sound from physics and maths, sample by sample. Nothing here needs a browser, so tests
// and AI agents can hear a game too.
//
// A knock is a sum of the ways a thing can shake. Stiffness and weight set the pitches, size
// spreads them, and the damping of the material decides how long each one lasts: that is why
// steel rings, oak knocks and rubber thuds.

export const RATE = 44100;
const TAU = Math.PI * 2;

const noiseFrom = (seed) => {
  let s = seed | 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 2147483648 - 1;
  };
};

/** Shakes of a free plate or block, as multiples of the lowest. */
const SHAKES = [1, 1.52, 1.98, 2.76, 3.31, 4.12, 5.4, 6.27, 7.9, 9.6, 11.8, 14.3, 17.2, 21];

/** The lowest pitch of a thing this big, in Hz. Big wooden and metal things are treated as hollow. */
export function pitchOf(m, size) {
  const speed = Math.sqrt(m.stiff / m.density); // how fast sound runs through it
  const hollow = m.metal || ['wood', 'smooth', 'paper', 'polished', 'brushed'].includes(m.pattern);
  const thick = size < 0.12 ? size * 0.35 : hollow ? (0.02 + 0.02 * size) * (m.metal ? 0.45 : 1) : size * 0.4;
  return Math.min(5200, Math.max(38, (0.96 * thick * speed) / (size * size)));
}

/** One knock on a thing of a material. Loudness is about 1. */
export function strike(m, size, { seed = 1, rate = RATE } = {}) {
  const low = pitchOf(m, size);
  const next = noiseFrom(seed * 7919 + Math.round(size * 1000));
  const dead = m.loss > 0.18; // sand, soil, cloth: no ring at all
  const shakes = dead ? [] : SHAKES.map((k, i) => {
    const f = low * k * (1 + next() * 0.018);
    // Energy lost inside the material, plus what leaks into the air and whatever holds it.
    const fade = Math.PI * f * m.loss * 0.9 + 3 + 26 * Math.min(1, m.loss * 12) + 0.0008 * f;
    return { f, fade, size: (0.55 + 0.45 * Math.abs(next())) / (1 + i * 0.42), turn: next() * Math.PI };
  }).filter((q) => q.f < rate * 0.45);
  const long = dead ? 0.22 : Math.min(3.5, 6.5 / Math.min(...shakes.map((q) => q.fade)));
  const out = new Float32Array(Math.ceil(long * rate));
  for (const q of shakes) {
    const c = 2 * Math.cos((TAU * q.f) / rate) * Math.exp(-q.fade / rate);
    const d = Math.exp((-2 * q.fade) / rate);
    let a = Math.sin(q.turn) * q.size;
    let b = Math.sin(q.turn - (TAU * q.f) / rate) * q.size * Math.exp(q.fade / rate);
    for (let i = 0; i < out.length; i++) {
      out[i] += a;
      const n = c * a - d * b;
      b = a;
      a = n;
    }
  }
  // The touch itself: a short scratch, softer for soft things, and a push of air from big ones.
  const cut = Math.min(0.9, 0.04 + Math.max(0, Math.log10(m.stiff) - 6) * 0.13);
  const scratch = dead ? 0.045 : 0.006 + 0.012 * (1 - cut);
  const thump = Math.min(1, size * size * 2.2);
  const touch = dead ? 1.6 : 0.1 + 0.4 * (1 - cut);
  let low1 = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / rate;
    low1 += (next() - low1) * cut;
    out[i] += low1 * Math.exp(-t / scratch) * touch;
    out[i] += Math.sin(TAU * (58 + 40 / (1 + size * 3)) * t) * Math.exp(-t * 26) * thump * (dead ? 1.1 : 0.5);
  }
  for (let i = 0; i < 40; i++) out[i] *= i / 40;
  return level(out, 0.8);
}

function level(out, most) {
  let peak = 1e-9;
  for (const v of out) peak = Math.max(peak, Math.abs(v));
  for (let i = 0; i < out.length; i++) out[i] *= most / peak;
  return out;
}

/** A thing going to pieces: many knocks of smaller and smaller bits, over a crunch. */
export function crash(m, size, count, { rate = RATE } = {}) {
  const next = noiseFrom(Math.round(size * 977) + count);
  const any = () => Math.abs(next()) % 1;
  const long = Math.min(2.2, 0.55 + 0.028 * count + size * 0.8);
  const out = new Float32Array(Math.ceil((long + 0.5) * rate));
  const bits = [1, 0.62, 0.4, 0.26].map((k, i) => strike(m, Math.max(0.012, size * k), { seed: i + 2, rate }));
  const n = Math.min(60, 6 + count);
  for (let i = 0; i < n; i++) {
    // Most come down at once, and a few stragglers after.
    const at = Math.floor(any() * any() * long * rate);
    const bit = bits[Math.min(3, Math.floor(any() * 4))];
    const k = (0.35 + 0.65 * any()) * (1 - (0.75 * at) / (long * rate));
    const step = 0.8 + 0.5 * any();
    for (let j = 0; at + j < out.length && j * step < bit.length - 1; j++) out[at + j] += bit[Math.floor(j * step)] * k;
  }
  const cut = Math.min(0.85, 0.05 + Math.max(0, Math.log10(m.stiff) - 7) * 0.16);
  const crunch = m.clear > 0.3 ? 0.25 : 1.1;
  let low = 0;
  for (let i = 0; i < out.length; i++) {
    low += (next() - low) * cut;
    out[i] += low * crunch * Math.exp((-i / rate) * (m.clear > 0.3 ? 16 : 5 / (0.4 + size)));
  }
  return level(out, 0.85);
}

/** An explosion of so many joules. Bigger ones are deeper and roll on for longer. */
export function boom(energy, { rate = RATE } = {}) {
  const scale = Math.cbrt(Math.max(1, energy) / 2000);
  const long = Math.min(5, 0.55 * scale ** 0.6);
  const next = noiseFrom(4177);
  const out = new Float32Array(Math.ceil(long * 1.3 * rate));
  const deep = Math.max(24, 95 / scale ** 0.45);
  let [a, b, turn] = [0, 0, 0];
  for (let i = 0; i < out.length; i++) {
    const t = i / rate;
    const fall = Math.exp((-4.2 * t) / long);
    const cut = Math.min(0.5, (0.02 + 0.28 * Math.exp(-t * 26)) / scale ** 0.35);
    a += (next() - a) * cut;
    b += (a - b) * cut;
    turn += (TAU * deep * (0.45 + 1.4 * Math.exp((-t * 9) / scale ** 0.4))) / rate;
    out[i] = Math.tanh(b * 5 * fall + Math.sin(turn) * Math.exp((-3.2 * t) / long) * 1.3) * Math.min(1, i / (0.0015 * rate));
  }
  return level(out, 0.95);
}

/** Thunder from so many metres away: a crack close by, a long roll from afar. */
export function thunder(distance, { rate = RATE } = {}) {
  const far = Math.min(1, distance / 6000);
  const long = 2.6 + 4.5 * far;
  const out = new Float32Array(Math.ceil(long * rate));
  const next = noiseFrom(613);
  // The bolt is kilometres long, so its sound comes in claps from nearer and farther parts of it.
  const claps = Array.from({ length: 11 }, (_, i) => ({ at: i === 0 ? 0 : (Math.abs(next()) ** 1.4) * long * 0.62, size: i === 0 ? 1 : 0.25 + 0.6 * Math.abs(next()) }));
  const cut = 0.004 + 0.5 * Math.exp(-distance / 260) + 0.03 * Math.exp(-distance / 2200);
  let [a, b] = [0, 0];
  for (let i = 0; i < out.length; i++) {
    const t = i / rate;
    let loud = 0;
    for (const c of claps) if (t >= c.at) loud += c.size * Math.exp(-(t - c.at) * (1.3 + 7 * (1 - far))) * Math.min(1, (t - c.at) * (30 + 900 * (1 - far)));
    a += (next() - a) * cut;
    b += (a - b) * Math.min(1, cut * 2.4);
    out[i] = b * loud * Math.min(1, (long - t) * 1.2);
  }
  return level(out, 0.95);
}

/** Steady rain, as a loop: thousands of small taps over a hiss. */
export function rainfall(heavy, { rate = RATE } = {}) {
  const N = Math.round(rate * 2.4);
  const next = noiseFrom(77);
  const out = new Float32Array(N);
  let [low, deep] = [0, 0];
  for (let i = 0; i < N; i++) {
    const x = next();
    low += (x - low) * 0.35;
    deep += (low - deep) * 0.02;
    out[i] = (low - deep) * 0.35;
  }
  for (let k = 0; k < 260 + 900 * heavy; k++) {
    const at = Math.floor(Math.abs(next()) * (N - 900));
    const f = 1800 + 4200 * Math.abs(next());
    const loud = 0.12 + 0.5 * Math.abs(next()) ** 4;
    for (let j = 0; j < 800; j++) out[at + j] += Math.sin((TAU * f * j) / rate) * Math.exp(-j / (rate * 0.0022)) * loud;
  }
  return seam(level(out, 0.6), Math.round(rate * 0.15));
}

/** The hiss and rumble of sliding or rolling on a surface, as a loop. */
export function scrape(m, { rate = RATE } = {}) {
  const N = Math.round(rate * 1.6);
  const next = noiseFrom(991);
  const out = new Float32Array(N);
  const cut = Math.min(0.75, 0.05 + m.rough * 0.25 + Math.max(0, Math.log10(m.stiff) - 7) * 0.07);
  let [a, b] = [0, 0];
  for (let k = 0; k < 2; k++) {
    for (let i = 0; i < N; i++) {
      const bump = 0.55 + 0.45 * Math.sin((TAU * i * 5) / N) * Math.sin((TAU * i * 13) / N);
      a += (next() * bump - a) * cut;
      b += (a - b) * 0.03;
      if (k) out[i] = a - b;
    }
  }
  return seam(level(out, 0.7), Math.round(rate * 0.1));
}
/** Blends the end of a loop into its start. */
function seam(out, n) {
  const N = out.length - n;
  const loop = out.slice(0, N);
  for (let i = 0; i < n; i++) loop[i] = out[i] * (i / n) + out[N + i] * (1 - i / n);
  return loop;
}

const WAVES = {
  sine: (p) => Math.sin(TAU * p),
  triangle: (p) => 1 - 4 * Math.abs(((p + 0.25) % 1) - 0.5),
  // Square and saw get rounded corners, so high notes don't grate.
  square: (p, d) => (p < 0.5 ? 1 : -1) + corner(p, d) - corner((p + 0.5) % 1, d),
  saw: (p, d) => 2 * p - 1 - corner(p, d),
};
const corner = (p, d) => {
  if (p < d) return 2 * (p / d) - (p / d) ** 2 - 1;
  if (p > 1 - d) return ((p - 1) / d) ** 2 + 2 * ((p - 1) / d) + 1;
  return 0;
};

function tone({ wave, from, to, length, volume }, rate) {
  const N = Math.max(1, Math.ceil(Math.min(20, length) * rate));
  const out = new Float32Array(N);
  const make = WAVES[wave] ?? WAVES.sine;
  const [a, b] = [Math.max(10, from), Math.max(10, to)];
  let p = 0;
  for (let i = 0; i < N; i++) {
    const t = i / N;
    const f = a * (b / a) ** t;
    p = (p + f / rate) % 1;
    out[i] = make(p, f / rate) * Math.min(1, i / (rate * 0.004)) * Math.min(1, (N - i) / (rate * 0.01)) * (1 - t) ** 1.4 * volume;
  }
  return out;
}
function hiss({ pitch, length, volume }, rate) {
  const N = Math.max(1, Math.ceil(Math.min(20, length) * rate));
  const out = new Float32Array(N);
  const next = noiseFrom(Math.round(pitch) + 17);
  const f = 2 * Math.sin(Math.PI * Math.min(0.2, pitch / rate));
  let [low, band] = [0, 0];
  for (let i = 0; i < N; i++) {
    for (let k = 0; k < 2; k++) {
      low += f * band;
      band += f * (next() - low - 0.5 * band);
    }
    out[i] = band * Math.min(1, i / (rate * 0.003)) * (1 - i / N) ** 2;
  }
  return level(out, volume);
}
/** An engine at 1000 rpm as a loop: every cylinder fires once in two turns. */
function engine({ cylinders }, rate) {
  const n = Math.max(1, Math.min(16, Math.round(cylinders)));
  const cycle = 0.12;
  const cycles = 8;
  const N = Math.round(cycle * cycles * rate);
  const out = new Float32Array(N);
  const next = noiseFrom(77);
  for (let c = 0; c < cycles; c++) {
    for (let k = 0; k < n; k++) {
      const at = Math.round((c + (k + next() * 0.03) / n) * cycle * rate);
      const hard = 0.8 + 0.2 * next() + (k % 2 ? 0.08 : 0);
      for (let i = 0; i < rate * 0.09; i++) {
        const t = i / rate;
        const j = (at + i + N) % N;
        out[j] += hard * (Math.sin(TAU * 62 * t) * Math.exp(-t * 34) + 0.5 * Math.sin(TAU * 148 * t) * Math.exp(-t * 48) + 0.28 * next() * Math.exp(-t * 120) + 0.22 * Math.sin(TAU * 410 * t) * Math.exp(-t * 90));
      }
    }
  }
  return level(out, 0.8);
}

/** Renders the layers of a sound block. Returns { data, loop }. */
export function renderSound(layers, find, { rate = RATE } = {}) {
  let at = 0;
  const parts = [];
  let loop = false;
  for (const l of layers) {
    if (l.kind === 'pause') at += l.length;
    else if (l.kind === 'tone') parts.push([at, tone(l, rate)]);
    else if (l.kind === 'hiss') parts.push([at, hiss(l, rate)]);
    else if (l.kind === 'strike') parts.push([at, strike(find(l.material), Math.max(0.005, l.size), { rate }).map((v) => v * l.volume)]);
    else if (l.kind === 'engine') {
      parts.push([at, engine(l, rate)]);
      loop = true;
    }
  }
  const N = Math.max(1, ...parts.map(([t, d]) => Math.ceil(t * rate) + d.length));
  const data = new Float32Array(N);
  for (const [t, d] of parts) {
    const from = Math.round(t * rate);
    for (let i = 0; i < d.length; i++) data[from + i] += d[i];
  }
  return { data, loop, files: layers.filter((l) => l.kind === 'file').map((l) => l.name) };
}

// --- music ---------------------------------------------------------------------------------

const STEPS = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const CHORDS = { '': [0, 4, 7], m: [0, 3, 7], 7: [0, 4, 7, 10], maj7: [0, 4, 7, 11], m7: [0, 3, 7, 10], sus2: [0, 2, 7], sus4: [0, 5, 7], dim: [0, 3, 6] };
const OCTAVE = { bass: 2, pad: 3, strings: 4, piano: 3 };

/** Turns "C4", "Am" or "C4+E4" into MIDI note numbers. */
export function notesOf(text, instrument) {
  const chord = /^([A-G])([#b]?)(m|maj7|m7|7|sus2|sus4|dim)?$/.exec(text);
  if (chord) {
    const root = STEPS[chord[1]] + (chord[2] === '#' ? 1 : chord[2] === 'b' ? -1 : 0) + 12 * ((OCTAVE[instrument] ?? 4) + 1);
    return CHORDS[chord[3] ?? ''].map((s) => root + s);
  }
  return text.split('+').map((n) => {
    const [, letter, bend, octave] = /^([A-G])([#b]?)(-?\d)$/.exec(n);
    return STEPS[letter] + (bend === '#' ? 1 : bend === 'b' ? -1 : 0) + 12 * (Number(octave) + 1);
  });
}
export const hertz = (note) => 440 * 2 ** ((note - 69) / 12);

/** One note of an instrument. `length` is how long it is held, in seconds. */
export function playNote(instrument, f, length, { rate = RATE } = {}) {
  const tail = { piano: 1.6, bells: 2.4, pluck: 1.2, pad: 0.9, strings: 0.6 }[instrument] ?? 0.12;
  const N = Math.ceil((length + tail) * rate);
  const out = new Float32Array(N);
  const next = noiseFrom(Math.round(f * 13) + 5);
  if (instrument === 'pluck') {
    // A plucked string: noise going round and round a loop that slowly softens it.
    const size = Math.max(2, Math.round(rate / f - 0.5));
    const line = Float32Array.from({ length: size }, () => next());
    for (let pass = 0; pass < 6; pass++) for (let i = 0; i < size; i++) line[i] = (line[i] + line[(i + 1) % size] + line[(i + size - 1) % size]) / 3; // a finger, not a pick
    let k = 0;
    for (let i = 0; i < N; i++) {
      out[i] = line[k];
      const j = (k + 1) % size;
      line[k] = (line[k] + line[j]) * 0.4985;
      k = j;
    }
  } else if (instrument === 'piano') {
    for (let h = 1; h <= 14 && f * h < rate * 0.45; h++) {
      const g = f * h * Math.sqrt(1 + 0.0004 * h * h);
      const size = (1 / h ** 1.25) * (h % 7 === 0 ? 0.3 : 1);
      const fade = 0.9 + h * 0.55 + f / 700;
      for (let i = 0; i < N; i++) out[i] += Math.sin((TAU * g * i) / rate) * Math.exp((-fade * i) / rate) * size;
    }
    for (let i = 0; i < rate * 0.02; i++) out[i] += next() * 0.12 * Math.exp((-i * 260) / rate);
  } else if (instrument === 'bells') {
    for (const [r, size, fade] of [[0.5, 0.5, 0.8], [1, 1, 1.1], [1.19, 0.6, 1.4], [1.56, 0.4, 1.8], [2, 0.7, 2], [2.51, 0.3, 2.8], [3.01, 0.25, 3.4], [4.17, 0.18, 5]]) for (let i = 0; i < N; i++) out[i] += Math.sin((TAU * f * r * i) / rate) * Math.exp((-fade * i) / rate) * size;
  } else {
    const voices = { pad: [-0.09, 0, 0.09, 0.02], strings: [-0.07, 0.06, 0], lead: [0, 0.05], bass: [0], flute: [0] }[instrument] ?? [0];
    const make = { bass: WAVES.saw, pad: WAVES.saw, strings: WAVES.saw, lead: WAVES.square, flute: WAVES.sine }[instrument] ?? WAVES.triangle;
    const phase = voices.map((_, i) => i * 0.37);
    const cut = { bass: 420 + f * 3, pad: 700 + f * 1.4, strings: 1800 + f * 2, lead: 2600, flute: 5000 }[instrument] ?? 4000;
    let [a, b] = [0, 0];
    for (let i = 0; i < N; i++) {
      const t = i / rate;
      const shake = instrument === 'pad' || instrument === 'bass' ? 1 : 1 + 0.0045 * Math.sin(TAU * 5.2 * t) * Math.min(1, t * 3);
      let v = 0;
      voices.forEach((cents, k) => {
        const g = f * 2 ** (cents / 12) * shake;
        phase[k] = (phase[k] + g / rate) % 1;
        v += make(phase[k], g / rate);
      });
      if (instrument === 'flute') v += next() * 0.06 + 0.25 * Math.sin(TAU * phase[0] * 2);
      if (instrument === 'bass') v += Math.sin(TAU * phase[0]) * 2.2;
      const open = instrument === 'bass' ? cut * (1 + 2 * Math.exp(-t * 9)) : cut;
      const k = 1 - Math.exp((-TAU * open) / rate);
      a += (v / voices.length - a) * k;
      b += (a - b) * k;
      out[i] = b;
    }
  }
  const attack = { pad: 0.35, strings: 0.12, flute: 0.06, lead: 0.012 }[instrument] ?? 0.003;
  const release = Math.max(0.02, tail);
  for (let i = 0; i < N; i++) {
    const t = i / rate;
    const end = t > length ? Math.max(0, 1 - (t - length) / release) ** 1.5 : 1;
    out[i] *= Math.min(1, t / attack) * end;
  }
  return level(out, 0.6);
}
export function playDrum(kind, { rate = RATE } = {}) {
  const long = { k: 0.42, o: 0.24, x: 0.07, t: 0.36 }[kind] ?? 0.1;
  const N = Math.ceil(long * rate);
  const out = new Float32Array(N);
  const next = noiseFrom(kind.charCodeAt(0) * 31);
  let p = 0;
  let last = 0;
  for (let i = 0; i < N; i++) {
    const t = i / rate;
    const n = next();
    const high = n - last;
    last = n;
    if (kind === 'k') {
      p += (46 + 120 * Math.exp(-t * 34)) / rate;
      out[i] = Math.sin(TAU * p) * Math.exp(-t * 9) + high * 0.15 * Math.exp(-t * 300);
    } else if (kind === 'o') out[i] = (n * 0.7 + high * 0.4) * Math.exp(-t * 19) + Math.sin(TAU * 188 * t) * Math.exp(-t * 26) * 0.7;
    else if (kind === 't') {
      p += (92 + 50 * Math.exp(-t * 16)) / rate;
      out[i] = Math.sin(TAU * p) * Math.exp(-t * 10);
    } else out[i] = high * Math.exp(-t * 62);
  }
  return level(out, 0.7);
}

const LOUD = { bass: 0.75, pad: 0.4, strings: 0.45, piano: 0.7, pluck: 0.6, bells: 0.42, lead: 0.42, flute: 0.5, drums: 0.8 };
const SIDE = { bass: 0, pad: -0.2, strings: 0.25, piano: -0.1, pluck: 0.35, bells: 0.4, lead: 0.1, flute: -0.3, drums: 0 };

/**
 * Turns written music into a list of notes with times. Each word of a part lasts half a beat,
 * and shorter parts repeat until the longest one ends.
 */
export function readMusic({ tempo = 100, volume = 1, once = false, parts }) {
  const step = 30 / Math.min(400, Math.max(20, tempo));
  const read = parts.map(({ instrument, notes }) => ({ instrument, words: instrument === 'drums' ? [...notes.replace(/[\s|]/g, '')] : notes.split(/\s+/).filter((w) => w && w !== '|') }));
  const steps = Math.max(1, ...read.map((p) => p.words.length));
  const events = [];
  for (const { instrument, words } of read) {
    if (!words.length) continue;
    for (let i = 0; i < steps; i++) {
      const w = words[i % words.length];
      if (w === '.' || w === '-' || w === '_') continue;
      if (instrument === 'drums') {
        events.push({ at: i * step, drum: w, instrument, volume: LOUD.drums, side: w === 'x' ? 0.25 : 0 });
        continue;
      }
      let held = 1;
      while (i + held < steps && words[(i + held) % words.length] === '_') held++;
      const list = notesOf(w, instrument);
      for (const n of list) events.push({ at: i * step, f: hertz(n), length: held * step * 0.96, instrument, volume: LOUD[instrument] / Math.sqrt(list.length), side: SIDE[instrument] });
    }
  }
  return { seconds: steps * step, once, volume, events: events.sort((a, b) => a.at - b.at) };
}

/** Mixes music into one stereo recording. Loops join without a gap. */
export function renderMusic(music, { rate = RATE } = {}) {
  const { seconds, events, volume, once } = readMusic(music);
  const N = Math.round(seconds * rate);
  const long = once ? N + rate * 2 : N;
  const [left, right] = [new Float32Array(long), new Float32Array(long)];
  const made = new Map();
  for (const e of events) {
    const key = `${e.instrument}${e.drum ?? `${e.f.toFixed(2)}/${e.length.toFixed(3)}`}`;
    if (!made.has(key)) made.set(key, e.drum ? playDrum(e.drum, { rate }) : playNote(e.instrument, e.f, e.length, { rate }));
    const d = made.get(key);
    const from = Math.round(e.at * rate);
    const [l, r] = [e.volume * Math.sqrt(0.5 - e.side / 2), e.volume * Math.sqrt(0.5 + e.side / 2)];
    for (let i = 0; i < d.length; i++) {
      const j = once ? from + i : (from + i) % N;
      if (j >= long) break;
      left[j] += d[i] * l;
      right[j] += d[i] * r;
    }
  }
  let peak = 1e-6;
  for (let i = 0; i < long; i++) peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
  const k = (0.8 * volume) / Math.max(0.8, peak);
  for (let i = 0; i < long; i++) {
    left[i] *= k;
    right[i] *= k;
  }
  return { left, right, loop: !once };
}

/** The echo of a place: quick and bright for small hard rooms, faint outdoors. */
export function echo(seconds, bright, { rate = RATE } = {}) {
  const N = Math.ceil(seconds * rate);
  return [3, 8].map((seed) => {
    const next = noiseFrom(seed);
    const out = new Float32Array(N);
    let low = 0;
    for (let i = 0; i < N; i++) {
      const t = i / N;
      low += (next() - low) * (0.08 + bright * (1 - t) * 0.8);
      out[i] = low * Math.exp(-6.9 * t) * Math.min(1, i / (rate * 0.008));
    }
    return level(out, 0.5);
  });
}

/** Packs sound as a WAV file: 16-bit, one channel or two. */
export function wav(channels, rate = RATE) {
  const N = channels[0].length;
  const out = new DataView(new ArrayBuffer(44 + N * channels.length * 2));
  const text = (at, s) => [...s].forEach((c, i) => out.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF');
  out.setUint32(4, 36 + N * channels.length * 2, true);
  text(8, 'WAVEfmt ');
  out.setUint32(16, 16, true);
  out.setUint16(20, 1, true);
  out.setUint16(22, channels.length, true);
  out.setUint32(24, rate, true);
  out.setUint32(28, rate * channels.length * 2, true);
  out.setUint16(32, channels.length * 2, true);
  out.setUint16(34, 16, true);
  text(36, 'data');
  out.setUint32(40, N * channels.length * 2, true);
  for (let i = 0; i < N; i++) channels.forEach((c, k) => out.setInt16(44 + (i * channels.length + k) * 2, Math.max(-1, Math.min(1, c[i])) * 32767, true));
  return new Uint8Array(out.buffer);
}

/** Loudness, main pitch and length of a sound, so that something without ears can judge it. */
export function describeSound(data, rate = RATE) {
  let peak = 0;
  let sum = 0;
  for (const v of data) {
    peak = Math.max(peak, Math.abs(v));
    sum += v * v;
  }
  let end = data.length;
  while (end > 1 && Math.abs(data[end - 1]) < peak * 0.03) end--;
  // The strongest pitch, found by trying each one on a slice near the start.
  const n = Math.min(8192, data.length);
  let [best, main] = [0, 0];
  let [low, all] = [0, 0];
  for (let f = 40; f < Math.min(12000, rate / 2); f *= 1.0293) {
    const c = 2 * Math.cos((TAU * f) / rate);
    let [a, b] = [0, 0];
    for (let i = 0; i < n; i++) [a, b] = [data[i] * (0.5 + 0.5 * Math.cos((Math.PI * i) / n)) + c * a - b, a];
    const power = a * a + b * b - c * a * b;
    all += power;
    low += power * Math.log2(f);
    if (power > best) [best, main] = [power, f];
  }
  return { seconds: Number((end / rate).toFixed(3)), peak: Number(peak.toFixed(3)), loudness: Number(Math.sqrt(sum / Math.max(1, data.length)).toFixed(4)), pitch: Math.round(main), brightness: Math.round(2 ** (low / Math.max(1e-12, all))) };
}
