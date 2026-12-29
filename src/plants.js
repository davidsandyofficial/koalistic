// Shapes of the things that scatter() spreads over land: trees, bushes, tussock and stones.
// Each is a list of meshes, from close up to far away, in metres. Only used for looks.

const { cos, sin, PI, max, min, hypot, floor } = Math;

/** Numbers that look random but are the same every time. */
const dice = (seed) => {
  let a = seed * 2654435761;
  return (low = 0, high = 1) => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return low + (high - low) * (((t ^ (t >>> 14)) >>> 0) / 4294967296);
  };
};
const unit = ([x, y, z]) => {
  const l = hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
};
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const along = (a, b, k) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];

export const BARK = 0;
export const LEAF = 1;
export const BLADE = 2;
export const STONE = 3;
/** Numbers for each corner: place, direction, place in the picture, how far wind moves it, and what it is plus its shade. */
export const PLANT_STRIDE = 10;

function builder() {
  const data = [];
  const index = [];
  const corner = (p, n, u, v, flex, part, shade = 1) => data.push(...p, ...n, u, v, flex, part + shade * 0.5) / PLANT_STRIDE - 1;
  return {
    corner,
    face: (...ids) => index.push(...ids),
    /** A tapering, bending tube through a list of [place, radius]. */
    tube(rings, sides, flex = () => 0) {
      let last = null;
      rings.forEach(([p, r], k) => {
        const next = rings[min(k + 1, rings.length - 1)][0];
        const was = rings[max(0, k - 1)][0];
        const d = unit([next[0] - was[0], next[1] - was[1], next[2] - was[2]]);
        const a = unit(cross(d, Math.abs(d[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0]));
        const b = cross(d, a);
        const ring = Array.from({ length: sides + 1 }, (_, i) => {
          const t = (i / sides) * 2 * PI;
          const n = along([a[0] * cos(t), a[1] * cos(t), a[2] * cos(t)], b, sin(t));
          return corner(along(p, n, r), n, (i / sides) * 2, p[1] * 0.6, flex(k / (rings.length - 1)), BARK);
        });
        if (last) for (let i = 0; i < sides; i++) index.push(last[i], ring[i], last[i + 1], last[i + 1], ring[i], ring[i + 1]);
        last = ring;
      });
    },
    done: () => ({ data: new Float32Array(data), index: new Uint16Array(index), stride: PLANT_STRIDE }),
  };
}

// Where each kind of leaf is in the picture made by leafPicture().
const BOUGH = [0, 0, 0.5, 1];
const SPRAY = [0.5, 0, 1, 1];

/** A conifer: boughs in rings around a straight trunk, each a folded sheet with needles drawn on it. */
function pine(seed, fine) {
  const r = dice(seed);
  const b = builder();
  const tall = r(9, 13);
  const wide = tall * r(0.21, 0.28);
  const lean = [r(-0.15, 0.15), r(-0.15, 0.15)];
  const middle = (y) => [lean[0] * (y / tall) ** 2, y, lean[1] * (y / tall) ** 2];
  b.tube([0, 0.03, 0.3, 0.65, 0.97].map((k) => [middle(tall * k - 0.3), 0.021 * tall * (1.12 - k) + (k === 0 ? 0.08 : 0)]), fine ? 8 : 4, (k) => k * k * 0.5);
  const rings = fine ? 27 : 14;
  for (let k = 0; k < rings; k++) {
    const y0 = 0.09 + 0.89 * (k / (rings - 1)) ** 0.92;
    const reach = wide * (1 - y0) ** 0.8 * (k < 2 ? 0.8 : 1) + 0.2;
    const n = fine ? max(4, floor(9 - y0 * 4)) : max(3, floor(6 - y0 * 2.4));
    const turn = r(0, 6.3);
    const inner = floor(n * 0.6); // short boughs that fill the middle, so the trunk is hidden
    for (let i = 0; i < n + inner; i++) {
      const short = i >= n;
      const a = turn + (short ? ((i - n + 0.5) / inner) * 2 * PI : (i / n) * 2 * PI) + r(-0.28, 0.28);
      const out = [cos(a), 0, sin(a)];
      const side = [-sin(a), 0, cos(a)];
      const long = reach * r(0.72, 1.16) * (short ? 0.55 : 1);
      const from = middle(tall * (y0 + r(-0.02, 0.02)));
      const [lift, drop] = [0.02 + y0 * 0.8, 0.66 - y0 * 0.4 + r(-0.1, 0.12)];
      const across = long * (fine ? 0.32 : 0.46) * (short ? 1.5 : 1) + 0.12;
      const steps = fine && !short ? 3 : fine ? 2 : 1;
      let last = null;
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        const p = along(along(from, out, long * t), [0, 1, 0], long * (lift * t - drop * t * t));
        const w = across * (0.62 + 0.38 * sin(PI * min(1, t + 0.18)));
        const flex = (0.15 + t) * (0.3 + y0);
        const shade = (short ? 0.3 : 0.36) + (short ? 0.4 : 0.64) * t ** 0.8;
        const row = [-1, 0, 1].map((e) => {
          const q = along(along(p, side, e * w), [0, 1, 0], -Math.abs(e) * w * 0.5);
          const dir = unit([out[0] * (0.35 + t * 0.5) + side[0] * e * 0.4, 0.55 + 0.25 * y0, out[2] * (0.35 + t * 0.5) + side[2] * e * 0.4]);
          return b.corner(q, dir, BOUGH[0] + (BOUGH[2] - BOUGH[0]) * (0.02 + 0.96 * t), 0.5 + e * 0.49, flex, LEAF, shade * (e ? 0.9 : 1));
        });
        if (last) for (const e of [0, 1]) b.face(last[e], row[e], last[e + 1], last[e + 1], row[e], row[e + 1]);
        last = row;
      }
    }
  }
  return { ...b.done(), tall: tall + 0.4, wide: wide * 1.25 };
}

