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

// Vectors are plain arrays that are never changed in place.
export const vec2 = (x, y) => [x, y];
export const vec3 = (x, y, z) => [x, y, z];
export const add = (a, b) => a.map((v, i) => v + b[i]);
export const sub = (a, b) => a.map((v, i) => v - b[i]);
export const scale = (a, n) => a.map((v) => v * n);
export const shrink = (a, n) => a.map((v) => v / n);
export const part = (a, i, v) => a.map((old, j) => (i === j ? v : old));
export const dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0);
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const length = (a) => sqrt(dot(a, a));
export const normalize = (a) => {
  const size = length(a);
  return size === 0 ? a : shrink(a, size);
};
export const distance = (a, b) => length(sub(a, b));
export const lerp = (a, b, t) => (Array.isArray(a) ? add(a, scale(sub(b, a), t)) : a + (b - a) * t);
