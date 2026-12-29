// Maths that gives the same bits everywhere.
//
// JavaScript only promises exact results for + - * / on doubles. Math.sin and friends may
// differ between engines, which would slowly pull two copies of a game apart. These versions
// use only basic arithmetic. The coefficients are the published fdlibm ones
// (Copyright (C) 1993 by Sun Microsystems, Inc. Permission to use, copy, modify, and
// distribute this software is freely granted, provided that this notice is preserved).

const PIO2_HI = 1.5707963267341256;
const PIO2_LO = 6.077100506506192e-11;

function kernelSin(x) {
  const z = x * x;
  const r = 8.33333333332248946124e-3 + z * (-1.98412698298579493134e-4 + z * (2.75573137070700676789e-6
    + z * (-2.50507602534068634195e-8 + z * 1.58969099521155010221e-10)));
  return x + z * x * (-1.66666666666666324348e-1 + z * r);
}

function kernelCos(x) {
  const z = x * x;
  const r = z * (4.16666666666666019037e-2 + z * (-1.38888888888741095749e-3 + z * (2.48015872894767294178e-5
    + z * (-2.75573143513906633035e-7 + z * (2.08757232129817482790e-9 + z * -1.13596475577881948265e-11)))));
  return 1 - (0.5 * z - z * r);
}

function quarter(x, shift) {
  if (!Number.isFinite(x)) return NaN;
  const n = Math.floor(x / (PIO2_HI + PIO2_LO) + 0.5);
  const r = x - n * PIO2_HI - n * PIO2_LO;
  const q = (((n + shift) % 4) + 4) % 4;
  if (q === 0) return kernelSin(r);
  if (q === 1) return kernelCos(r);
  return q === 2 ? -kernelSin(r) : -kernelCos(r);
}

export const sin = (x) => quarter(x, 0);
export const cos = (x) => quarter(x, 1);
export const tan = (x) => sin(x) / cos(x);

const AT = [
  3.33333333333329318027e-1, -1.99999999998764832476e-1, 1.42857142725034663711e-1, -1.11111104054623557880e-1,
  9.09088713343650656196e-2, -7.69187620504482999495e-2, 6.66107313738753120669e-2, -5.83357013379057348645e-2,
  4.97687799461593236017e-2, -3.65315727442169155270e-2, 1.62858201153657823623e-2,
];

function atan(x) {
  if (x < 0) return -atan(-x);
  if (x > 1e18) return Math.PI / 2;
  let base = 0;
  let t = x;
  if (x >= 2.4375) [base, t] = [Math.PI / 2, -1 / x];
  else if (x >= 1.1875) [base, t] = [0.982793723247329, (x - 1.5) / (1 + 1.5 * x)];
  else if (x >= 0.6875) [base, t] = [Math.PI / 4, (x - 1) / (x + 1)];
  else if (x >= 0.4375) [base, t] = [0.4636476090008061, (2 * x - 1) / (2 + x)];
  const z = t * t;
  let s = 0;
  for (let i = AT.length - 1; i >= 0; i--) s = AT[i] + z * s;
  return base + (t - t * z * s);
}

export function atan2(y, x) {
  if (Number.isNaN(x) || Number.isNaN(y)) return NaN;
  if (x > 0) return atan(y / x);
  if (x < 0) return y >= 0 ? atan(y / x) + Math.PI : atan(y / x) - Math.PI;
  if (y > 0) return Math.PI / 2;
  return y < 0 ? -Math.PI / 2 : 0;
}

export const abs = (x) => (x < 0 ? -x : x);
export const min = (a, b) => (b < a ? b : a);
export const max = (a, b) => (b > a ? b : a);
export const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);
export const sign = (x) => (x > 0 ? 1 : x < 0 ? -1 : 0);
export const floor = Math.floor;
export const ceil = Math.ceil;
export const round = (x) => Math.floor(x + 0.5);
export const sqrt = Math.sqrt;
export const mod = (a, b) => a - Math.floor(a / b) * b;

export function power(x, n) {
  let out = 1;
  for (let i = 0; i < abs(n); i++) out *= x;
  return n < 0 ? 1 / out : out;
}

const LN2_HI = 6.93147180369123816490e-1;
const LN2_LO = 1.90821492927058770002e-10;

export function exp(x) {
  if (Number.isNaN(x)) return NaN;
  if (x > 709.78) return Infinity;
  if (x < -745.13) return 0;
  const k = Math.floor(x / (LN2_HI + LN2_LO) + 0.5);
  const hi = x - k * LN2_HI;
  const lo = k * LN2_LO;
  const r = hi - lo;
  const t = r * r;
  const c = r - t * (1.66666666666666019037e-1 + t * (-2.77777777770155933842e-3 + t * (6.61375632143793436117e-5
    + t * (-1.65339022054652515390e-6 + t * 4.13813679705723846039e-8))));
  let y = 1 - (lo - (r * c) / (2 - c) - hi);
  // Multiplying by two is exact, so this loop gives the same bits everywhere.
  for (let i = k; i > 0; i--) y *= 2;
  for (let i = k; i < 0; i++) y /= 2;
  return y;
}

