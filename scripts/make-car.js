// Builds the car in examples/: an original small grand tourer in the spirit of the 1960s. It is
// not a copy of any real car. The body is one smooth formula; windows, arches and the grille
// are cut out of it exactly, and trim follows the cuts. Run it with: node scripts/make-car.js

import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const { abs, sin, cos, PI, hypot, min, max, sqrt } = Math;
const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a) => {
  const l = hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const clamp = (x, a, b) => min(b, max(a, x));
const ease = (t) => {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
};
/** A smooth curve through points, without overshooting them. */
function curve(...points) {
  const x = points.map((p) => p[0]);
  const y = points.map((p) => p[1]);
  const d = x.slice(1).map((v, i) => (y[i + 1] - y[i]) / (v - x[i]));
  const m = x.map((_, i) => (i === 0 ? d[0] : i === x.length - 1 ? d.at(-1) : d[i - 1] * d[i] <= 0 ? 0 : (2 * d[i - 1] * d[i]) / (d[i - 1] + d[i])));
  return (t) => {
    if (t <= x[0]) return y[0];
    if (t >= x.at(-1)) return y.at(-1);
    let i = 0;
    while (t > x[i + 1]) i++;
    const h = x[i + 1] - x[i];
    const s = (t - x[i]) / h;
    return y[i] * (1 + 2 * s) * (1 - s) ** 2 + h * m[i] * s * (1 - s) ** 2 + y[i + 1] * s * s * (3 - 2 * s) + h * m[i + 1] * s * s * (s - 1);
  };
}
const join_ = (a, b, k) => {
  const h = max(0, k - abs(a - b)) / k;
  return min(a, b) - h * h * h * k * (1 / 6);
};
const meet_ = (a, b, k) => -join_(-a, -b, k);

// --- the body ------------------------------------------------------------------------------------
// x is to the side, y up, z forwards. The ground is at y = 0.

const FRONT = 1.21; // where the wheels are
const REAR = -1.21;
const TRACK = 0.665;
const WHEEL = 0.315;
const NOSE = 2.03;
const TAIL = -2.02;

const sideAt = curve([TAIL, 0.44], [-1.96, 0.56], [-1.8, 0.665], [-1.45, 0.75], [-1.0, 0.785], [-0.3, 0.775], [0.5, 0.77], [1.0, 0.765], [1.4, 0.735], [1.72, 0.655], [1.92, 0.53], [NOSE, 0.36]);
const topAt = curve([TAIL, 0.57], [-1.94, 0.68], [-1.72, 0.765], [-1.3, 0.83], [-0.7, 0.855], [0, 0.86], [0.42, 0.85], [0.9, 0.8], [1.35, 0.735], [1.7, 0.655], [1.92, 0.565], [NOSE, 0.47]);
const underAt = curve([TAIL, 0.42], [-1.94, 0.34], [-1.7, 0.255], [-1.2, 0.2], [0, 0.185], [1.2, 0.19], [1.65, 0.225], [1.9, 0.3], [NOSE, 0.4]);
const roofAt = curve([-2.0, 0.3], [-1.9, 0.62], [-1.72, 0.79], [-1.35, 0.965], [-0.95, 1.12], [-0.55, 1.215], [-0.2, 1.235], [0.05, 1.205], [0.28, 1.08], [0.5, 0.925], [0.7, 0.79], [0.9, 0.65], [1.2, 0.2]);
const cabinAt = (y) => 0.655 - 0.33 * max(0, y - 0.8) - 0.42 * max(0, y - 0.8) ** 2;

function body(p) {
  const [x, y, z] = [abs(p[0]), p[1], p[2]];
  const zz = clamp(z, TAIL, NOSE);
  const beyond = abs(z - zz);
  const [w, top, low] = [sideAt(zz), topAt(zz), underAt(zz)];
  const [c, h] = [(top + low) / 2, (top - low) / 2];
  // A little fuller above the middle than below, and pulled in towards the sills.
  const v = (y - c) / h;
  const wide = w * (1 - 0.055 * max(0, -v) ** 2 - 0.03 * max(0, v));
  const e = (abs(x / wide) ** 2.7 + abs(v) ** 2.5) ** (1 / 2.6);
  let d = (e - 1) * min(w, h) * 0.95 + beyond;
  const egg = (cx, cy, cz, rx, ry, rz) => {
    const q = hypot((x - cx) / rx, (y - cy) / ry, (z - cz) / rz);
    return (q - 1) * min(rx, ry, rz);
  };
  // Wings that rise over the wheels, and haunches behind.
  d = join_(d, egg(0.572, 0.515, 1.2, 0.205, 0.3, 0.84), 0.2);
  d = join_(d, egg(0.6, 0.52, -1.24, 0.21, 0.345, 0.82), 0.2);
  // The bonnet's long bulge.
  d = join_(d, egg(0, 0.62, 0.85, 0.2, 0.205, 0.95), 0.12);
  // The cabin.
  const roof = roofAt(z) - 0.075 * (x / 0.6) ** 2 - 0.0 * z;
  const cabin = meet_(meet_(x - cabinAt(y), (y - roof) * 0.82, 0.16), 0.55 - y, 0.05);
  d = join_(d, cabin, 0.07);
  return d;
}
const slopeOf = (f, p, e = 0.0015) => [f(add(p, [e, 0, 0])) - f(add(p, [-e, 0, 0])), f(add(p, [0, e, 0])) - f(add(p, [0, -e, 0])), f(add(p, [0, 0, e])) - f(add(p, [0, 0, -e]))].map((v) => v / (2 * e));
/** Moves a point onto the surface. */
function settle(f, p, times = 4) {
  let q = p;
  for (let i = 0; i < times; i++) {
    const g = slopeOf(f, q);
    q = add(q, g, -f(q) / max(0.05, dot(g, g)));
  }
  return q;
}

/** Turns a formula into triangles: one point in every cell the surface goes through. */
function skin(f, low, high, cell) {
  const n = [0, 1, 2].map((k) => Math.ceil((high[k] - low[k]) / cell) + 1);
  const at = (i, j, k) => (k * n[1] + j) * n[0] + i;
  const v = new Float32Array(n[0] * n[1] * n[2]);
  for (let k = 0; k < n[2]; k++) for (let j = 0; j < n[1]; j++) for (let i = 0; i < n[0]; i++) v[at(i, j, k)] = f([low[0] + i * cell, low[1] + j * cell, low[2] + k * cell]);
  const points = [];
  const ids = new Map();
  for (let k = 0; k + 1 < n[2]; k++) {
    for (let j = 0; j + 1 < n[1]; j++) {
      for (let i = 0; i + 1 < n[0]; i++) {
        const sum = [0, 0, 0];
        let hits = 0;
        for (let a = 0; a < 3; a++) {
          const [b, c] = [(a + 1) % 3, (a + 2) % 3];
          for (const s of [0, 1]) {
            for (const t of [0, 1]) {
              const o = [i, j, k];
              o[b] += s;
              o[c] += t;
              const u = o.slice();
              u[a] += 1;
              const [x, y] = [v[at(...o)], v[at(...u)]];
              if (x < 0 === y < 0) continue;
              const m = x / (x - y);
              for (let q = 0; q < 3; q++) sum[q] += o[q] + (q === a ? m : 0);
              hits++;
            }
          }
        }
        if (!hits) continue;
        ids.set(at(i, j, k), points.length);
        points.push(settle(f, [0, 1, 2].map((q) => low[q] + (sum[q] / hits) * cell)));
      }
    }
  }
  const faces = [];
  for (const [key] of ids) {
    const k = Math.floor(key / (n[0] * n[1]));
    const j = Math.floor(key / n[0]) % n[1];
    const i = key % n[0];
    for (let a = 0; a < 3; a++) {
      const [b, c] = [(a + 1) % 3, (a + 2) % 3];
      const o = [i, j, k];
      if (o[b] === 0 || o[c] === 0) continue;
      const u = o.slice();
      u[a] += 1;
      const [x, y] = [v[at(...o)], v[at(...u)]];
      if (x < 0 === y < 0) continue;
      const near = [[0, 0], [-1, 0], [-1, -1], [0, -1]].map(([s, t]) => {
        const q = o.slice();
        q[b] += s;
        q[c] += t;
        return ids.get(at(...q));
      });
      if (near.includes(undefined)) continue;
      const q = x < 0 ? near : near.slice().reverse();
      // Cut each square along its shorter side.
      const long = (s, t) => hypot(...add(points[q[s]], points[q[t]], -1));
      if (long(0, 2) < long(1, 3)) faces.push([q[0], q[1], q[2]], [q[0], q[2], q[3]]);
      else faces.push([q[1], q[2], q[3]], [q[1], q[3], q[0]]);
    }
  }
  return { points, faces };
}

/** Cuts a mesh exactly where g is 0. Gives the part inside (g > 0), the part outside, and the cut. */
function cut(mesh, g, f) {
  const points = mesh.points.slice();
  const value = points.map(g);
  const made = new Map();
  const edge = (a, b) => {
    const key = a < b ? a * 1e6 + b : b * 1e6 + a;
    if (!made.has(key)) {
      let [lo, hi] = value[a] > 0 ? [points[b], points[a]] : [points[a], points[b]];
      for (let i = 0; i < 18; i++) {
        const mid = add(lo, add(hi, lo, -1), 0.5);
        if (g(mid) > 0) hi = mid;
        else lo = mid;
      }
      made.set(key, points.push(f ? settle(f, hi, 2) : hi) - 1);
    }
    return made.get(key);
  };
  const inside = [];
  const outside = [];
  const seam = [];
  for (const t of mesh.faces) {
    const s = t.map((i) => value[i] > 0);
    const n = s.filter(Boolean).length;
    if (n === 3) inside.push(t);
    else if (n === 0) outside.push(t);
    else {
      const odd = s.findIndex((v) => v === (n === 1));
      const [a, b, c] = [t[odd], t[(odd + 1) % 3], t[(odd + 2) % 3]];
      const [ab, ca] = [edge(a, b), edge(c, a)];
      (n === 1 ? inside : outside).push([a, ab, ca]);
      (n === 1 ? outside : inside).push([ab, b, c], [ab, c, ca]);
      seam.push([points[ab], points[ca]]);
    }
  }
  return [{ points, faces: inside }, { points, faces: outside }, seam];
}

// --- small solid pieces ------------------------------------------------------------------------------

const parts = new Map(); // by material
function put(name, points, normals, faces) {
  if (!parts.has(name)) parts.set(name, { points: [], normals: [], faces: [] });
  const p = parts.get(name);
  const base = p.points.length;
  for (const q of points) p.points.push(q);
  for (const q of normals) p.normals.push(q);
  for (const t of faces) p.faces.push(t.map((i) => i + base));
}
/** Adds a mesh with only the corners it uses, and directions from the formula it lies on. */
function putSkin(name, mesh, f, lift = 0, inward = false) {
  const used = new Map();
  const [points, normals] = [[], []];
  const faces = mesh.faces.map((t) => t.map((i) => {
    if (!used.has(i)) {
      const n = unit(slopeOf(f, mesh.points[i]));
      used.set(i, points.push(add(mesh.points[i], n, lift)) - 1);
      normals.push(inward ? n.map((v) => -v) : n);
    }
    return used.get(i);
  }));
  put(name, points, normals, inward ? faces.map(([a, b, c]) => [a, c, b]) : faces);
}
/** A pipe along points, round or flattened. */
function pipe(name, path, r, { sides = 6, flat = 1, up = [0, 1, 0], closed = false } = {}) {
  const [points, normals, faces] = [[], [], []];
  const n = path.length;
  path.forEach((p, i) => {
    const d = unit(add(path[closed ? (i + 1) % n : min(i + 1, n - 1)], path[closed ? (i + n - 1) % n : max(i - 1, 0)], -1));
    const a = unit(cross(d, abs(dot(d, up)) > 0.95 ? [1, 0, 0] : up));
    const b = cross(a, d);
    for (let k = 0; k < sides; k++) {
      const t = (k / sides) * 2 * PI;
      points.push(add(add(p, a, cos(t) * r), b, sin(t) * r * flat));
      normals.push(unit(add([a[0] * cos(t), a[1] * cos(t), a[2] * cos(t)], b, sin(t) / flat)));
    }
  });
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    for (let k = 0; k < sides; k++) {
      const [a, b, c, d] = [i * sides + k, i * sides + ((k + 1) % sides), ((i + 1) % n) * sides + k, ((i + 1) % n) * sides + ((k + 1) % sides)];
      faces.push([a, b, c], [b, d, c]);
    }
  }
  if (!closed) {
    for (const [i, turn] of [[0, 1], [n - 1, -1]]) {
      const middle = points.push(path[i]) - 1;
      const d = unit(add(path[i], path[i === 0 ? 1 : n - 2], -1));
      normals.push(d);
      const ring = Array.from({ length: sides }, (_, k) => {
        normals.push(d);
        return points.push(points[i * sides + k]) - 1;
      });
      for (let k = 0; k < sides; k++) faces.push(turn > 0 ? [middle, ring[(k + 1) % sides], ring[k]] : [middle, ring[k], ring[(k + 1) % sides]]);
    }
  }
  // The rings turn the other way when the frame is left-handed.
  put(name, points, normals, right(points, normals, faces));
}
const right = (points, normals, faces) => faces.map(([a, b, c]) => {
  const n = cross(add(points[b], points[a], -1), add(points[c], points[a], -1));
  return dot(n, add(add(normals[a], normals[b]), normals[c])) < 0 ? [a, c, b] : [a, b, c];
});
/** Joins loose pieces of a seam into lines. */
function chain(seam) {
  const key = (p) => p.map((v) => Math.round(v * 5000)).join();
  const ends = new Map();
  seam.forEach((s, i) => s.forEach((p) => ends.set(key(p), [...(ends.get(key(p)) ?? []), i])));
  const done = new Set();
  const lines = [];
  seam.forEach((s, i) => {
    if (done.has(i)) return;
    done.add(i);
    const line = s.slice();
    for (const atEnd of [true, false]) {
      for (;;) {
        const tip = atEnd ? line.at(-1) : line[0];
        const next = (ends.get(key(tip)) ?? []).find((j) => !done.has(j));
        if (next === undefined) break;
        done.add(next);
        const [a, b] = seam[next];
        const p = key(a) === key(tip) ? b : a;
        if (atEnd) line.push(p);
        else line.unshift(p);
      }
    }
    lines.push(line);
  });
  return lines.filter((l) => l.length > 3).map((l) => {
    const closed = key(l[0]) === key(l.at(-1));
    let q = closed ? l.slice(0, -1) : l;
    // Even out the points, which lie wherever the cut met the mesh.
    for (let k = 0; k < 3; k++) q = q.map((p, i) => (!closed && (i === 0 || i === q.length - 1) ? p : [0, 1, 2].map((a) => p[a] * 0.5 + (q[(i + 1) % q.length][a] + q[(i + q.length - 1) % q.length][a]) * 0.25)));
    return { line: q, closed };
  });
}
/** A round thing made by spinning an outline about an axis. */
function spin(name, at, axis, shape, sides = 32) {
  // Lenses and caps are written from the middle out, which would face them the wrong way.
  const outline = shape[0][0] < 0.001 ? shape.slice().reverse() : shape;
  const a = unit(cross(axis, abs(axis[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0]));
  const b = cross(axis, a);
  const [points, normals, faces] = [[], [], []];
  outline.forEach(([r, h], i) => {
    const p = outline[max(0, i - 1)];
    const q = outline[min(outline.length - 1, i + 1)];
    const [nr, nh] = [q[1] - p[1], -(q[0] - p[0])];
    for (let k = 0; k <= sides; k++) {
      const t = (k / sides) * 2 * PI;
      const out = add([a[0] * cos(t), a[1] * cos(t), a[2] * cos(t)], b, sin(t));
      points.push(add(add(at, axis, h), out, r));
      normals.push(unit(add([axis[0] * nh, axis[1] * nh, axis[2] * nh], out, nr)));
    }
  });
  for (let i = 0; i + 1 < outline.length; i++) {
    for (let k = 0; k < sides; k++) {
      const [p, q] = [i * (sides + 1) + k, (i + 1) * (sides + 1) + k];
      faces.push([p, p + 1, q], [p + 1, q + 1, q]);
    }
  }
  put(name, points, normals, right(points, normals, faces));
}
/** Where a line from outside first meets the body. */
function touch(from, way) {
  let p = from;
  for (let i = 0; i < 400; i++) {
    const d = body(p);
    if (d < 0.0004) return p;
    p = add(p, way, max(0.0008, d * 0.5));
  }
  return p;
}
/** Points made for even steps from a to b. */
const along = (a, b, n, make) => Array.from({ length: n + 1 }, (_, i) => make(a + ((b - a) * i) / n));
/** A soft-edged block, for seats and the like. */
const block = (c, s, r) => (p) => {
  const q = [0, 1, 2].map((i) => abs(p[i] - c[i]) - s[i] + r);
  return hypot(...q.map((v) => max(0, v))) + min(0, max(...q)) - r;
};
function solid(name, f, low, high, cell) {
  putSkin(name, skin(f, low, high, cell), f);
}

// --- putting the car together --------------------------------------------------------------------------

let shell = skin(body, [-0.92, 0.1, -2.12], [0.92, 1.32, 2.14], 0.045);
const rounded = (r, ...sides) => sides.reduce((a, b) => meet_(a, b, r) ); // smallest of several, with round corners
const inset = (...sides) => -rounded(0.09, ...sides.map((s) => -s));

// Wheel arches, with a rolled lip.
let seam;
for (const z of [FRONT, REAR]) {
  const arch = (p) => min(0.372 - hypot(p[1] - WHEEL - 0.012, p[2] - z), abs(p[0]) - 0.45);
  [, shell, seam] = cut(shell, arch, body);
  for (const { line } of chain(seam)) pipe('paint', line, 0.0085, { sides: 6 });
  for (const side of [-1, 1]) {
    // The dark inside of the arch.
    const [points, normals, faces] = [[], [], []];
    for (let i = 0; i <= 20; i++) {
      const t = -0.25 + (i / 20) * (PI + 0.5);
      for (const x of [0.4, 0.78]) {
        points.push([side * x, WHEEL + 0.012 + sin(t) * 0.375, z + cos(t) * 0.375]);
        normals.push([0, -sin(t), -cos(t)]);
      }
      if (i) faces.push([i * 2 - 2, i * 2 - 1, i * 2], [i * 2 - 1, i * 2 + 1, i * 2]);
    }
    put('dark', points, normals, right(points, normals, faces));
    const back = [[side * 0.4, 0.2, z], ...along(-0.33, PI + 0.33, 24, (t) => [side * 0.4, max(0.2, WHEEL + 0.012 + sin(t) * 0.38), z + cos(t) * 0.38])];
    const inner = back.slice(2).map((_, i) => [0, i + 1, i + 2]);
    put('dark', back, back.map(() => [side, 0, 0]), right(back, back.map(() => [side, 0, 0]), inner));
  }
}
solid('dark', block([0, 0.27, 0], [0.6, 0.04, 0.86], 0.03), [-0.66, 0.2, -0.92], [0.66, 0.34, 0.92], 0.06);

// Glass, in the shape the cabin leaves for it.
const roofHere = (p) => roofAt(p[2]) - 0.075 * (p[0] / 0.6) ** 2;
const windscreen = (p) => inset(p[1] - 0.862 - 0.02 * p[0] * p[0], 1.172 - p[1], cabinAt(p[1]) - 0.052 - abs(p[0]), p[2] - 0.02, 0.05 - (roofHere(p) - p[1]) * 0.8);
const rearScreen = (p) => inset(p[1] - 0.885, 1.145 - p[1], cabinAt(p[1]) - 0.095 - abs(p[0]), -0.6 - p[2], 0.05 - (roofHere(p) - p[1]) * 0.8);
const sideGlass = (p) => inset(p[1] - 0.868, roofAt(p[2]) - 0.088 - p[1], p[2] + 1.16, abs(p[0]) - 0.42);
const panes = [];
for (const g of [windscreen, rearScreen, sideGlass]) {
  let pane;
  [pane, shell, seam] = cut(shell, g, body);
  panes.push(pane);
  for (const { line, closed } of chain(seam)) pipe('chrome', line, 0.0068, { sides: 5, closed });
}
// The bar between door glass and quarter glass.
for (const s of [-1, 1]) {
  const line = [];
  for (let i = 0; i <= 10; i++) {
    const y = 0.868 + (roofAt(-0.66) - 0.088 - 0.868) * (i / 10);
    line.push(add(touch([s * 1.1, y, -0.62 - 0.07 * (i / 10)], [-s, 0, 0]), [s * 0.002, 0, 0]));
  }
  pipe('chrome', line, 0.0065, { sides: 6 });
}
for (const pane of panes) putSkin('glass', pane, body, -0.003);

// The mouth, with bars across it.
const mouth = (p) => (1 - hypot(p[0] / 0.31, (p[1] - 0.445) / 0.078)) * 0.078 * (p[2] > 1.5 ? 1 : -1);
let hole;
[hole, shell, seam] = cut(shell, (p) => (p[2] > 1.5 ? mouth(p) : -1), body);
for (const { line, closed } of chain(seam)) pipe('chrome', line, 0.0085, { sides: 6, closed });
putSkin('dark', hole, body, -0.055);
solid('dark', block([0, 0.46, 1.62], [0.4, 0.12, 0.2], 0.05), [-0.46, 0.3, 1.38], [0.46, 0.62, 1.86], 0.05);
for (let i = 0; i < 4; i++) {
  const y = 0.401 + i * 0.0293;
  const half = 0.31 * sqrt(max(0, 1 - ((y - 0.445) / 0.078) ** 2));
  const line = Array.from({ length: 13 }, (_, k) => {
    const x = -half + (2 * half * k) / 12;
    return add(touch([x, y, 2.4], [0, 0, -1]), [0, 0, -0.012]);
  });
  pipe('chrome', line, 0.0042, { sides: 6 });
}
putSkin('paint', shell, body);
// The inside of the shell, as seen through the glass.
putSkin('lining', { points: shell.points, faces: shell.faces.filter((t) => t.every((i) => shell.points[i][1] > 0.72 && shell.points[i][2] < 0.75 && shell.points[i][2] > -1.75)) }, body, -0.012, true);

// Gaps between panels: thin dark lines that lie on the body.
const gap = (points) => pipe('dark', points, 0.0032, { sides: 5 });
for (const s of [-1, 1]) {
  const onSide = (y, z) => touch([s * 1.1, y, z], [-s, 0, 0]);
  gap([...along(0.857, 0.36, 12, (y) => onSide(y, 0.38 + 0.03 * sin((0.857 - y) * 5))), ...along(0, 1, 5, (t) => onSide(0.36 - 0.05 * sin((t * PI) / 2), 0.4 - 0.06 * (1 - cos((t * PI) / 2)) - 0.0 * t)), ...along(0.33, -0.55, 18, (z) => onSide(0.31, z)), ...along(0, 1, 5, (t) => onSide(0.31 + 0.07 * (1 - cos((t * PI) / 2)), -0.55 - 0.09 * sin((t * PI) / 2))), ...along(0.385, 0.857, 12, (y) => onSide(y, -0.64 - 0.02 * ((y - 0.385) / 0.47)))]);
  const onTop = (x, z) => touch([s * x, 1.6, z], [0, -1, 0]);
  // Lids with rounded corners.
  const lid = (z, wide, long, n = 4) => gap(along(0, PI, 40, (a) => onTop(wide * sin(a) ** (2 / n), z - Math.sign(cos(a)) * long * abs(cos(a)) ** (2 / n))));
  lid(1.13, 0.46, 0.55);
  lid(-1.68, 0.42, 0.2);
  // Door handle, side strip, mirror and sill.
  const h = onSide(0.755, -0.5);
  pipe('chrome', [add(h, [s * 0.004, 0, 0.055]), add(h, [s * 0.02, 0, 0.042]), add(h, [s * 0.022, 0, 0]), add(h, [s * 0.02, 0, -0.045]), add(h, [s * 0.004, 0, -0.055])], 0.0075, { sides: 8 });
  pipe('chrome', along(0.8, -0.8, 24, (z) => add(onSide(0.262, z), [s * 0.002, 0, 0])), 0.009, { sides: 6 });
  const m = onTop(0.6, 0.6);
  pipe('chrome', [m, add(m, [s * 0.02, 0.05, -0.005]), add(m, [s * 0.05, 0.085, -0.01])], 0.006, { sides: 6 });
  const c = add(m, [s * 0.085, 0.105, -0.015]);
  solid('chrome', (p) => (hypot((p[0] - c[0]) / 0.066, (p[1] - c[1]) / 0.043, (p[2] - c[2] - 0.012) / 0.05) - 1) * 0.043, add(c, [-0.09, -0.07, -0.06]), add(c, [0.09, 0.07, 0.09]), 0.016);
}
// Bumpers: slim blades that follow the ends of the body, on short irons.
for (const [end, way, y, wide, long] of [[1.655, 1, 0.335, 0.735, 0.49], [-1.65, -1, 0.385, 0.75, 0.47]]) {
  const line = along(-1.3, 1.3, 44, (a) => [wide * Math.sign(a) * abs(sin(a)) ** 0.82, y + 0.012 * sin(a) ** 2, end + way * long * cos(a) ** 0.42]);
  pipe('chrome', line, 0.015, { sides: 12, flat: 2.3 });
  const front = end + way * long;
  for (const s of [-0.29, 0.29]) {
    pipe('chrome', [[s, y + 0.07, front - way * 0.012], [s, y + 0.035, front + way * 0.012], [s, y - 0.035, front + way * 0.012], [s, y - 0.05, front - way * 0.005]], 0.014, { sides: 8 });
    pipe('dark', [[s, y, front], [s, y + 0.03, front - way * 0.3]], 0.012, { sides: 6 });
  }
}
// Lamps.
for (const s of [-1, 1]) {
  const at = add(touch([s * 0.572, 0.565, 2.6], [0, 0, -1]), [0, 0.012, -0.012]);
  const axis = unit([s * 0.04, 0.02, 1]);
  spin('chrome', add(at, axis, -0.05), axis, [[0.083, 0], [0.096, 0.03], [0.099, 0.05], [0.095, 0.062], [0.088, 0.06], [0.086, 0.05]], 36);
  spin('mirror', add(at, axis, -0.05), axis, [[0.087, 0.052], [0.07, 0.022], [0.045, 0.006], [0.018, 0], [0.0001, 0]], 30);
  spin('bulb', add(at, axis, -0.03), axis, [[0.0001, 0.024], [0.01, 0.02], [0.014, 0.008], [0.012, 0]], 12);
  spin('glass', add(at, axis, 0.002), axis, [[0.0001, 0.026], [0.03, 0.024], [0.06, 0.016], [0.08, 0.005], [0.087, -0.002]], 30);
  const f = touch([s * 0.47, 0.425, 2.6], [0, 0, -1]);
  spin('amber', add(f, [0, 0, -0.01]), unit([s * 0.25, 0, 1]), [[0.0001, 0.026], [0.018, 0.023], [0.031, 0.012], [0.035, 0]], 20);
  const r = touch([s * 0.53, 0.575, -2.6], [0, 0, 1]);
  const back = unit([s * 0.35, 0.08, -1]);
  spin('chrome', add(r, back, -0.02), back, [[0.052, 0], [0.056, 0.022], [0.052, 0.03], [0.047, 0.026]], 26);
  spin('tail', add(r, back, 0.004), back, [[0.0001, 0.044], [0.02, 0.041], [0.036, 0.031], [0.047, 0.014]], 24);
}
// Number plates with nothing on them, exhausts, wipers and the filler cap.
for (const [z, way, y] of [[-2.6, 1, 0.5]]) {
  const p = touch([0, y, z], [0, 0, way]);
  solid('plate', block([0, y, p[2] - way * 0.012], [0.17, 0.055, 0.006], 0.004), [-0.2, y - 0.08, p[2] - 0.05], [0.2, y + 0.08, p[2] + 0.05], 0.0125);
}
for (const x of [0.32, 0.4]) spin('chrome', [x, 0.235, -2.06], [0, 0, -1], [[0.019, -0.35], [0.021, 0], [0.024, 0.012], [0.021, 0.016], [0.018, 0.008], [0.018, -0.1]], 16);
for (const s of [-1, 1]) {
  // The wipers sweep, so the game draws them. This prints where they turn, and the way the glass faces.
  const spot = (x, z) => touch([x, 1.6, z], [0, -1, 0]);
  const root = spot(s * 0.2 - 0.12, 0.6);
  const sub = (a, b) => add(a, b, -1);
  console.log('wiper', root, unit(cross(sub(spot(s * 0.2 + 0.1, 0.5), spot(s * 0.2 + 0.1, 0.42)), sub(spot(s * 0.2 + 0.2, 0.46), spot(s * 0.2, 0.46)))));
}

// Inside: floor, dashboard, seats and a wheel.
solid('lining', block([0, 0.5, -0.45], [0.6, 0.24, 1.05], 0.05), [-0.66, 0.2, -1.6], [0.66, 0.8, 0.7], 0.09);
{
  const dash = (p) => join_(block([0, 0.79, 0.36], [0.545, 0.06, 0.13], 0.05)(p), block([0, 0.72, 0.3], [0.13, 0.14, 0.2], 0.04)(p), 0.05);
  solid('leather', dash, [-0.66, 0.5, 0.05], [0.66, 0.92, 0.6], 0.045);
}
for (const s of [-1, 1]) {
  const seat = (p) => {
    const q = [p[0] - s * 0.3, p[1], p[2]];
    const back = add([q[0], q[1] - 0.66, q[2] + 0.5], [0, 0, 0]);
    const lean = [back[0], back[1] * 0.97 - back[2] * 0.24, back[2] * 0.97 + back[1] * 0.24];
    const cushion = block([0, 0.66, -0.27], [0.2, 0.07, 0.25], 0.065)(q);
    const rest = block([0, 0.2, 0], [0.19, 0.215, 0.055], 0.055)(lean);
    const pleat = 0.004 * abs(sin(q[0] * 62)) * ease((0.15 - abs(q[0])) / 0.02);
    return join_(cushion, rest, 0.05) + pleat;
  };
  solid('leather', seat, [s * 0.3 - 0.25, 0.54, -0.86], [s * 0.3 + 0.25, 1.14, 0.04], 0.03);
}
const [HUB, TILT] = [[0.3, 0.9, 0.12], unit([0, 0.42, -1])];
pipe('dark', [add(HUB, TILT, -0.022), add(HUB, TILT, -0.4)], 0.018, { sides: 8 }); // the column stays when the wheel turns
function steeringWheel(middle) {
  const tilt = TILT;
  const a = [1, 0, 0];
  const b = cross(tilt, a);
  pipe('wood', along(0, 35, 35, (i) => add(add(middle, a, cos((i / 36) * 2 * PI) * 0.182), b, sin((i / 36) * 2 * PI) * 0.182)), 0.0115, { sides: 8, closed: true });
  for (const t of [0.5, 2.64, 4.71]) pipe('chrome', [add(middle, tilt, -0.02), add(add(middle, a, cos(t) * 0.178), b, sin(t) * 0.178)], 0.0065, { sides: 6 });
  spin('dark', middle, tilt, [[0.0001, 0.014], [0.03, 0.01], [0.036, -0.004], [0.03, -0.02], [0.0001, -0.022]], 18);
}
for (let i = 0; i < 4; i++) {
  const at = [0.46 - i * 0.105 - (i > 1 ? 0.02 : 0), 0.835, 0.293];
  const way = unit([0, 0.12, -1]);
  spin('chrome', at, way, [[0.043, 0], [0.046, 0.012], [0.041, 0.014]], 24);
  spin('dark', at, way, [[0.0001, 0.008], [0.042, 0.008]], 24);
  // Marks round the edge. The needles are drawn by the game, so that they can move.
  const up = unit(cross(way, [-1, 0, 0]));
  for (let k = 0; k <= 10; k++) {
    const t = ((k - 5) * 26 * PI) / 180;
    const out = add([0, 0, 0].map((_, n) => up[n] * cos(t)), [-1, 0, 0], sin(t)); // the driver's right is -x here
    const from = add(add(at, way, 0.0086), out, k % 5 ? 0.0325 : 0.029);
    pipe('plate', [from, add(from, out, k % 5 ? 0.005 : 0.0085)], k % 5 ? 0.0007 : 0.0011, { sides: 4 });
  }
}
writeModel('coupe.glb');

// --- the steering wheel, on its own so that it can turn ------------------------------------------------------
parts.clear();
steeringWheel([0, 0, 0]);
writeModel('steering.glb');

// --- a wheel, on its own so that games can turn it ----------------------------------------------------------
parts.clear();
{
  const side = [1, 0, 0]; // the outside faces +x
  const w = 0.083;
  const R = WHEEL;
  spin('rubber', [0, 0, 0], side, [[0.2, -w * 0.9], [0.235, -w * 1.06], [0.272, -w * 1.08], [R - 0.016, -w * 0.95], [R - 0.004, -w * 0.78], [R, -w * 0.5], [R + 0.0006, -w * 0.12], [R - 0.004, -w * 0.09], [R - 0.004, w * 0.09], [R + 0.0006, w * 0.12], [R, w * 0.5], [R - 0.004, w * 0.78], [R - 0.016, w * 0.95], [0.272, w * 1.08], [0.235, w * 1.06], [0.2, w * 0.9]], 56);
  for (const x of [-0.62, -0.3, 0.3, 0.62]) spin('dark', [x * w, 0, 0], side, [[R + 0.0012, -0.0028], [R + 0.0012, 0.0028]], 56);
  spin('steel', [0, 0, 0], side, [[0.202, -w * 0.92], [0.206, -w * 0.9], [0.196, -w * 0.7], [0.18, -w * 0.4], [0.18, w * 0.3], [0.198, w * 0.72], [0.209, w * 0.88], [0.206, w * 0.98], [0.199, w * 0.96]], 48);
  spin('steel', [0, 0, 0], side, [[0.188, w * 0.5], [0.178, w * 0.34], [0.15, w * 0.36], [0.128, w * 0.62], [0.11, w * 0.72], [0.0001, w * 0.72]], 48);
  // Slots round the rim, then a polished cap.
  for (let i = 0; i < 12; i++) {
    const t = (i / 12) * 2 * PI;
    const c = [w * 0.385, sin(t) * 0.158, cos(t) * 0.158];
    const [u, v] = [[0, cos(t), -sin(t)], [0, sin(t), cos(t)]];
    const [points, normals, faces] = [[add(c, [0.002, 0, 0])], [[1, 0, 0]], []];
    for (let k = 0; k <= 14; k++) {
      const q = (k / 14) * 2 * PI;
      points.push(add(add(add(c, u, cos(q) * 0.021), v, sin(q) * 0.0115), [0.002, 0, 0]));
      normals.push([1, 0, 0]);
      if (k) faces.push([0, k, k + 1]);
    }
    put('dark', points, normals, right(points, normals, faces));
  }
  spin('chrome', [0, 0, 0], side, [[0.0001, w * 1.12], [0.02, w * 1.11], [0.03, w * 1.05], [0.036, w * 1.0], [0.07, w * 0.97], [0.098, w * 0.86], [0.112, w * 0.7]], 40);
  spin('dark', [0, 0, 0], side, [[0.19, -w * 0.5], [0.0001, -w * 0.5]], 32);
}
writeModel('wheel.glb');

// --- saving -----------------------------------------------------------------------------------------------------

function writeModel(name) {
  const LOOKS = {
    paint: [[0.035, 0.115, 0.12], 0.0, 0.2, { extensions: { KHR_materials_clearcoat: { clearcoatFactor: 1, clearcoatRoughnessFactor: 0.03 } } }],
    chrome: [[0.72, 0.73, 0.74], 1, 0.08], mirror: [[0.9, 0.9, 0.9], 1, 0.12], steel: [[0.55, 0.56, 0.57], 1, 0.34],
    glass: [[0.8, 0.86, 0.84], 0, 0.02, { extensions: { KHR_materials_transmission: { transmissionFactor: 0.94 } } }],
    dark: [[0.012, 0.012, 0.013], 0, 0.8], lining: [[0.03, 0.026, 0.023], 0, 0.95], leather: [[0.085, 0.032, 0.016], 0, 0.46], wood: [[0.16, 0.062, 0.022], 0, 0.28],
    rubber: [[0.016, 0.016, 0.017], 0, 0.82], bulb: [[0.9, 0.88, 0.8], 0, 0.2], amber: [[0.75, 0.2, 0.01], 0, 0.12], tail: [[0.42, 0.006, 0.008], 0, 0.1, { emissiveFactor: [0.5, 0.01, 0.01] }], plate: [[0.7, 0.7, 0.66], 0, 0.45],
  };
  const chunks = [];
  let size = 0;
  const views = [];
  const accessors = [];
  const keep = (data, more, target) => {
    const bytes = new Uint8Array(data.buffer);
    views.push({ buffer: 0, byteOffset: size, byteLength: bytes.length, target });
    chunks.push(bytes);
    size += bytes.length;
    if (size % 4) {
      chunks.push(new Uint8Array(4 - (size % 4)));
      size += 4 - (size % 4);
    }
    accessors.push({ bufferView: views.length - 1, ...more });
    return accessors.length - 1;
  };
  const primitives = [];
  const names = [];
  let corners = 0;
  let count = 0;
  for (const [look, p] of parts) {
    const place = Float32Array.from(p.points.flat());
    const low = [0, 1, 2].map((k) => min(...p.points.map((q) => q[k])));
    const high = [0, 1, 2].map((k) => max(...p.points.map((q) => q[k])));
    const Kind = p.points.length < 65535 ? Uint16Array : Uint32Array;
    primitives.push({
      attributes: {
        POSITION: keep(place, { componentType: 5126, count: p.points.length, type: 'VEC3', min: low.map(Math.fround), max: high.map(Math.fround) }, 34962),
        // Directions fit in bytes, which halves the file.
        NORMAL: keep(Int8Array.from(p.normals.flatMap((n) => [...n.map((v) => Math.round(clamp(v, -1, 1) * 127)), 0])), { componentType: 5120, normalized: true, count: p.points.length, type: 'VEC3' }, 34962),
      },
      indices: keep(Kind.from(p.faces.flat()), { componentType: Kind === Uint16Array ? 5123 : 5125, count: p.faces.length * 3, type: 'SCALAR' }, 34963),
      material: names.push(look) - 1,
    });
    views[views.length - 2].byteStride = 4;
    corners += p.points.length;
    count += p.faces.length;
  }
  const json = {
    asset: { version: '2.0', generator: 'Koalistic scripts/make-car.js', copyright: '2026 David Sandy, MIT licence. An original design.' },
    extensionsUsed: ['KHR_materials_clearcoat', 'KHR_materials_transmission'],
    scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, name: name.replace('.glb', '') }], meshes: [{ primitives }],
    materials: names.map((n) => {
      const [c, metallicFactor, roughnessFactor, more = {}] = LOOKS[n];
      return { name: n, pbrMetallicRoughness: { baseColorFactor: [...c, 1], metallicFactor, roughnessFactor }, ...more };
    }),
    accessors, bufferViews: views, buffers: [{ byteLength: size }],
  };
  let text = JSON.stringify(json);
  text += ' '.repeat((4 - (Buffer.byteLength(text) % 4)) % 4);
  const head = Buffer.alloc(20);
  head.writeUInt32LE(0x46546c67, 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(28 + Buffer.byteLength(text) + size, 8);
  head.writeUInt32LE(Buffer.byteLength(text), 12);
  head.writeUInt32LE(0x4e4f534a, 16);
  const mid = Buffer.alloc(8);
  mid.writeUInt32LE(size, 0);
  mid.writeUInt32LE(0x004e4942, 4);
  const file = join(dirname(fileURLToPath(import.meta.url)), '../examples', name);
  writeFileSync(file, Buffer.concat([head, Buffer.from(text), mid, ...chunks]));
  console.log(`${name}: ${count} triangles, ${corners} corners, ${Math.round((28 + size) / 1024)} KB`);
}
