// Turns shapes into triangles for drawing. Real edges are never perfectly sharp, so boxes and
// cylinders get a small rounded edge that catches the light.
//
// A mesh is { data, index }: eight numbers for each corner (place, normal, u and v).

const ROUND = 40;
let plain = false; // simpler meshes, for phones

const meshOf = (points, index) => ({ data: new Float32Array(points), index: points.length / 8 > 65535 ? new Uint32Array(index) : new Uint16Array(index) });

function boxMesh(w, h, d, bevel) {
  const half = [w / 2, h / 2, d / 2];
  const r = Math.min(bevel, ...half.map((v) => v * 0.35));
  const N = plain ? 1 : 3; // steps around a rounded edge
  const points = [];
  const index = [];
  const lines = (H) => {
    const out = [];
    for (let i = 0; i <= N; i++) out.push(-H + (r * i) / N);
    for (let i = 0; i <= N; i++) out.push(H - r + (r * i) / N);
    return out;
  };
  for (let axis = 0; axis < 3; axis++) {
    const [u, v] = [(axis + 1) % 3, (axis + 2) % 3];
    for (const side of [-1, 1]) {
      const base = points.length / 8;
      const [us, vs] = [lines(half[u]), lines(half[v])];
      for (const b of vs) {
        for (const a of us) {
          const p = [0, 0, 0];
          p[axis] = side * half[axis];
          p[u] = a;
          p[v] = b;
          const q = p.map((x, k) => Math.max(-half[k] + r, Math.min(half[k] - r, x)));
          const n = p.map((x, k) => x - q[k]);
          const l = Math.hypot(...n) || 1;
          for (let k = 0; k < 3; k++) n[k] /= l;
          points.push(q[0] + n[0] * r, q[1] + n[1] * r, q[2] + n[2] * r, ...n, 0, 0);
        }
      }
      const c = us.length;
      for (let j = 0; j + 1 < c; j++) {
        for (let i = 0; i + 1 < c; i++) {
          const k = base + j * c + i;
          if (side > 0) index.push(k, k + 1, k + c + 1, k, k + c + 1, k + c);
          else index.push(k, k + c + 1, k + 1, k, k + c, k + c + 1);
        }
      }
    }
  }
  return meshOf(points, index);
}

/** Spins an outline around the y axis. Each outline point is [radius, y, normal out, normal up]. */
function lathe(outline, sides = ROUND) {
  const points = [];
  const index = [];
  for (const [r, y, no, ny] of outline) {
    for (let i = 0; i <= sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      const [c, s] = [Math.cos(a), Math.sin(a)];
      points.push(r * c, y, -r * s, no * c, ny, -no * s, 0, 0);
    }
  }
  const w = sides + 1;
  for (let j = 0; j + 1 < outline.length; j++) {
    for (let i = 0; i < sides; i++) {
      const k = j * w + i;
      index.push(k, k + 1, k + w + 1, k, k + w + 1, k + w);
    }
  }
  return meshOf(points, index);
}
const arc = (cx, cy, r, from, to, n) => Array.from({ length: n + 1 }, (_, i) => {
  const a = from + ((to - from) * i) / n;
  return [cx + r * Math.cos(a), cy + r * Math.sin(a), Math.cos(a), Math.sin(a)];
});

/** Small things need fewer corners to look round: 48 for a football, 24 for a golf ball. */
const cornersFor = (r, full) => 2 * Math.round(Math.min(48, Math.max(12, 48 * Math.sqrt(r / full))) * (plain ? 0.36 : 0.5));
function sphereMesh(r) {
  const n = cornersFor(r, 0.1);
  return lathe(arc(0, 0, r, -Math.PI / 2, Math.PI / 2, n / 2).map(([x, ...rest]) => [Math.max(0, x), ...rest]), n);
}
function capsuleMesh(r, h) {
  const half = h / 2 - r;
  return lathe([...arc(0, -half, r, -Math.PI / 2, 0, 12), ...arc(0, half, r, 0, Math.PI / 2, 12)].map(([x, ...rest]) => [Math.max(0, x), ...rest]));
}
function cylinderMesh(r, h, round = 0) {
  const b = Math.min(round || 0.012, r * 0.3, h * 0.3);
  const y = h / 2;
  return lathe([[0, -y, 0, -1], ...arc(r - b, -y + b, b, -Math.PI / 2, 0, 3), ...arc(r - b, y - b, b, 0, Math.PI / 2, 3), [0, y, 0, 1]], cornersFor(r, 0.35));
}
function coneMesh(r, h) {
  // Centred on its centre of mass, a quarter of the way up.
  const low = -h / 4;
  const l = Math.hypot(r, h);
  const [no, ny] = [h / l, r / l];
  return lathe([[0, low, 0, -1], [r, low, 0, -1], [r, low, no, ny], [0, low + h, no, ny]], 48);
}

function terrainMesh(T) {
  const { n, step, across, heights: H } = T;
  const points = new Float32Array(n * n * 8);
  const h = (i, j) => H[Math.max(0, Math.min(n - 1, j)) * n + Math.max(0, Math.min(n - 1, i))];
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const nx = (h(i - 1, j) - h(i + 1, j)) / ((Math.min(n - 1, i + 1) - Math.max(0, i - 1)) * step);
      const nz = (h(i, j - 1) - h(i, j + 1)) / ((Math.min(n - 1, j + 1) - Math.max(0, j - 1)) * step);
      const l = Math.hypot(nx, 1, nz);
      points.set([-across / 2 + i * step, H[j * n + i], -across / 2 + j * step, nx / l, 1 / l, nz / l, i / (n - 1), j / (n - 1)], (j * n + i) * 8);
    }
  }
  const index = new Uint32Array((n - 1) * (n - 1) * 6);
  let k = 0;
  for (let j = 0; j + 1 < n; j++) {
    for (let i = 0; i + 1 < n; i++) {
      const a = j * n + i;
      index.set([a, a + n, a + 1, a + 1, a + n, a + n + 1], k);
      k += 6;
    }
  }
  return { data: points, index };
}

