// The sky, worked out from how air, dust and ozone scatter sunlight. Light is measured in
// kilolux, so a clear noon sun comes out near the real 100. The method follows Bruneton and
// Hillaire: a table for how much light gets through, one for light that bounces more than once.

const { exp, sqrt, max, min, cos, sin, PI, abs, floor } = Math;

const GROUND = 6360e3;
const TOP = 6460e3;
const SUN = 128; // klx above the air
const RAYLEIGH = [5.802e-6, 13.558e-6, 33.1e-6];
const MIE = 3.996e-6;
const MIE_LOST = 0.44e-6;
const OZONE = [0.65e-6, 1.881e-6, 0.085e-6];
const SUN_TINT = [1.0, 0.96, 0.9];
const TW = 96;
const TH = 32;
const MS = 14;
export const SKY_W = 128;
export const SKY_H = 128;

const clamp01 = (x) => min(1, max(0, x));

function air(h, haze) {
  const r = exp(-h / 8000);
  const m = exp(-h / 1200) * haze;
  const o = max(0, 1 - abs(h - 25000) / 15000);
  return { r, m, o };
}
const lost = (a, c) => RAYLEIGH[c] * a.r + (MIE + MIE_LOST) * a.m + OZONE[c] * a.o;
/** Distance from radius r, going at angle mu to straight up, to the edge of a sphere. */
const reach = (r, mu, R) => {
  const q = r * r * (mu * mu - 1) + R * R;
  return q < 0 ? -1 : -r * mu + sqrt(q);
};
const hitsGround = (r, mu) => mu < 0 && r * r * (mu * mu - 1) + GROUND * GROUND >= 0;

/** Tables for one haze level. */
function makeAir(haze) {
  const through = new Float32Array(TW * TH * 3);
  for (let j = 0; j < TH; j++) {
    const r = GROUND + 10 + (TOP - GROUND - 20) * (j / (TH - 1)) ** 2;
    for (let i = 0; i < TW; i++) {
      const s = (i / (TW - 1)) * 2 - 1;
      const mu = s * abs(s);
      const far = reach(r, mu, TOP);
      const n = 40;
      const sum = [0, 0, 0];
      for (let k = 0; k < n; k++) {
        const t = ((k + 0.5) / n) * far;
        const h = sqrt(r * r + t * t + 2 * r * t * mu) - GROUND;
        const a = air(max(0, h), haze);
        for (let c = 0; c < 3; c++) sum[c] += lost(a, c) * (far / n);
      }
      for (let c = 0; c < 3; c++) through[(j * TW + i) * 3 + c] = hitsGround(r, mu) ? 0 : exp(-sum[c]);
    }
  }
  const light = (r, mu, out) => {
    const y = sqrt(clamp01((r - GROUND - 10) / (TOP - GROUND - 20))) * (TH - 1);
    const x = ((mu < 0 ? -sqrt(-mu) : sqrt(mu)) * 0.5 + 0.5) * (TW - 1);
    const [i, j] = [min(TW - 2, floor(x)), min(TH - 2, floor(y))];
    const [a, b] = [x - i, y - j];
    for (let c = 0; c < 3; c++) {
      const p = (j * TW + i) * 3 + c;
      out[c] = (through[p] * (1 - a) + through[p + 3] * a) * (1 - b) + (through[p + TW * 3] * (1 - a) + through[p + TW * 3 + 3] * a) * b;
    }
    return out;
  };
  // Light that has bounced around more than once, by height and sun angle.
  const more = new Float32Array(MS * MS * 3);
  const t3 = [0, 0, 0];
  for (let j = 0; j < MS; j++) {
    const r = GROUND + 200 + (TOP - GROUND - 400) * (j / (MS - 1)) ** 2;
    for (let i = 0; i < MS; i++) {
      const sunMu = (i / (MS - 1)) * 1.2 - 0.2;
      const second = [0, 0, 0];
      const pass = [0, 0, 0];
      const N = 6;
      for (let a = 0; a < N * N; a++) {
        const mu = 1 - (2 * (floor(a / N) + 0.5)) / N;
        const phi = (2 * PI * ((a % N) + 0.5)) / N;
        const flat = sqrt(1 - mu * mu);
        const nu = mu * sunMu + flat * sqrt(max(0, 1 - sunMu * sunMu)) * cos(phi);
        const down = hitsGround(r, mu);
        const far = down ? -r * mu - sqrt(max(0, r * r * (mu * mu - 1) + GROUND * GROUND)) : reach(r, mu, TOP);
        const n = 14;
        const T = [1, 1, 1];
        for (let k = 0; k < n; k++) {
          const t = ((k + 0.5) / n) * far;
          const q = sqrt(r * r + t * t + 2 * r * t * mu);
          const mus = (r * sunMu + t * nu) / q;
          const x = air(max(0, q - GROUND), haze);
          light(q, mus, t3);
          for (let c = 0; c < 3; c++) {
            const s = RAYLEIGH[c] * x.r + MIE * x.m;
            const e = exp(-lost(x, c) * (far / n));
            const got = lost(x, c) > 0 ? (T[c] * (1 - e)) / lost(x, c) : 0;
            second[c] += (got * s * t3[c]) / (4 * PI) / (N * N);
            pass[c] += (got * s) / (N * N);
            T[c] *= e;
          }
        }
        if (down) {
          light(GROUND + 20, max(0, sunMu), t3);
          for (let c = 0; c < 3; c++) second[c] += (T[c] * t3[c] * max(0, sunMu) * 0.25) / PI / (N * N);
        }
      }
      for (let c = 0; c < 3; c++) more[(j * MS + i) * 3 + c] = second[c] / (1 - min(0.95, pass[c]));
    }
  }
  const again = (r, mu, out) => {
    const y = sqrt(clamp01((r - GROUND - 200) / (TOP - GROUND - 400))) * (MS - 1);
    const x = clamp01((mu + 0.2) / 1.2) * (MS - 1);
    const [i, j] = [min(MS - 2, floor(x)), min(MS - 2, floor(y))];
    const [a, b] = [x - i, y - j];
    for (let c = 0; c < 3; c++) {
      const p = (j * MS + i) * 3 + c;
      out[c] = (more[p] * (1 - a) + more[p + 3] * a) * (1 - b) + (more[p + MS * 3] * (1 - a) + more[p + MS * 3 + 3] * a) * b;
    }
    return out;
  };
  return { light, again };
}