export function log(x) {
  if (x < 0 || Number.isNaN(x)) return NaN;
  if (x === 0) return -Infinity;
  if (x === Infinity) return Infinity;
  let k = 0;
  let m = x;
  while (m >= 1.4142135623730951) [m, k] = [m / 2, k + 1];
  while (m < 0.7071067811865476) [m, k] = [m * 2, k - 1];
  const f = m - 1;
  const s = f / (2 + f);
  const z = s * s;
  const r = z * (6.666666666666735130e-1 + z * (3.999999999940941908e-1 + z * (2.857142874366239149e-1
    + z * (2.222219843214978396e-1 + z * (1.818357216161805012e-1 + z * (1.531383769920937332e-1 + z * 1.479819860511658591e-1))))));
  const half = 0.5 * f * f;
  return k * LN2_HI - ((half - (s * (half + r) + k * LN2_LO)) - f);
}

export function pow(x, y) {
  if (y === 0) return 1;
  if (x === 0) return y > 0 ? 0 : Infinity;
  return exp(y * log(x));
}

export const asin = (x) => atan2(x, sqrt(1 - x * x));
export const acos = (x) => atan2(sqrt(1 - x * x), x);

/** Moves a value towards a target by at most `most`. */
export function approach(value, target, most) {
  if (Array.isArray(value)) {
    const gap = sub(target, value);
    const size = length(gap);
    return size <= most || size === 0 ? target : add(value, scale(gap, most / size));
  }
  const gap = target - value;
  if (abs(gap) <= most) return target;
  return gap > 0 ? value + most : value - most;
}

/** Mountain chains seen from above: 1 along sharp crests, falling to about 0 between them. */
export const ridges = (x, y, z = 0) => {
  const n = noise(x, y, z);
  return Math.max(0, 1 - 1.7 * Math.sqrt(n * n + 0.003));
};
export const ease = (t) => {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
};

const hash3 = (x, y, z) => {
  let h = Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1) ^ Math.imul(z, 0x1b873593);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return (h ^ (h >>> 15)) >>> 0;
};
const slope = (h, x, y, z) => {
  const c = h & 15;
  const u = c < 8 ? x : y;
  const v = c < 4 ? y : c === 12 || c === 14 ? x : z;
  return ((c & 1) === 0 ? u : -u) + ((c & 2) === 0 ? v : -v);
};

/** Smooth random hills between about -1 and 1 (Perlin noise). */
export function noise(x, y = 0, z = 0) {
  const [i, j, k] = [Math.floor(x), Math.floor(y), Math.floor(z)];
  const [a, b, c] = [x - i, y - j, z - k];
  const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
  const [u, v, w] = [fade(a), fade(b), fade(c)];
  const at = (dx, dy, dz) => slope(hash3(i + dx, j + dy, k + dz), a - dx, b - dy, c - dz);
  const mix = (p, q, t) => p + (q - p) * t;
  return mix(
    mix(mix(at(0, 0, 0), at(1, 0, 0), u), mix(at(0, 1, 0), at(1, 1, 0), u), v),
    mix(mix(at(0, 0, 1), at(1, 0, 1), u), mix(at(0, 1, 1), at(1, 1, 1), u), v),
    w,
  );
}

// Vectors are plain arrays that are never changed in place.
export const vec2 = (x, y) => [x, y];
export const vec3 = (x, y, z) => [x, y, z];
export const add = (a, b) => (a.length === 2 ? [a[0] + b[0], a[1] + b[1]] : [a[0] + b[0], a[1] + b[1], a[2] + b[2]]);
export const sub = (a, b) => (a.length === 2 ? [a[0] - b[0], a[1] - b[1]] : [a[0] - b[0], a[1] - b[1], a[2] - b[2]]);
export const scale = (a, n) => (a.length === 2 ? [a[0] * n, a[1] * n] : [a[0] * n, a[1] * n, a[2] * n]);
export const shrink = (a, n) => (a.length === 2 ? [a[0] / n, a[1] / n] : [a[0] / n, a[1] / n, a[2] / n]);
export const part = (a, i, v) => a.map((old, j) => (i === j ? v : old));
export const dot = (a, b) => (a.length === 2 ? a[0] * b[0] + a[1] * b[1] : a[0] * b[0] + a[1] * b[1] + a[2] * b[2]);
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const length = (a) => sqrt(dot(a, a));
export const normalize = (a) => {
  const size = length(a);
  return size === 0 ? a : shrink(a, size);
};
export const distance = (a, b) => length(sub(a, b));