/** Cards of leaves around a middle, facing outwards so that they catch light like a rounded crown. */
function crown(b, r, at, size, n, card, middle, reach) {
  for (let i = 0; i < n; i++) {
    const h = 1 - (2 * (i + 0.5)) / n;
    const a = i * 2.39996 + r(-0.3, 0.3);
    const s = Math.sqrt(1 - h * h);
    const away = unit([s * cos(a), h * 0.85 + 0.12, s * sin(a)]);
    const p = along(at, away, size * r(0.5, 1));
    const spin = r(0, 6.3);
    const u0 = unit(cross(away, [0.13, 1, 0.07]));
    const v0 = cross(u0, away);
    const u = along([u0[0] * cos(spin), u0[1] * cos(spin), u0[2] * cos(spin)], v0, sin(spin));
    const v = cross(away, u);
    const tilt = r(-0.5, 0.5);
    const g = card * r(0.8, 1.25);
    const dir = unit([p[0] - middle[0], p[1] - middle[1] + reach * 0.25, p[2] - middle[2]]);
    const shade = min(1, 0.35 + 0.65 * (hypot(p[0] - middle[0], p[1] - middle[1], p[2] - middle[2]) / reach));
    const ids = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([x, y]) => b.corner(along(along(along(p, u, x * g), v, y * g), away, x * tilt * g), dir, SPRAY[0] + (SPRAY[2] - SPRAY[0]) * (0.5 + x * 0.49), 0.5 + y * 0.49, 0.7, LEAF, shade));
    b.face(ids[0], ids[1], ids[2], ids[2], ids[1], ids[3]);
  }
}
/** A broad-leaved tree: a trunk that forks into boughs, each with its own cloud of leaves. */
function tree(seed, fine) {
  const r = dice(seed);
  const b = builder();
  const tall = r(7, 10);
  const fork = tall * r(0.24, 0.34);
  const top = [r(-0.3, 0.3), fork, r(-0.3, 0.3)];
  b.tube([[[0, -0.4, 0], tall * 0.034], [[0, 0.2, 0], tall * 0.026], [top, tall * 0.02]], fine ? 9 : 5, (k) => k * 0.1);
  const n = fine ? 7 : 5;
  const middle = [0, tall * 0.62, 0];
  const reach = tall * 0.42;
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * 2 * PI + r(-0.4, 0.4);
    const out = i === n ? 0.05 : r(0.2, 0.31);
    const end = [cos(a) * tall * out, tall * (i === n ? 0.84 : r(0.5, 0.74)), sin(a) * tall * out];
    const half = [(top[0] + end[0] * 0.75) / 2 + r(-0.2, 0.2), top[1] + (end[1] - top[1]) * 0.55, (top[2] + end[2] * 0.75) / 2 + r(-0.2, 0.2)];
    b.tube([[top, tall * 0.014], [half, tall * 0.009], [end, tall * 0.003]], fine ? 6 : 3, (k) => 0.1 + k * 0.5);
    crown(b, r, end, tall * r(0.13, 0.18), fine ? 46 : 12, tall * (fine ? 0.05 : 0.095), middle, reach);
  }
  return { ...b.done(), tall: tall * 1.06, wide: tall * 0.5 };
}
function bush(seed, fine) {
  const r = dice(seed);
  const b = builder();
  const size = r(0.55, 0.85);
  for (let i = 0; i < (fine ? 7 : 3); i++) {
    const a = r(0, 6.3);
    b.tube([[[0, -0.1, 0], 0.018], [[cos(a) * size * 0.35, size * 0.5, sin(a) * size * 0.35], 0.011], [[cos(a) * size * 0.75, size * r(0.8, 1.2), sin(a) * size * 0.75], 0.004]], 3, (k) => k * 0.4);
  }
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * 6.28 + r(-0.4, 0.4);
    crown(b, r, [cos(a) * size * 0.42, size * r(0.5, 0.85), sin(a) * size * 0.42], size * 0.5, fine ? 26 : 8, size * (fine ? 0.2 : 0.36), [0, size * 0.45, 0], size * 1.1);
  }
  return { ...b.done(), tall: size * 1.75, wide: size * 1.3 };
}