const airs = new Map();
const airFor = (haze) => {
  const key = Math.round(haze * 4) / 4;
  if (!airs.has(key)) airs.set(key, makeAir(key));
  return airs.get(key);
};

/** Direction towards the sun. Bearing 0 is north (-z), and it goes clockwise seen from above. */
export const sunDirection = (height, bearing) => [cos(height) * sin(bearing), sin(height), -cos(height) * cos(bearing)];

/**
 * The clear sky for one sun height: a table of radiance by angle from the sun and height.
 * Rows run from straight down to straight up, closer together near the horizon.
 */
export function makeSky({ height, haze = 1.5, ground = [0.2, 0.2, 0.18] }) {
  const { light, again } = airFor(max(0.25, min(20, haze)));
  const h = max(0.25, min(20, haze));
  const r0 = GROUND + 60;
  const mus = sin(height);
  const flatSun = cos(height);
  const table = new Float32Array(SKY_W * SKY_H * 3);
  const [a3, b3] = [[0, 0, 0], [0, 0, 0]];
  light(r0, mus, a3);
  const sun = a3.map((v, c) => v * SUN * SUN_TINT[c] * clamp01((mus + 0.02) / 0.03));
  const g = 0.8;
  for (let j = 0; j < SKY_H; j++) {
    const v = ((j + 0.5) / SKY_H) * 2 - 1;
    const el = Math.sign(v) * v * v * (PI / 2);
    const mu = sin(el);
    const flat = cos(el);
    const down = hitsGround(r0, mu);
    const far = down ? -r0 * mu - sqrt(max(0, r0 * r0 * (mu * mu - 1) + GROUND * GROUND)) : reach(r0, mu, TOP);
    for (let i = 0; i < SKY_W; i++) {
      const phi = ((i + 0.5) / SKY_W) * PI;
      const nu = min(1, max(-1, mu * mus + flat * flatSun * cos(phi)));
      const pr = (3 / (16 * PI)) * (1 + nu * nu);
      const pm = ((3 / (8 * PI)) * ((1 - g * g) * (1 + nu * nu))) / ((2 + g * g) * (1 + g * g - 2 * g * nu) ** 1.5);
      const T = [1, 1, 1];
      const L = [0, 0, 0];
      const n = 26;
      let before = 0;
      for (let k = 0; k < n; k++) {
        const end = far * ((k + 1) / n) ** 2; // short steps nearby, where the air is thick
        const len = end - before;
        const t = before + len * 0.5;
        before = end;
        const q = sqrt(r0 * r0 + t * t + 2 * r0 * t * mu);
        const s = (r0 * mus + t * nu) / q;
        const x = air(max(0, q - GROUND), h);
        light(q, s, a3);
        again(q, s, b3);
        for (let c = 0; c < 3; c++) {
          const sr = RAYLEIGH[c] * x.r;
          const sm = MIE * x.m;
          const ext = lost(x, c);
          const e = exp(-ext * len);
          const source = (sr * pr + sm * pm) * a3[c] + (sr + sm) * b3[c];
          L[c] += ext > 0 ? (T[c] * source * (1 - e)) / ext : 0;
          T[c] *= e;
        }
      }
      if (down) {
        light(GROUND + 20, mus, a3);
        for (let c = 0; c < 3; c++) L[c] += (T[c] * ground[c] * (a3[c] * max(0, mus) + 0.12 * a3[c])) / PI;
      }
      const p = (j * SKY_W + i) * 3;
      for (let c = 0; c < 3; c++) table[p + c] = L[c] * SUN * SUN_TINT[c] + NIGHT[c];
    }
  }
  return { table, sun, height };
}
const NIGHT = [1.2e-6, 1.8e-6, 3.2e-6]; // starlight and airglow