// Rotations are quaternions [x, y, z, w]. Forward is -z, right is +x and up is +y.
export const STILL = [0, 0, 0, 1];
export const unit4 = (q) => {
  const size = sqrt(q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3]);
  return size === 0 ? STILL : [q[0] / size, q[1] / size, q[2] / size, q[3] / size];
};
export const about = (axis, angle) => {
  const n = normalize(axis);
  const s = sin(angle / 2);
  return [n[0] * s, n[1] * s, n[2] * s, cos(angle / 2)];
};
export const yaw = (angle) => [0, sin(angle / 2), 0, cos(angle / 2)];
export const pitch = (angle) => [sin(angle / 2), 0, 0, cos(angle / 2)];
export const roll = (angle) => [0, 0, sin(angle / 2), cos(angle / 2)];
export const join = (a, b) => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
export const inverse = (q) => [-q[0], -q[1], -q[2], q[3]];
export const rotate = (q, v) => {
  const [x, y, z, w] = q;
  const tx = 2 * (y * v[2] - z * v[1]);
  const ty = 2 * (z * v[0] - x * v[2]);
  const tz = 2 * (x * v[1] - y * v[0]);
  return [v[0] + w * tx + y * tz - z * ty, v[1] + w * ty + z * tx - x * tz, v[2] + w * tz + x * ty - y * tx];
};
export const forward = (q) => rotate(q, [0, 0, -1]);
export const rightward = (q) => rotate(q, [1, 0, 0]);
export const upward = (q) => rotate(q, [0, 1, 0]);

/** The rotation that faces along `direction` while staying as upright as it can. */
export function look_along(direction) {
  const f = normalize(direction);
  if (f[0] === 0 && f[1] === 0 && f[2] === 0) return STILL;
  let r = cross(f, [0, 1, 0]);
  if (dot(r, r) < 1e-12) r = [1, 0, 0];
  r = normalize(r);
  const u = cross(r, f);
  // Columns are right, up and backwards.
  const [a, b, c] = [r, u, [-f[0], -f[1], -f[2]]];
  const trace = a[0] + b[1] + c[2];
  if (trace > 0) {
    const s = sqrt(trace + 1) * 2;
    return unit4([(b[2] - c[1]) / s, (c[0] - a[2]) / s, (a[1] - b[0]) / s, s / 4]);
  }
  if (a[0] > b[1] && a[0] > c[2]) {
    const s = sqrt(1 + a[0] - b[1] - c[2]) * 2;
    return unit4([s / 4, (b[0] + a[1]) / s, (c[0] + a[2]) / s, (b[2] - c[1]) / s]);
  }
  if (b[1] > c[2]) {
    const s = sqrt(1 + b[1] - a[0] - c[2]) * 2;
    return unit4([(b[0] + a[1]) / s, s / 4, (c[1] + b[2]) / s, (c[0] - a[2]) / s]);
  }
  const s = sqrt(1 + c[2] - a[0] - b[1]) * 2;
  return unit4([(c[0] + a[2]) / s, (c[1] + b[2]) / s, s / 4, (a[1] - b[0]) / s]);
}

function blend4(a, b, t) {
  const d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  const e = d < 0 ? b.map((v) => -v) : b;
  const c = min(abs(d), 1);
  if (c > 0.9995) return unit4(a.map((v, i) => v + (e[i] - v) * t));
  const angle = acos(c);
  const s = sin(angle);
  const p = sin((1 - t) * angle) / s;
  const q = sin(t * angle) / s;
  return unit4(a.map((v, i) => v * p + e[i] * q));
}

// Colours are "#rrggbb" text.
const channel = (c, i) => parseInt(c.slice(1 + i * 2, 3 + i * 2), 16);
const pair = (v) => Math.floor(clamp(v, 0, 255) + 0.5).toString(16).padStart(2, '0');
export const rgb = (r, g, b) => `#${pair(r * 255)}${pair(g * 255)}${pair(b * 255)}`;
export const colour_number = (c) => (c.length === 7 ? parseInt(c.slice(1), 16) : -1);

export const lerp = (a, b, t) => {
  if (typeof a === 'string') return `#${[0, 1, 2].map((i) => pair(channel(a, i) + (channel(b, i) - channel(a, i)) * t)).join('')}`;
  if (!Array.isArray(a)) return a + (b - a) * t;
  return a.length === 4 ? blend4(a, b, t) : add(a, scale(sub(b, a), t));
};