/** Tussock: a fountain of stiff blades from one root. */
function tussock(seed, blades, steps, thick) {
  const r = dice(seed);
  const b = builder();
  for (let i = 0; i < blades; i++) {
    const a = r(0, 2 * PI);
    const spread = Math.sqrt(r()) * 1;
    const long = r(0.42, 0.78) * (1.08 - spread * 0.25);
    const out = [cos(a), 0, sin(a)];
    const side = [-sin(a + r(-0.5, 0.5)), 0, cos(a + r(-0.5, 0.5))];
    const root = [out[0] * spread * 0.1, -0.05, out[2] * spread * 0.1];
    const w = thick * r(0.7, 1.3);
    const pick = r();
    let last = null;
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const p = along(along(root, out, long * spread * (0.32 * t + 0.62 * t * t)), [0, 1, 0], long * (1.05 * t - (0.12 + 0.52 * spread) * t * t));
      const n = unit([out[0] * 0.55, 0.75, out[2] * 0.55]);
      if (s === steps) { // the tip
        const tip = b.corner(p, n, pick, 1, t * t, BLADE);
        b.face(last[0], last[1], tip);
      } else {
        const now = [-1, 1].map((e) => b.corner(along(p, side, e * w * (1 - 0.6 * t)), unit(along(n, side, e * 0.35)), pick, t, t * t, BLADE, 0.3 + 0.7 * min(1, t * 1.6)));
        if (last) b.face(last[0], last[1], now[0], now[0], last[1], now[1]);
        last = now;
      }
    }
  }
  return { ...b.done(), tall: 0.8, wide: 0.6 };
}