/** Moonlight takes over when the sun is down. */
export function mainLight(height, bearing, sun) {
  if (height > -0.04) return { direction: sunDirection(max(height, 0.004), bearing), color: sun, moon: false };
  return { direction: sunDirection(0.75, bearing + PI * 0.8), color: [0.00022, 0.00026, 0.00034], moon: true };
}

/** Looks up the clear sky in any direction. */
export function skyAt(sky, bearing, d, out) {
  const el = Math.asin(max(-1, min(1, d[1])));
  const v = (Math.sign(el) * sqrt(abs(el) / (PI / 2)) * 0.5 + 0.5) * SKY_H - 0.5;
  const flat = sqrt(d[0] * d[0] + d[2] * d[2]);
  const c = flat < 1e-6 ? 1 : (d[0] * sin(bearing) - d[2] * cos(bearing)) / flat;
  const u = (Math.acos(max(-1, min(1, c))) / PI) * SKY_W - 0.5;
  const [i, j] = [max(0, min(SKY_W - 2, floor(u))), max(0, min(SKY_H - 2, floor(v)))];
  const [a, b] = [clamp01(u - i), clamp01(v - j)];
  const { table: t } = sky;
  for (let k = 0; k < 3; k++) {
    const p = (j * SKY_W + i) * 3 + k;
    out[k] = (t[p] * (1 - a) + t[p + 3] * a) * (1 - b) + (t[p + SKY_W * 3] * (1 - a) + t[p + SKY_W * 3 + 3] * a) * b;
  }
  return out;
}

/** Colour of something glowing at a temperature, with a brightness of about 1. */
export function warmth(kelvin) {
  const t = max(1000, min(12000, kelvin)) / 100;
  const r = t <= 66 ? 1 : 1.292936 * (t - 60) ** -0.1332047592;
  const g = t <= 66 ? 0.3900815788 * Math.log(t) - 0.6318414438 : 1.129890861 * (t - 60) ** -0.0755148492;
  const b = t >= 66 ? 1 : t <= 19 ? 0 : 0.5432067891 * Math.log(t - 10) - 1.1962540891;
  const linear = [r, g, b].map((v) => clamp01(v) ** 2.2);
  const y = linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
  return linear.map((v) => v / y);
}

// --- clouds -----------------------------------------------------------------------------

export const PUFF = 48;
let puffs = null;
/** A small block of lumpy noise that repeats in every direction; clouds are built from copies of it. */
export function cloudBlock() {
  if (puffs) return puffs;
  puffs = new Uint8Array(PUFF ** 3);
  const rnd = (x, y, z, s) => {
    let h = Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1) ^ Math.imul(z, 0x1b873593) ^ Math.imul(s, 0x9e3779b1);
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
    h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
    return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
  };
  const worley = (x, y, z, n, s) => {
    const [i, j, k] = [floor(x * n), floor(y * n), floor(z * n)];
    let near = 9;
    for (let a = -1; a <= 1; a++) {
      for (let b = -1; b <= 1; b++) {
        for (let c = -1; c <= 1; c++) {
          const [p, q, r] = [(i + a + n) % n, (j + b + n) % n, (k + c + n) % n];
          const dx = i + a + rnd(p, q, r, s) - x * n;
          const dy = j + b + rnd(p, q, r, s + 1) - y * n;
          const dz = k + c + rnd(p, q, r, s + 2) - z * n;
          near = min(near, dx * dx + dy * dy + dz * dz);
        }
      }
    }
    return 1 - min(1, sqrt(near));
  };
  for (let z = 0; z < PUFF; z++) {
    for (let y = 0; y < PUFF; y++) {
      for (let x = 0; x < PUFF; x++) {
        const [u, v, w] = [(x + 0.5) / PUFF, (y + 0.5) / PUFF, (z + 0.5) / PUFF];
        puffs[(z * PUFF + y) * PUFF + x] = 255 * clamp01(worley(u, v, w, 3, 1) * 0.55 + worley(u, v, w, 6, 5) * 0.28 + worley(u, v, w, 12, 9) * 0.17);
      }
    }
  }
  return puffs;
}