function groundMesh() {
  // Rings that get wider with distance, so far edges stay precise.
  const points = [0, 0, 0, 0, 1, 0, 0, 0];
  const index = [];
  const sides = 48;
  const rings = [2, 6, 18, 50, 150, 500, 1500, 5000];
  rings.forEach((r) => {
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      points.push(r * Math.cos(a), 0, -r * Math.sin(a), 0, 1, 0, 0, 0);
    }
  });
  for (let i = 0; i < sides; i++) index.push(0, 1 + i, 1 + ((i + 1) % sides));
  for (let q = 0; q + 1 < rings.length; q++) {
    for (let i = 0; i < sides; i++) {
      const [a, b] = [1 + q * sides + i, 1 + q * sides + ((i + 1) % sides)];
      index.push(a, a + sides, b, b, a + sides, b + sides);
    }
  }
  return meshOf(points, index);
}

function joined(shape, models) {
  const data = [];
  const index = [];
  for (const { shape: s, at } of shape.parts) {
    const base = data.length / 8;
    const m = makeMesh(s, { models });
    for (let i = 0; i < m.data.length; i += 8) data.push(m.data[i] + at[0], m.data[i + 1] + at[1], m.data[i + 2] + at[2], ...m.data.subarray(i + 3, i + 8));
    for (const k of m.index) index.push(base + k);
  }
  return meshOf(data, index);
}

/** A broken piece: flat where it broke, and as smooth as it was where it didn't. */
function shardMesh({ points: P, faces, curves }) {
  const points = [];
  const index = [];
  faces.forEach((f, i) => {
    let n = [0, 0, 0];
    const a = P[f[0]];
    for (let k = 1; k + 1 < f.length; k++) {
      const [b, c] = [P[f[k]], P[f[k + 1]]];
      const [u, v] = [b.map((x, r) => x - a[r]), c.map((x, r) => x - a[r])];
      n = [n[0] + u[1] * v[2] - u[2] * v[1], n[1] + u[2] * v[0] - u[0] * v[2], n[2] + u[0] * v[1] - u[1] * v[0]];
    }
    const l = Math.hypot(...n) || 1;
    n = n.map((x) => x / l);
    const curve = curves[i];
    const smooth = curve && !(curve.kind === 'tube' && Math.abs(n[1]) > 0.9);
    const base = points.length / 8;
    for (const k of f) {
      let m = n;
      if (smooth) {
        const d = P[k].map((x, r) => x - curve.at[r]);
        m = curve.kind === 'round' ? [d[0], d[1] - Math.max(-curve.half, Math.min(curve.half, d[1])), d[2]] : [d[0], curve.lean * Math.hypot(d[0], d[2]), d[2]];
        const s = Math.hypot(...m);
        m = s > 1e-9 ? m.map((x) => x / s) : n;
      }
      points.push(...P[k], ...m, 0, 0);
    }
    for (let k = 1; k + 1 < f.length; k++) index.push(base, base + k, base + k + 1);
  });
  return meshOf(points, index);
}

/**
 * Builds the triangles for a shape, centred the way the language places it.
 * @param {object} shape
 * @param {{ models?: Map, round?: number, simple?: boolean }} [options] `simple` uses about a third of the triangles
 */
export function makeMesh(shape, { simple = plain, ...options } = {}) {
  plain = simple;
  try {
    return meshFor(shape, options);
  } finally {
    plain = false;
  }
}
function meshFor(shape, { models, round }) {
  switch (shape.kind) {
    case 'sphere': return sphereMesh(shape.r);
    case 'box': return boxMesh(shape.w, shape.h, shape.d, 0.012 + 0.012 * Math.min(1, shape.w, shape.h, shape.d));
    case 'capsule': return capsuleMesh(shape.r, shape.h);
    case 'cylinder': return cylinderMesh(shape.r, shape.h, round);
    case 'cone': return coneMesh(shape.r, shape.h);
    case 'terrain': return terrainMesh(shape);
    case 'ground': return groundMesh();
    case 'shard': return shardMesh(shape);
    case 'compound': return joined(shape, models);
    default: return null; // models bring their own triangles
  }
}

/** Which way the grain of wood runs: along the longest side. */
export function longest(shape) {
  if (shape.kind === 'shard') return shape.grain;
  if (shape.kind === 'box') return shape.w >= shape.h && shape.w >= shape.d ? 0 : shape.h >= shape.d ? 1 : 2;
  return shape.kind === 'cylinder' || shape.kind === 'capsule' || shape.kind === 'cone' ? 1 : 0;
}

/**
 * How to lay a pattern on a thing: which way it runs, and where it starts, so that two things
 * side by side don't look the same. Bricks and tiles stay level and keep to whole rows.
 */
export function layOf(shape, pattern, id) {
  if (pattern === 'brick' || pattern === 'tile') return [0, (id % 2) * 0.5];
  return [longest(shape), (id * 0.618) % 1];
}