/** A boulder: a ball with flat faces broken off it, worn at the edges. */
function stone(seed, detail) {
  const r = dice(seed);
  const t = (1 + Math.sqrt(5)) / 2;
  let points = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]].map(unit);
  let faces = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
  for (let k = 0; k < detail; k++) {
    const mids = new Map();
    const mid = (a, c) => {
      const key = a < c ? a * 65536 + c : c * 65536 + a;
      if (!mids.has(key)) mids.set(key, points.push(unit([0, 1, 2].map((i) => points[a][i] + points[c][i]))) - 1);
      return mids.get(key);
    };
    faces = faces.flatMap(([a, c, d]) => {
      const [x, y, z] = [mid(a, c), mid(c, d), mid(d, a)];
      return [[a, x, z], [c, y, x], [d, z, y], [x, y, z]];
    });
  }
  const stretch = [r(0.8, 1.25), r(0.5, 0.85), r(0.8, 1.2)];
  const cuts = Array.from({ length: 13 }, () => [unit([r(-1, 1), r(-0.7, 1), r(-1, 1)]), r(0.5, 0.86)]);
  points = points.map((p) => {
    let far = 1;
    for (const [n, d] of cuts) {
      const c = p[0] * n[0] + p[1] * n[1] + p[2] * n[2];
      if (c > 0.05) far = min(far, d / c);
    }
    const w = 1 + 0.035 * sin(p[0] * 9 + seed) * sin(p[1] * 8 + 2) * sin(p[2] * 10 + 4);
    return p.map((v, i) => v * far * w * stretch[i]);
  });
  const normals = points.map(() => [0, 0, 0]);
  for (const [a, c, d] of faces) {
    const n = cross([0, 1, 2].map((i) => points[c][i] - points[a][i]), [0, 1, 2].map((i) => points[d][i] - points[a][i]));
    for (const id of [a, c, d]) for (let i = 0; i < 3; i++) normals[id][i] += n[i];
  }
  const b = builder();
  points.forEach((p, i) => b.corner([p[0], p[1] + 0.12, p[2]], unit(normals[i]), 0, 0, 0, STONE, min(1, max(0.25, 0.75 + p[1] * 0.8))));
  faces.forEach((f) => b.face(...f));
  return { ...b.done(), tall: 1.1, wide: 1.2 };
}

/**
 * What scatter() can spread. `reach` is how far away it is drawn, `near` where each mesh gives
 * way to the next, `steep` the least upright ground it grows on, `clear` metres kept from the
 * road's edge, `size` the smallest and largest scale, and `far` whether a flat picture stands
 * in for it at a distance.
 */
export const PLANTS = {
  pine: { color: '#435c33', bark: '#5b4a3b', reach: 2600, near: [34, 110], steep: 0.72, clear: 5, size: [0.55, 1.25], far: true, green: true, thin: 0.35, variants: [1, 2, 3].map((s) => () => [pine(s * 7, true), pine(s * 7, false)]) },
  tree: { color: '#4d6130', bark: '#6b6156', reach: 1800, near: [34, 110], steep: 0.76, clear: 6, size: [0.65, 1.2], far: true, green: true, thin: 0.6, variants: [1, 2, 3].map((s) => () => [tree(s * 5, true), tree(s * 5, false)]) },
  bush: { color: '#5a6236', bark: '#5f5348', reach: 420, near: [14, 60], steep: 0.7, clear: 1.6, size: [0.6, 1.7], far: true, green: true, thin: 0.5, variants: [1, 2, 3].map((s) => () => [bush(s * 11, true), bush(s * 11, false)]) },
  tussock: { color: '#b79a55', bark: '#6b5a34', reach: 130, near: [6, 20, 55], steep: 0.62, clear: 0.7, size: [0.7, 1.5], far: false, green: true, thin: 0.45, variants: [1, 2, 3].map((s) => () => [tussock(s, 62, 3, 0.0065), tussock(s, 20, 2, 0.015), tussock(s, 9, 1, 0.032), tussock(s, 4, 1, 0.075)]) },
  stone: { color: '#7d776e', bark: '#7d776e', reach: 260, near: [16, 60], steep: 0.5, clear: 1.2, size: [0.12, 1], far: false, green: false, thin: 0, variants: [1, 2, 3, 4].map((s) => () => [stone(s * 3, 2), stone(s * 3, 1), stone(s * 3, 0)]) },
};

// --- leaves -------------------------------------------------------------------------------------