/** The cloud block, read smoothly at any place. */
export function puffAt(x, y, z) {
  const b = cloudBlock();
  const f = (v) => (v - floor(v)) * PUFF;
  const [u, v, w] = [f(x), f(y), f(z)];
  const [i, j, k] = [floor(u), floor(v), floor(w)];
  const [a, c, d] = [u - i, v - j, w - k];
  const at = (p, q, r) => b[(((k + r) % PUFF) * PUFF + ((j + q) % PUFF)) * PUFF + ((i + p) % PUFF)];
  const m = (p, q, t) => p + (q - p) * t;
  return m(m(m(at(0, 0, 0), at(1, 0, 0), a), m(at(0, 1, 0), at(1, 1, 0), a), c), m(m(at(0, 0, 1), at(1, 0, 1), a), m(at(0, 1, 1), at(1, 1, 1), a), c), d) / 255;
}

/**
 * How much cloud there is at a place, from 0 to 1. The live picture does the same sums on the
 * graphics card (see CLOUDS in shaders.js).
 */
export function cloudAt([x, y, z], cover, storm, drift, fine, stride = 0) {
  const mix = (a, b, t) => a + (b - a) * t;
  const step = (a, b, v) => {
    const t = clamp01((v - a) / (b - a));
    return t * t * (3 - 2 * t);
  };
  const [base, deep] = cloudLayer(storm);
  const h = (y - base) / deep;
  if (h < 0 || h > 1) return 0;
  const [a, c] = [x + drift[0] + 700, z + drift[1] + 300];
  const puff = (k, o = 0) => puffAt(a / k + o, y / k + o, c / k + o);
  const region = puffAt(a / 31000, 5000 / 31000, c / 31000) - 0.42;
  const n = puff(7900) * 0.66 + puff(2900, 0.3) * 0.34;
  const full = cover + region * 0.9 * (1 - cover);
  const tall = mix(0.55, 1, clamp01(full + region));
  const shape = step(0, 0.07, h) * step(tall, tall * 0.35, h);
  const d = clamp01((n * (0.62 + 0.38 * shape) - mix(0.72, 0.28, full) + 0.16 * storm) * 3.6) * shape;
  if (!fine || d <= 0) return d * 0.75;
  let e = step(0.18, 0.78, puff(1150, 0.7) * 0.5 + mix(0.5, puff(390), clamp01(1.6 - stride / 250)) * 0.3 + mix(0.5, puff(125, 0.2), clamp01(1.6 - stride / 80)) * 0.2);
  e = mix(1 - e, e, clamp01(h * 5));
  const bite = (1 - e) * 0.72 * (1 - 0.4 * d);
  return clamp01(((d - bite) / (1 - bite)) * 1.5);
}
/** How strongly the sun and the open sky light up a cloud. */
export const CLOUD_SUN = 4.4;
export const CLOUD_SKY = 0.36;
/** Where the clouds begin, and how deep they are, in metres. */
export const cloudLayer = (storm) => [1350 - 650 * storm, 1500 + 1100 * storm];
/** The clouds' share of the sun: thick weather lets little of it through. */
export const sunThrough = (cover, storm) => (1 - 0.82 * clamp01((cover - 0.55) / 0.45) ** 1.5) * (1 - 0.75 * storm);
/** How fast the clouds go by, in metres a second. */
export const cloudWind = (wind) => [6 + wind[0] * 1.6, 2 + wind[2] * 1.6];
/**
 * Under thick weather no blue reaches the eye: the light has been through cloud, which has no colour.
 * `gloom` greys the light of the clear sky, and `veil` is how much of the sky falling rain or snow leaves to be seen.
 */
export function gloom(v, storm) {
  const even = 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
  const k = 0.94 * storm;
  v[0] += (even * 0.96 - v[0]) * k;
  v[1] += (even - v[1]) * k;
  v[2] += (even * 1.07 - v[2]) * k;
  return v;
}
export const veil = (storm, up) => Math.exp((-0.3 * storm) / Math.max(up, 0.03));
export const stormOf = ({ rain, snow }) => clamp01(Math.max(rain, snow * 0.9) * 1.15);