/** Draws the needles and leaves that the meshes above wear: brightness, tint and what is solid. */
export function leafPicture(S) {
  const W = S * 2;
  const px = new Float32Array(W * S * 3); // brightness, warmth, solid
  const line = (x0, y0, x1, y1, w0, w1, bright, warm, left, right) => {
    const [dx, dy] = [x1 - x0, y1 - y0];
    const l2 = dx * dx + dy * dy || 1;
    const w = max(w0, w1) + 1;
    for (let y = max(0, floor(min(y0, y1) - w)); y <= min(S - 1, max(y0, y1) + w); y++) {
      for (let x = max(left, floor(min(x0, x1) - w)); x <= min(right - 1, max(x0, x1) + w); x++) {
        const t = min(1, max(0, ((x - x0) * dx + (y - y0) * dy) / l2));
        const d = hypot(x - x0 - dx * t, y - y0 - dy * t);
        const a = min(1, max(0, w0 + (w1 - w0) * t + 0.5 - d));
        if (a <= 0) continue;
        const k = (y * W + x) * 3;
        px[k] += (bright * (0.82 + 0.3 * t) - px[k]) * a;
        px[k + 1] += (warm - px[k + 1]) * a;
        px[k + 2] = max(px[k + 2], a);
      }
    }
  };
  const r = dice(5);
  const u = S / 256;
  // A bough: a stem with twigs to both sides, and needles all along them.
  const needles = (x0, y0, x1, y1, long, n) => {
    const a = Math.atan2(y1 - y0, x1 - x0);
    for (let i = 0; i < n; i++) {
      const t = (i + r()) / n;
      const [x, y] = [x0 + (x1 - x0) * t, y0 + (y1 - y0) * t];
      for (const side of [-1, 1]) {
        const b = a + side * r(0.55, 1.05);
        const l = long * r(0.7, 1.15) * (1 - 0.35 * t);
        line(x, y, x + cos(b) * l, y + sin(b) * l, 0.95 * u, 0.45 * u, r(0.55, 1.15), r(0, 0.5), 0, S);
      }
    }
  };
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < 12; i++) {
      const t = 0.02 + (i / 12) * 0.93;
      for (const side of [-1, 1]) {
        const l = S * (0.5 * (1 - t) ** 0.7 * (0.55 + 0.45 * min(1, t * 5)) + 0.035) * r(0.8, 1.06);
        const a = side * r(0.72, 0.98);
        const [x, y] = [t * S, S / 2];
        const [x1, y1] = [x + cos(a) * l, y + sin(a) * l];
        needles(x, y, min(S - 4, x1), y1, 9.5 * u, floor(l / (3 * u)));
        line(x, y, min(S - 4, x1), y1, 1.2 * u, 0.6 * u, 0.6, 1, 0, S);
      }
    }
    needles(0, S / 2, S - 6 * u, S / 2, 11 * u, 70);
  }
  line(0, S / 2, S * 0.93, S / 2, 2.4 * u, 0.8 * u, 0.55, 1, 0, S);
  // A spray of small oval leaves on forking twigs.
  const leaf = (x, y, a, l) => {
    const b = r(0.6, 1.2);
    const w = r(0, 0.6);
    for (let k = 0; k < 5; k++) line(x + cos(a) * l * k * 0.2, y + sin(a) * l * k * 0.2, x + cos(a) * l * (k + 1) * 0.2, y + sin(a) * l * (k + 1) * 0.2, l * 0.36 * sin(PI * (0.1 + k * 0.18)), l * 0.36 * sin(PI * (0.1 + (k + 1) * 0.15)), b * (0.9 + 0.05 * k), w, S, W);
  };
  for (let i = 0; i < 11; i++) {
    const a = (i / 11) * 2 * PI + r(-0.2, 0.2);
    const l = S * r(0.3, 0.44);
    const [cx, cy] = [S * 1.5, S / 2];
    line(cx, cy, cx + cos(a) * l, cy + sin(a) * l, 1.6 * u, 0.7 * u, 0.5, 1, S, W);
    for (let k = 0; k < 22; k++) {
      const t = Math.sqrt(r(0.03, 1));
      leaf(cx + cos(a) * l * t + r(-6, 6) * u, cy + sin(a) * l * t + r(-6, 6) * u, a + r(-1.5, 1.5), r(7, 12) * u);
    }
  }
  const out = new Uint8Array(W * S * 4);
  for (let i = 0; i < W * S; i++) out.set([px[i * 3] * 150, px[i * 3 + 1] * 255, 0, px[i * 3 + 2] * 255], i * 4);
  return { data: out, w: W, h: S };
}
