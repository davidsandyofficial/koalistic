// Photo mode: follows light paths through the scene the way light really travels, on the
// processor alone. It needs no browser and no graphics card, so tests and AI agents can use it.
// Slow but honest: soft shadows, colour that bounces between things, glass and focus all come
// from the same few rules. It is also the yardstick the real-time renderer is measured against.

import { layOf, makeMesh } from './mesh.js';
import { lensFor, originOf } from './scene.js';
import { CLOUD_SKY, CLOUD_SUN, cloudAt, cloudLayer, cloudWind, gloom, mainLight, makeSky, puffAt, skyAt, stormOf, sunThrough, veil, warmth } from './sky.js';
import { growPattern } from './textures.js';
import { foamAt, seaAt, waveAt, whitecaps } from './water.js';

const { sqrt, abs, min, max, cos, sin, floor, PI, exp } = Math;
const FAR = 1e9;
const [BALL, BOX, PILL, TUBE, CONE, FLOOR, TRI, SEA, STAMP] = [0, 1, 2, 3, 4, 5, 6, 7, 8];

const linear = (hex) => [1, 3, 5].map((i) => {
  const v = parseInt(hex.slice(i, i + 2), 16) / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
});
const unit = (a) => {
  const l = sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** The materials a scene uses, resolved to plain data that can be sent to a worker. */
export function materialsOf(scene, find) {
  const names = new Set(['rock', ...scene.bodies.map((b) => b.material), ...scene.pieces.map((p) => p.material), ...scene.cloths.map((c) => c.material), ...(scene.baked ? [scene.baked.material, scene.baked.steep, scene.baked.high, 'asphalt', 'gravel'].filter(Boolean) : [])]);
  return Object.fromEntries([...names].map((n) => [n, { ...find(n) }]));
}

/**
 * Gets a scene ready to photograph.
 * @param {object} scene from sim.scene()
 * @param {object} materials from materialsOf()
 * @param {{ eye: number[], target: number[] }} view
 * @param {{ width: number, height: number, texture?: number, models?: Map }} options
 */
export function createTracer(scene, materials, view, { width, height, texture = 256, models } = {}) {
  // --- everything solid -------------------------------------------------------------------------
  const P = []; // each: kind, box, place, turn (rows), sizes, look
  const looks = [];
  const lookIds = new Map();
  const lookFor = (name, color, more = {}) => {
    const key = `${name}|${color}|${JSON.stringify(more)}`;
    if (!lookIds.has(key)) {
      const m = materials[name] ?? materials.rock;
      lookIds.set(key, looks.push({ m, base: linear(color ?? m.color), painted: Boolean(color), tint: linear(m.tint ?? '#ffffff'), pattern: null, rock: null, ...more }) - 1);
    }
    return lookIds.get(key);
  };
  const rows = ([x, y, z, w]) => [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w), 2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w), 2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)];
  const tris = [];
  const addMesh = (mesh, at, R, k, look, more = { offset: 0 }) => {
    const { data, index } = mesh;
    const place = (i) => {
      const [x, y, z] = [data[i * 8] * k, data[i * 8 + 1] * k, data[i * 8 + 2] * k];
      return [at[0] + R[0] * x + R[1] * y + R[2] * z, at[1] + R[3] * x + R[4] * y + R[5] * z, at[2] + R[6] * x + R[7] * y + R[8] * z];
    };
    const face = (i) => {
      const [x, y, z] = [data[i * 8 + 3], data[i * 8 + 4], data[i * 8 + 5]];
      return [R[0] * x + R[1] * y + R[2] * z, R[3] * x + R[4] * y + R[5] * z, R[6] * x + R[7] * y + R[8] * z];
    };
    for (let i = 0; i < index.length; i += 3) {
      const [a, b, c] = [index[i], index[i + 1], index[i + 2]];
      const [p, q, r] = [place(a), place(b), place(c)];
      const box = [0, 1, 2].flatMap((n) => [min(p[n], q[n], r[n]) - 1e-5, max(p[n], q[n], r[n]) + 1e-5]);
      tris.push(0);
      P.push({ kind: TRI, box, p, e: [q[0] - p[0], q[1] - p[1], q[2] - p[2]], f: [r[0] - p[0], r[1] - p[1], r[2] - p[2]], n: [face(a), face(b), face(c)], uv: [a, b, c].map((v) => [data[v * 8 + 6], data[v * 8 + 7]]), look, ...more });
    }
  };
  const addShape = (s, at, facing, look, index, stretch = 1) => {
    const R = rows(facing);
    const solid = (kind, half, size) => {
      const reach = [0, 1, 2].map((r) => abs(R[r * 3]) * half[0] + abs(R[r * 3 + 1]) * half[1] + abs(R[r * 3 + 2]) * half[2]);
      const [axis, offset] = layOf(s, looks[look].m.pattern, index);
      P.push({ kind, at, R, size, look, axis, offset, box: [0, 1, 2].flatMap((r) => [at[r] - reach[r], at[r] + reach[r]]) });
    };
    if (s.kind === 'sphere') solid(BALL, [s.r, s.r, s.r], [s.r, 0, 0]);
    else if (s.kind === 'box') solid(BOX, [s.w / 2, s.h / 2, s.d / 2], [s.w / 2, s.h / 2, s.d / 2]);
    else if (s.kind === 'capsule') solid(PILL, [s.r, s.h / 2, s.r], [s.r, s.h / 2 - s.r, 0]);
    else if (s.kind === 'cylinder') solid(TUBE, [s.r, (s.h * stretch) / 2, s.r], [s.r, (s.h * stretch) / 2, 0]);
    else if (s.kind === 'cone') solid(CONE, [s.r, s.h, s.r], [s.r, s.h, 0]);
    else if (s.kind === 'ground') P.push({ kind: FLOOR, at, R, look, offset: 0, box: null });
    else if (s.kind === 'terrain') addMesh(makeMesh(s), at, R, 1, look);
    else if (s.kind === 'shard') {
      const [axis, offset] = layOf(s, looks[look].m.pattern, index);
      addMesh(makeMesh(s), at, R, 1, look, { axis, offset, lie: { at, R } });
    }
    else if (s.kind === 'compound') {
      for (const part of s.parts) {
        const o = part.at;
        addShape(part.shape, [0, 1, 2].map((r) => at[r] + R[r * 3] * o[0] + R[r * 3 + 1] * o[1] + R[r * 3 + 2] * o[2]), facing, look, index);
      }
    } else if (s.kind === 'model') {
      const found = models?.get(s.file);
      for (const part of found?.parts ?? []) addMesh(part.mesh, at, R, s.tall / found.height, painted(part, look));
    }
  };
  const painted = (part, look) => {
    const { look: own } = part;
    const repaint = looks[look].painted && own.tinted;
    const m = { ...looks[look].m, rough: own.coat || own.rough, metal: own.metal > 0.5, clear: own.clear, pattern: 'smooth', soft: 0 };
    return looks.push({ ...looks[look], base: repaint ? looks[look].base : own.color, tint: own.color, m, glow: own.glow.some((v) => v > 0) ? own.glow : null, image: own.pixels ?? null, shine: own.metal, pane: own.clear > 0.01 }) - 1;
  };
  for (const b of scene.bodies) addShape(b.shape, originOf(b), b.facing, lookFor(b.material, b.color, b.shape.kind === 'terrain' || b.shape.kind === 'ground' ? { land: true } : {}), b.from ?? b.id);
  scene.pieces.forEach((p, i) => addShape(p.shape, originOf(p), p.facing, lookFor(p.material, p.color), 100 + i, p.stretch));
  for (const c of scene.cloths) {
    const at = (i, j) => (min(c.ny - 1, max(0, j)) * c.nx + min(c.nx - 1, max(0, i))) * 3;
    const data = [];
    const index = [];
    for (let j = 0; j < c.ny; j++) {
      for (let i = 0; i < c.nx; i++) {
        const [l, r, u, d, k] = [at(i - 1, j), at(i + 1, j), at(i, j - 1), at(i, j + 1), at(i, j)];
        const Q = c.points;
        data.push(Q[k], Q[k + 1], Q[k + 2], ...unit(cross([Q[r] - Q[l], Q[r + 1] - Q[l + 1], Q[r + 2] - Q[l + 2]], [Q[u] - Q[d], Q[u + 1] - Q[d + 1], Q[u + 2] - Q[d + 2]])), (i / (c.nx - 1)) * c.width, (j / (c.ny - 1)) * c.height);
        if (i + 1 < c.nx && j + 1 < c.ny) index.push(j * c.nx + i, (j + 1) * c.nx + i, j * c.nx + i + 1, j * c.nx + i + 1, (j + 1) * c.nx + i, (j + 1) * c.nx + i + 1);
      }
    }
    addMesh({ data, index }, [0, 0, 0], [1, 0, 0, 0, 1, 0, 0, 0, 1], 1, lookFor(c.material, c.color, { sheet: true }));
  }
  // A flame is a stack of glowing puffs that light passes straight through.
  for (const f of scene.fire) {
    for (let i = 0; i < 6; i++) {
      const [up, wide] = [i / 6, 0.34 * (1 - i / 7)];
      const look = looks.push({ m: { ...materials.rock, clear: 1 }, base: [0, 0, 0], tint: [1, 1, 1], flame: [6 * (1 - up * 0.4), 2.6 * (1 - up * 0.75), 0.7 * (1 - up)] }) - 1;
      const at = [f.at[0] + sin(i * 2.4 + scene.time * 5) * 0.09 * f.size * up * 2, f.at[1] + f.size * (0.16 + up * 1.25), f.at[2] + cos(i * 1.7 + scene.time * 4) * 0.09 * f.size * up * 2];
      const size = f.size * wide;
      P.push({ kind: BALL, at, R: [1, 0, 0, 0, 1, 0, 0, 0, 1], size: [size, 0, 0], look, offset: 0, box: at.flatMap((v) => [v - size, v + size]) });
    }
  }
  if (scene.baked) addLand(scene.baked);
  function addLand(B) {
    const layer = (name, color) => name && { m: materials[name], base: linear(color ?? materials[name].color), sheet: null };
    const alps = { layers: [layer(B.material, B.color), layer(B.steep), layer(B.high), layer(B.width && 'asphalt'), layer(B.width && 'gravel')], snowline: B.snowline, half: B.width / 2 };
    const look = looks.push({ m: materials[B.material], base: linear(B.color ?? materials[B.material].color), tint: [1, 1, 1], land: true, alps }) - 1;
    addMesh(B, [B.base[0], 0, B.base[1]], [1, 0, 0, 0, 1, 0, 0, 0, 1], 1, look);
    for (const q of B.plants) {
      const own = looks.push({ m: { ...materials.rock, clear: 0, soft: 0, metal: false }, base: linear(q.color), bark: linear(q.bark), tint: [1, 1, 1], plant: q }) - 1;
      const stamps = q.meshes.map(stampOf);
      for (let i = 0; i < q.items.length; i += 9) {
        const [x, y, z, size, turn, sx, sz, shade, which] = q.items.subarray(i, i + 9);
        const at = [x + B.base[0], y, z + B.base[1]];
        const [c, s] = [cos(turn), sin(turn)];
        const stamp = stamps[which];
        const far = size * stamp.reach;
        const tilt = Math.hypot(sx, sz) * far;
        P.push({ kind: STAMP, at, c, s, size, sx, sz, stamp, look: own, shade, offset: 0, box: [at[0] - far, at[0] + far, y - far * 0.3 - tilt, y + stamp.tall * size + tilt, at[2] - far, at[2] + far] });
      }
    }
  }
  /** A mesh with its own tree of boxes, to be stood in many places without copying it. */
  function stampOf({ data, index, stride, tall, wide }) {
    const n = index.length / 3;
    const at = (i, k) => data[index[i] * stride + k];
    const things = Array.from({ length: n }, (_, t) => ({ box: [0, 1, 2].flatMap((k) => [min(at(t * 3, k), at(t * 3 + 1, k), at(t * 3 + 2, k)) - 1e-5, max(at(t * 3, k), at(t * 3 + 1, k), at(t * 3 + 2, k)) + 1e-5]) }));
    const { order, T } = treeOf(things);
    return { data, index, stride, tall, reach: max(wide, 0.4) * 1.5, order: Int32Array.from(order), T };
  }
  const { water } = scene;
  if (water) P.push({ kind: SEA, look: -1, box: null });

  // --- a tree of boxes, so each ray only looks at what is near its path ------------------------------
  function treeOf(P) {
    const order = P.flatMap((p, i) => (p.box ? [i] : []));
    const nodes = []; // 6 numbers for the box, then left/right or start/count
    const middle = P.map((p) => (p.box ? [(p.box[0] + p.box[1]) / 2, (p.box[2] + p.box[3]) / 2, (p.box[4] + p.box[5]) / 2] : null));
    const grow = (from, to) => {
      const id = nodes.length;
      const b = [FAR, -FAR, FAR, -FAR, FAR, -FAR];
      const c = [FAR, -FAR, FAR, -FAR, FAR, -FAR];
      for (let i = from; i < to; i++) {
        const { box } = P[order[i]];
        const m = middle[order[i]];
        for (let a = 0; a < 3; a++) {
          b[a * 2] = min(b[a * 2], box[a * 2]);
          b[a * 2 + 1] = max(b[a * 2 + 1], box[a * 2 + 1]);
          c[a * 2] = min(c[a * 2], m[a]);
          c[a * 2 + 1] = max(c[a * 2 + 1], m[a]);
        }
      }
      nodes.push([...b, 0, 0]);
      const axis = [0, 1, 2].reduce((x, a) => (c[a * 2 + 1] - c[a * 2] > c[x * 2 + 1] - c[x * 2] ? a : x), 0);
      if (to - from <= 3 || c[axis * 2 + 1] - c[axis * 2] < 1e-9) {
        nodes[id][6] = -from - 1;
        nodes[id][7] = to - from;
        return id;
      }
      // Try a few cuts and keep the one that gives rays the least to do.
      const BINS = 12;
      const lo = c[axis * 2];
      const k = BINS / (c[axis * 2 + 1] - lo);
      const bins = Array.from({ length: BINS }, () => ({ n: 0, b: [FAR, -FAR, FAR, -FAR, FAR, -FAR] }));
      const binOf = (i) => min(BINS - 1, floor((middle[i][axis] - lo) * k));
      for (let i = from; i < to; i++) {
        const bin = bins[binOf(order[i])];
        bin.n++;
        const { box } = P[order[i]];
        for (let a = 0; a < 6; a++) bin.b[a] = a % 2 ? max(bin.b[a], box[a]) : min(bin.b[a], box[a]);
      }
      const area = (q) => {
        const [x, y, z] = [q[1] - q[0], q[3] - q[2], q[5] - q[4]];
        return x < 0 ? 0 : x * y + y * z + z * x;
      };
      let best = FAR * FAR;
      let cut = BINS >> 1;
      for (let s = 1; s < BINS; s++) {
        const sum = (list) => list.reduce((acc, bin) => ({ n: acc.n + bin.n, b: acc.b.map((v, a) => (a % 2 ? max(v, bin.b[a]) : min(v, bin.b[a]))) }), { n: 0, b: [FAR, -FAR, FAR, -FAR, FAR, -FAR] });
        const [l, r] = [sum(bins.slice(0, s)), sum(bins.slice(s))];
        if (!l.n || !r.n) continue;
        const cost = l.n * area(l.b) + r.n * area(r.b);
        if (cost < best) [best, cut] = [cost, s];
      }
      const part = order.slice(from, to);
      const left = part.filter((i) => binOf(i) < cut);
      const right = part.filter((i) => binOf(i) >= cut);
      if (!left.length || !right.length) {
        left.length = 0;
        right.length = 0;
        part.sort((x, y) => middle[x][axis] - middle[y][axis]);
        left.push(...part.slice(0, part.length >> 1));
        right.push(...part.slice(part.length >> 1));
      }
      [...left, ...right].forEach((v, i) => {
        order[from + i] = v;
      });
      nodes[id][6] = grow(from, from + left.length);
      nodes[id][7] = grow(from + left.length, to);
      return id;
    };
    if (order.length) grow(0, order.length);
    return { order, T: Float64Array.from(nodes.flat()) };
  }
  const endless = P.flatMap((p, i) => (p.box ? [] : [i]));
  const { order, T } = treeOf(P);

  // --- where a ray meets a thing ---------------------------------------------------------------------------
  const hit = { t: FAR, i: -1, n: [0, 1, 0], l: [0, 0, 0], ln: [0, 1, 0], u: 0, v: 0 };
  const o = [0, 0, 0];
  const d = [0, 0, 0];
  const lo3 = [0, 0, 0];
  const ld = [0, 0, 0];

  // One stamped mesh: the ray is moved into the mesh's own space, and walks its own tree.
  const inner = new Int32Array(64);
  function tryStamp(i, p) {
    const { stamp, c, s, size } = p;
    const { data: D, index: I, stride: W, T: Q, order: list } = stamp;
    const g = 1 / size;
    const turned = (x, y, z) => {
      const w = y - x * p.sx - z * p.sz; // undo the lean of the land
      return [(c * x - s * z) * g, w * g, (s * x + c * z) * g];
    };
    const [ox, oy, oz] = turned(o[0] - p.at[0], o[1] - p.at[1], o[2] - p.at[2]);
    const [dx, dy, dz] = turned(d[0], d[1], d[2]);
    const [ix, iy, iz] = [1 / dx, 1 / dy, 1 / dz];
    let n = 0;
    inner[n++] = 0;
    while (n) {
      const id = inner[--n] * 8;
      const x0 = (Q[id] - ox) * ix;
      const x1 = (Q[id + 1] - ox) * ix;
      const y0 = (Q[id + 2] - oy) * iy;
      const y1 = (Q[id + 3] - oy) * iy;
      const z0 = (Q[id + 4] - oz) * iz;
      const z1 = (Q[id + 5] - oz) * iz;
      const near = max(min(x0, x1), min(y0, y1), min(z0, z1));
      const far = min(max(x0, x1), max(y0, y1), max(z0, z1));
      if (!(far >= max(near, 0)) || near > hit.t) continue;
      const a = Q[id + 6];
      if (a >= 0) {
        inner[n++] = Q[id + 7];
        inner[n++] = a;
        continue;
      }
      for (let k = 0; k < Q[id + 7]; k++) {
        const t3 = list[-a - 1 + k] * 3;
        const [A, B, C] = [I[t3] * W, I[t3 + 1] * W, I[t3 + 2] * W];
        const [ex, ey, ez] = [D[B] - D[A], D[B + 1] - D[A + 1], D[B + 2] - D[A + 2]];
        const [fx, fy, fz] = [D[C] - D[A], D[C + 1] - D[A + 1], D[C + 2] - D[A + 2]];
        const [hx, hy, hz] = [dy * fz - dz * fy, dz * fx - dx * fz, dx * fy - dy * fx];
        const det = ex * hx + ey * hy + ez * hz;
        if (abs(det) < 1e-14) continue;
        const m = 1 / det;
        const [sx, sy, sz] = [ox - D[A], oy - D[A + 1], oz - D[A + 2]];
        const u = m * (sx * hx + sy * hy + sz * hz);
        if (u < 0 || u > 1) continue;
        const [qx, qy, qz] = [sy * ez - sz * ey, sz * ex - sx * ez, sx * ey - sy * ex];
        const v = m * (dx * qx + dy * qy + dz * qz);
        if (v < 0 || u + v > 1) continue;
        const t = m * (fx * qx + fy * qy + fz * qz);
        if (t <= 1e-4 || t >= hit.t) continue;
        const part = floor(D[A + 9]);
        if (part === 1 && leafAt(D, A, B, C, u, v)[3] < 110) continue;
        [hit.t, hit.i, hit.u, hit.v, hit.j] = [t, i, u, v, t3];
      }
    }
  }
  const leaf4 = [0, 0, 0, 255];
  function leafAt(D, A, B, C, u, v) {
    const { data: L, w: LW, h: LH } = scene.baked.leaves;
    const w = 1 - u - v;
    const x = min(LW - 1, max(0, floor((D[A + 6] * w + D[B + 6] * u + D[C + 6] * v) * LW)));
    const y = min(LH - 1, max(0, floor((D[A + 7] * w + D[B + 7] * u + D[C + 7] * v) * LH)));
    for (let k = 0; k < 4; k++) leaf4[k] = L[(y * LW + x) * 4 + k];
    return leaf4;
  }

  function tryOne(i, any) {
    const p = P[i];
    if (p.kind === STAMP) return void tryStamp(i, p);
    if (p.kind === TRI) {
      const [e, f, q] = [p.e, p.f, p.p];
      const hx = d[1] * f[2] - d[2] * f[1];
      const hy = d[2] * f[0] - d[0] * f[2];
      const hz = d[0] * f[1] - d[1] * f[0];
      const a = e[0] * hx + e[1] * hy + e[2] * hz;
      if (abs(a) < 1e-14) return;
      const g = 1 / a;
      const sx = o[0] - q[0];
      const sy = o[1] - q[1];
      const sz = o[2] - q[2];
      const u = g * (sx * hx + sy * hy + sz * hz);
      if (u < 0 || u > 1) return;
      const qx = sy * e[2] - sz * e[1];
      const qy = sz * e[0] - sx * e[2];
      const qz = sx * e[1] - sy * e[0];
      const v = g * (d[0] * qx + d[1] * qy + d[2] * qz);
      if (v < 0 || u + v > 1) return;
      const t = g * (f[0] * qx + f[1] * qy + f[2] * qz);
      if (t > 1e-4 && t < hit.t) [hit.t, hit.i, hit.u, hit.v] = [t, i, u, v];
      return;
    }
    if (p.kind === FLOOR) {
      const { R } = p;
      const vy = R[1] * d[0] + R[4] * d[1] + R[7] * d[2];
      const y = R[1] * (o[0] - p.at[0]) + R[4] * (o[1] - p.at[1]) + R[7] * (o[2] - p.at[2]);
      const t = -y / vy;
      if (t > 1e-4 && t < hit.t && vy < 0) [hit.t, hit.i] = [t, i];
      return;
    }
    if (p.kind === SEA) {
      if (any) return; // the sea lets sunlight in; its colour is worked out where the ray lands
      const t = seaHit(o, d, hit.t);
      if (t > 1e-3 && t < hit.t) [hit.t, hit.i] = [t, i];
      return;
    }
    const { R, at, size } = p;
    const [x, y, z] = [o[0] - at[0], o[1] - at[1], o[2] - at[2]];
    const ox = R[0] * x + R[3] * y + R[6] * z;
    const oy = R[1] * x + R[4] * y + R[7] * z;
    const oz = R[2] * x + R[5] * y + R[8] * z;
    const dx = R[0] * d[0] + R[3] * d[1] + R[6] * d[2];
    const dy = R[1] * d[0] + R[4] * d[1] + R[7] * d[2];
    const dz = R[2] * d[0] + R[5] * d[1] + R[8] * d[2];
    const keep = (t, nx, ny, nz) => {
      if (t <= 1e-4 || t >= hit.t) return false;
      hit.t = t;
      hit.i = i;
      hit.l[0] = ox + dx * t;
      hit.l[1] = oy + dy * t;
      hit.l[2] = oz + dz * t;
      hit.ln[0] = nx;
      hit.ln[1] = ny;
      hit.ln[2] = nz;
      return true;
    };
    const ball = (cy, r, from) => {
      const by = oy - cy;
      const b = ox * dx + by * dy + oz * dz;
      const q = b * b - (ox * ox + by * by + oz * oz - r * r);
      if (q < 0) return;
      const s = sqrt(q);
      for (const t of [-b - s, -b + s]) {
        if (t <= 1e-4) continue;
        const py = oy + dy * t;
        if (from > 0 ? py < cy : from < 0 ? py > cy : false) continue;
        if (keep(t, (ox + dx * t) / r, (py - cy) / r, (oz + dz * t) / r)) return;
      }
    };
    if (p.kind === BALL) return void ball(0, size[0], 0);
    if (p.kind === BOX) {
      let [t0, t1, a0, a1, s0, s1] = [-FAR, FAR, 0, 0, 1, 1];
      const O = [ox, oy, oz];
      const D = [dx, dy, dz];
      for (let a = 0; a < 3; a++) {
        if (abs(D[a]) < 1e-12) {
          if (abs(O[a]) > size[a]) return;
          continue;
        }
        const g = 1 / D[a];
        let n = (-size[a] - O[a]) * g;
        let f = (size[a] - O[a]) * g;
        let s = -1;
        if (n > f) [n, f, s] = [f, n, 1];
        if (n > t0) [t0, a0, s0] = [n, a, s];
        if (f < t1) [t1, a1, s1] = [f, a, -s];
        if (t0 > t1) return;
      }
      const [t, a, s] = t0 > 1e-4 ? [t0, a0, s0] : [t1, a1, s1];
      keep(t, a === 0 ? s : 0, a === 1 ? s : 0, a === 2 ? s : 0);
      return;
    }
    const r = size[0];
    if (p.kind === PILL || p.kind === TUBE) {
      const h = size[1];
      const a = dx * dx + dz * dz;
      if (a > 1e-12) {
        const b = ox * dx + oz * dz;
        const q = b * b - a * (ox * ox + oz * oz - r * r);
        if (q >= 0) {
          const s = sqrt(q);
          for (const t of [(-b - s) / a, (-b + s) / a]) {
            const py = oy + dy * t;
            if (t > 1e-4 && abs(py) <= h && keep(t, (ox + dx * t) / r, 0, (oz + dz * t) / r)) break;
          }
        }
      }
      if (p.kind === PILL) {
        ball(h, r, 1);
        ball(-h, r, -1);
      } else if (abs(dy) > 1e-12) {
        for (const s of [1, -1]) {
          const t = (s * h - oy) / dy;
          if ((ox + dx * t) ** 2 + (oz + dz * t) ** 2 <= r * r) keep(t, 0, s, 0);
        }
      }
      return;
    }
    // A cone, centred a quarter of the way up.
    const h = size[1];
    const k = (r / h) ** 2;
    const ty = h * 0.75 - oy; // down from the tip
    const a = dx * dx + dz * dz - k * dy * dy;
    const b = ox * dx + oz * dz + k * ty * dy;
    const c = ox * ox + oz * oz - k * ty * ty;
    const q = b * b - a * c;
    if (q >= 0 && abs(a) > 1e-12) {
      const s = sqrt(q);
      for (const t of [(-b - s) / a, (-b + s) / a].sort((m, n) => m - n)) {
        const py = oy + dy * t;
        if (t <= 1e-4 || py < -h / 4 || py > h * 0.75) continue;
        const [px, pz] = [ox + dx * t, oz + dz * t];
        const l = sqrt(px * px + pz * pz) || 1;
        const w = sqrt(1 + k);
        if (keep(t, px / l / w, sqrt(k) / w, pz / l / w)) break;
      }
    }
    if (abs(dy) > 1e-12) {
      const t = (-h / 4 - oy) / dy;
      if ((ox + dx * t) ** 2 + (oz + dz * t) ** 2 <= r * r) keep(t, 0, -1, 0);
    }
  }

  const stack = new Int32Array(128);
  function shoot(any, most = FAR) {
    hit.t = most;
    hit.i = -1;
    for (const i of endless) tryOne(i, any);
    if (!order.length) return hit.i >= 0;
    const [ix, iy, iz] = [1 / d[0], 1 / d[1], 1 / d[2]];
    let n = 0;
    stack[n++] = 0;
    while (n) {
      const id = stack[--n] * 8;
      const x0 = (T[id] - o[0]) * ix;
      const x1 = (T[id + 1] - o[0]) * ix;
      const y0 = (T[id + 2] - o[1]) * iy;
      const y1 = (T[id + 3] - o[1]) * iy;
      const z0 = (T[id + 4] - o[2]) * iz;
      const z1 = (T[id + 5] - o[2]) * iz;
      const near = max(min(x0, x1), min(y0, y1), min(z0, z1));
      const far = min(max(x0, x1), max(y0, y1), max(z0, z1));
      if (!(far >= max(near, 0)) || near > hit.t) continue;
      const a = T[id + 6];
      if (a < 0) {
        const start = -a - 1;
        for (let k = 0; k < T[id + 7]; k++) tryOne(order[start + k], any);
        if (any && hit.i >= 0) return true;
      } else {
        stack[n++] = T[id + 7];
        stack[n++] = a;
      }
    }
    return hit.i >= 0;
  }

  // --- the sea ------------------------------------------------------------------------------------------------
  const blow = Math.hypot(scene.wind[0], scene.wind[2]);
  const caps = water ? whitecaps(water.waves, blow) : null;
  const ripple = water ? 0.16 + min(0.7, blow * 0.06) + min(0.5, water.height * 0.4) : 0;
  const tallest = water ? water.waves.reduce((sum, w) => sum + w.size, 0) : 0;
  const steepest = water ? water.waves.reduce((sum, w) => sum + w.size * Math.hypot(w.kx, w.kz), 0) : 0;
  /** How far along a ray the surface of the sea is. The ray feels its way in steps that can't jump over a wave. */
  function seaHit(o, d, most) {
    const flat = (water.level - o[1]) / d[1];
    if (!tallest) return flat;
    const [top, low] = [water.level + tallest, water.level - tallest];
    let t = 2e-3;
    if (o[1] > top) t = d[1] < 0 ? (top - o[1]) / d[1] : Infinity;
    else if (o[1] < low) t = d[1] > 0 ? (low - o[1]) / d[1] : Infinity;
    if (t >= most) return Infinity;
    if (t > 600) return flat;
    const level = Math.hypot(d[0], d[2]);
    const gap = (at) => o[1] + d[1] * at - water.level - waveAt(water.waves, o[0] + d[0] * at, o[2] + d[2] * at, water.time);
    let g = gap(t);
    for (let n = 0; n < 90 && t < most; n++) {
      const step = max(0.01 + t * 0.0015, abs(g) / (abs(d[1]) + level * steepest * 0.7));
      const next = gap(t + step);
      if (next > 0 !== g > 0) {
        let [a, b, ga] = [t, t + step, g];
        for (let k = 0; k < 5; k++) {
          const mid = (a + b) / 2;
          const gm = gap(mid);
          if (gm > 0 === ga > 0) [a, ga] = [mid, gm];
          else b = mid;
        }
        return b;
      }
      [t, g] = [t + step, next];
      const y = o[1] + d[1] * t;
      if ((y > top && d[1] > 0) || (y < low && d[1] < 0)) return Infinity;
      if (t > 600) return flat > t ? flat : Infinity;
    }
    return Infinity;
  }

  // --- light --------------------------------------------------------------------------------------------------
  const { height: up, bearing } = scene.sun;
  const land = looks.find((l) => l.land);
  const sky = makeSky({ height: up, haze: scene.haze, ground: water && !land ? [0.03, 0.05, 0.06] : land ? land.base : [0.18, 0.18, 0.17] });
  const main = mainLight(up, bearing, sky.sun);
  const storm = stormOf(scene);
  const dim = sunThrough(scene.clouds, storm);
  const sun = main.color.map((v) => v * dim);
  const toSun = main.direction;
  const [DW, DH] = [320, 160];
  const drift = cloudWind(scene.wind).map((v) => v * scene.time);
  const above = gloom(skyAt(sky, bearing, [0, 1, 0], [0, 0, 0]).slice(), storm);
  const aside = gloom(skyAt(sky, bearing, unit([toSun[0], 0.3, toSun[2]]), [0, 0, 0]).slice(), storm);
  const below = gloom(skyAt(sky, bearing, [0, -1, 0], [0, 0, 0]).slice(), storm);
  const between01 = (a, b, v) => {
    const t = min(1, max(0, (v - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  const phase = (c, g) => (1 - g * g) / (4 * PI * (1 + g * g - 2 * g * c) ** 1.5);
  const dome = paintDome();

  /** Clear sky and clouds in one direction. */
  function skyWithClouds(v, steps, start, out) {
    const L = gloom(skyAt(sky, bearing, v, [0, 0, 0]), storm);
    let through = 1;
    const c3 = [0, 0, 0];
    const cover = scene.clouds;
    if (cover > 0.01 && v[1] > 0.012) {
      const [base, deep] = cloudLayer(storm);
      const R = 6.36e6;
      const b = v[1] * R;
      const t0 = sqrt(b * b + 2 * R * base) - b;
      const len = (min(sqrt(b * b + 2 * R * (base + deep)) - b, t0 + 16000) - t0) / steps;
      const c = dot(v, toSun);
      const thick = 0.028 + 0.022 * storm;
      let [mean, weight] = [0, 0];
      for (let k = 0; k < steps && through > 0.01; k++) {
        const q = t0 + (k + start) * len;
        const p = [v[0] * q, v[1] * q + ((q * q) / (2 * R)) * (1 - v[1] * v[1]), v[2] * q];
        const s = cloudAt(p, cover, storm, drift, true, len);
        if (s <= 0.002) continue;
        let [shade, jump, far] = [0, 60, 0];
        for (let m = 0; m < 4; m++) {
          far += jump;
          shade += cloudAt([p[0] + toSun[0] * far, p[1] + toSun[1] * far, p[2] + toSun[2] * far], cover, storm, drift, false) * jump;
          jump *= 2.4;
        }
        shade *= thick;
        let [lit, i, j, g] = [0, 1, 1, 1];
        for (let m = 0; m < 4; m++) {
          lit += i * exp(-shade * j) * (phase(c, 0.82 * g) * 0.72 + phase(c, -0.18 * g) * 0.28);
          [i, j, g] = [i * 0.62, j * 0.3, g * 0.55];
        }
        const h = min(1, max(0, (p[1] - base) / deep));
        const powder = 1 + (1 - exp(-s * 5) - 1) * 0.55 * min(1, max(0, 0.6 - c * 0.6));
        const alpha = 1 - exp(-s * len * thick * 0.75);
        for (let n = 0; n < 3; n++) c3[n] += through * alpha * (sun[n] * lit * CLOUD_SUN * powder + (above[n] * 1.2 + aside[n] * 0.35) * (0.16 + 0.84 * sqrt(h)) * CLOUD_SKY * (1 - 0.45 * storm) + below[n] * (1 - h) * 0.2);
        mean += through * alpha * q;
        weight += through * alpha;
        through *= 1 - alpha;
      }
      if (weight > 0) {
        const far = exp(-mean / weight / 30000);
        for (let n = 0; n < 3; n++) c3[n] = L[n] * (1 - through) * (1 - far) + c3[n] * far;
      }
      // Thin ice clouds, very high up, drawn out by the wind.
      const q = 9 / (v[1] + 0.06);
      const [x, z] = [v[0] * q + drift[0] * 0.0004, v[2] * q + drift[1] * 0.0004];
      const streak = puffAt(x * 0.021 + z * 0.012, 0.3, z * 0.11) * 0.6 + puffAt(x * 0.075, 0.6, z * 0.29 + x * 0.05) * 0.4;
      const ice = between01(0.5, 0.95, streak + 0.12 * cover) * 0.45 * between01(0.02, 0.2, v[1]) * (1 - storm);
      for (let n = 0; n < 3; n++) c3[n] += through * ice * (sun[n] * (phase(c, 0.7) + 0.06) * 0.9 + (above[n] * 1.2 + aside[n] * 0.35) * 0.3);
      through *= 1 - ice * 0.7;
    }
    for (let n = 0; n < 3; n++) out[n] = L[n] * through + c3[n];
    // Falling rain and snow hide the far sky, just as they hide the far hills.
    if (storm > 0.001 && v[1] > -0.02) {
      const far = gloom(skyAt(sky, bearing, unit([v[0], 0.03, v[2]]), [0, 0, 0]), storm);
      const seen = veil(storm, v[1]);
      for (let n = 0; n < 3; n++) out[n] = far[n] + (out[n] - far[n]) * seen;
    }
    out[3] = through;
    return out;
  }
  function paintDome() {
    const out = new Float32Array(DW * DH * 3);
    const L = [0, 0, 0, 0];
    for (let j = 0; j < DH; j++) {
      for (let i = 0; i < DW; i++) {
        const a = ((i + 0.5) / DW - 0.5) * 2 * PI;
        const t = ((j + 0.5) / DH) * PI; // from straight up to straight down
        skyWithClouds([sin(t) * sin(a), cos(t), -sin(t) * cos(a)], 18, ((i * 7 + j * 13) % 16) / 16, L);
        for (let n = 0; n < 3; n++) out[(j * DW + i) * 3 + n] = L[n];
      }
    }
    return out;
  }
  function skyLight(v, out) {
    const x = (Math.atan2(v[0], -v[2]) / (2 * PI) + 0.5) * DW - 0.5;
    const y = (Math.acos(max(-1, min(1, v[1]))) / PI) * DH - 0.5;
    const [i, j] = [floor(x), max(0, min(DH - 2, floor(y)))];
    const [a, b] = [x - i, min(1, max(0, y - j))];
    const [i0, i1] = [((i % DW) + DW) % DW, (((i + 1) % DW) + DW) % DW];
    for (let n = 0; n < 3; n++) out[n] = (dome[(j * DW + i0) * 3 + n] * (1 - a) + dome[(j * DW + i1) * 3 + n] * a) * (1 - b) + (dome[((j + 1) * DW + i0) * 3 + n] * (1 - a) + dome[((j + 1) * DW + i1) * 3 + n] * a) * b;
    return out;
  }
  const lamps = [...scene.lamps, ...scene.fire.map((f) => ({ at: [f.at[0], f.at[1] + f.size * 0.6, f.at[2]], power: 2600 * f.size * f.size, warmth: 1900 }))].map((l) => {
    const spread = l.direction ? 2 * PI * (1 - cos(l.spread * 0.5)) : 4 * PI;
    return { at: l.at, dir: l.direction ? unit(l.direction) : null, edge: l.direction ? cos(l.spread * 0.5) : -2, color: warmth(l.warmth).map((v) => (v * max(0, l.power)) / spread / 1000), size: 0.04 };
  });

  // --- surfaces --------------------------------------------------------------------------------------------------
  const sheetFor = (look) => (look.pattern ??= growPattern(look.m.pattern, texture));
  const c4 = [0, 0, 0, 0];
  const d4 = [0, 0, 0, 0];
  function sample(sheet, u, v) {
    const { size, color, detail } = sheet;
    const x = (u - floor(u)) * size - 0.5;
    const y = (v - floor(v)) * size - 0.5;
    const [i, j] = [floor(x), floor(y)];
    const [a, b] = [x - i, y - j];
    const [i0, j0] = [(i + size) % size, (j + size) % size];
    const [i1, j1] = [(i0 + 1) % size, (j0 + 1) % size];
    const w = [(1 - a) * (1 - b), a * (1 - b), (1 - a) * b, a * b];
    const q = [(j0 * size + i0) * 4, (j0 * size + i1) * 4, (j1 * size + i0) * 4, (j1 * size + i1) * 4];
    for (let n = 0; n < 4; n++) {
      c4[n] = color[q[0] + n] * w[0] + color[q[1] + n] * w[1] + color[q[2] + n] * w[2] + color[q[3] + n] * w[3];
      d4[n] = detail[q[0] + n] * w[0] + detail[q[1] + n] * w[1] + detail[q[2] + n] * w[2] + detail[q[3] + n] * w[3];
    }
  }
  /** Colour, bump and roughness, looked up from three sides and blended. */
  const s3 = { r: 0, g: 0, b: 0, rough: 1, shade: 1, bump: [0, 0, 0] };
  function threeWay(sheet, x, y, z, nx, ny, nz) {
    let [wx, wy, wz] = [abs(nx) ** 6, abs(ny) ** 6, abs(nz) ** 6];
    const all = wx + wy + wz;
    wx /= all;
    wy /= all;
    wz /= all;
    s3.r = s3.g = s3.b = s3.rough = s3.shade = 0;
    s3.bump[0] = s3.bump[1] = s3.bump[2] = 0;
    const add = (w, u, v, iu, iv) => {
      if (w < 0.01) return;
      sample(sheet, u, v);
      s3.r += (c4[0] / 128) * w;
      s3.g += (c4[1] / 128) * w;
      s3.b += (c4[2] / 128) * w;
      s3.rough += (d4[2] / 128) * w;
      s3.shade += (d4[3] / 255) * w;
      s3.bump[iu] += (d4[0] / 127.5 - 1) * w;
      s3.bump[iv] += (d4[1] / 127.5 - 1) * w;
    };
    add(wx, z, y, 2, 1);
    add(wy, x, z, 0, 2);
    add(wz, x, y, 0, 1);
  }
  const value2 = (x, y) => {
    const h = (a, b) => {
      let q = Math.imul(a, 0x27d4eb2d) ^ Math.imul(b, 0x165667b1);
      q = Math.imul(q ^ (q >>> 15), 0x2c1b3c6d);
      return ((q ^ (q >>> 13)) >>> 0) / 4294967296;
    };
    const [i, j] = [floor(x), floor(y)];
    const [a, b] = [x - i, y - j].map((t) => t * t * (3 - 2 * t));
    return (h(i, j) * (1 - a) + h(i + 1, j) * a) * (1 - b) + (h(i, j + 1) * (1 - a) + h(i + 1, j + 1) * a) * b;
  };

  /** Colour of endless land: ground, rock, snow and road, by the same rules as the live picture. */
  function landSurface({ alps }, px, py, pz, n, side, patch, far) {
    const step = (a, b, v) => {
      const t = min(1, max(0, (v - a) / (b - a)));
      return t * t * (3 - 2 * t);
    };
    const out = { c: [0, 0, 0], b: [0, 0, 0], rough: 1 };
    const read = (i, up) => {
      const l = alps.layers[i];
      l.sheet ??= growPattern(l.m.pattern, texture);
      const g = 1 / (l.m.grain * 2 ** max(0, floor(Math.log2(far / (l.m.grain * (i === 1 ? 14 : 7))) + 0.5)));
      threeWay(l.sheet, px * g, py * g, pz * g, ...(up ? [0, 1, 0] : n));
      return { c: [l.base[0] * s3.r, l.base[1] * s3.g, l.base[2] * s3.b], b: s3.bump.slice(), rough: l.m.rough * s3.rough };
    };
    const mixIn = (q, k) => {
      if (k < 0.004) return;
      for (let a = 0; a < 3; a++) {
        out.c[a] += (q.c[a] - out.c[a]) * k;
        out.b[a] += (q.b[a] - out.b[a]) * k;
      }
      out.rough += (q.rough - out.rough) * k;
    };
    const speck = value2(px * 0.9, pz * 0.9) - 0.5;
    const over = alps.half ? abs(side) - alps.half : 1e3;
    const ground = read(0, true);
    const dry = min(1, max(0, 0.5 + patch * 0.9 + speck * 0.18));
    ground.c = ground.c.map((v, a) => v * ([0.72, 0.86, 0.66][a] + ([1.32, 1.12, 0.92][a] - [0.72, 0.86, 0.66][a]) * dry));
    mixIn(ground, 1);
    const tall = py - alps.snowline;
    if (alps.layers[1]) {
      const bare = max(1 - step(0.7, 0.83, n[1] + patch * 0.12), alps.layers[2] ? step(-420, -120, tall + patch * 260 + (0.8 - n[1]) * 300) : 0);
      if (bare > 0.004) {
        const rock = read(1, false);
        const band = value2(py * 0.05 + patch * 2, patch * 3) * 0.7 + 0.15;
        const scree = step(0.72, 0.84, n[1]);
        rock.c = rock.c.map((v, a) => v * ([0.74, 0.76, 0.8][a] + ([1.18, 1.1, 1][a] - [0.74, 0.76, 0.8][a]) * band) * (1 + ([0.22, 0.17, 0.1][a]) * scree));
        mixIn(rock, bare);
      }
    }
    if (alps.layers[2]) mixIn(read(2, true), step(-60, 130, tall + patch * 240 - (n[1] < 0.8 ? 40 : 0)) * step(0.56, 0.72, n[1] + speck * 0.05));
    if (over < 6 && alps.layers[4]) mixIn(read(4, true), 1 - step(1.1, 1.9, over + speck * 0.9));
    if (over < 0.4) {
      const seal = read(3, true);
      const lane = abs(abs(side) - alps.half * 0.5);
      const worn = Math.exp(-(((lane - 0.75) * 2.6) ** 2));
      const k = 1.45 + 0.24 * worn - 0.16 * Math.exp(-lane * lane * 14) + patch * 0.22 + speck * 0.1;
      const dash = ((pz % 10) + 10) % 10;
      const line = (abs(side) < 0.055 && dash < 3) || abs(abs(side) - (alps.half - 0.28)) < 0.05;
      seal.c = line ? [0.57, 0.56, 0.52] : seal.c.map((v) => v * k);
      if (line) seal.rough = 0.55;
      mixIn(seal, 1 - step(-0.12, 0.12, over + speck * 0.24));
    }
    return out;
  }
  function plantSurface(p, look) {
    const { data: D, index: I, stride: W } = p.stamp;
    const [A, B, C] = [I[hit.j] * W, I[hit.j + 1] * W, I[hit.j + 2] * W];
    const w = 1 - hit.u - hit.v;
    const at = (k) => D[A + k] * w + D[B + k] * hit.u + D[C + k] * hit.v;
    const part = floor(D[A + 9]);
    const shade = (at(9) - part) * 2;
    const turn = ([x, y, z]) => unit([p.c * x + p.s * z, y, -p.s * x + p.c * z]);
    const place = (q) => [D[q], D[q + 1], D[q + 2]];
    const [a, b, c] = [A, B, C].map(place);
    S.flat = turn(cross(b.map((v, k) => v - a[k]), c.map((v, k) => v - a[k])));
    S.n = turn([at(3), at(4), at(5)]);
    const own = 0.82 + 0.36 * p.shade;
    if (part === 1) {
      const [bright, warm] = leafAt(D, A, B, C, hit.u, hit.v);
      const m = (warm / 255) * 0.55 + p.shade * 0.3;
      S.color = look.base.map((v, k) => min(0.95, v * (bright / 150) * (1 + ([0.5, 0.05, -0.3][k]) * m) * (0.45 + 0.67 * shade) * own));
      S.rough = 0.65;
    } else if (part === 2) {
      const t = min(1, max(0, at(7) / 0.75));
      const pick = at(6);
      S.color = look.base.map((v, k) => v * ([0.42, 0.44, 0.3][k] + ([1 + 0.45 * pick, 0.96 + 0.36 * pick, 0.85 + 0.27 * pick][k] - [0.42, 0.44, 0.3][k]) * t * t * (3 - 2 * t)) * own);
      S.rough = 0.62;
    } else {
      S.color = (part === 0 ? look.bark : look.base).map((v) => v * own);
      S.rough = 0.92;
    }
    S.thin = part === 1 || part === 2 ? look.plant.thin : 0;
  }

  const S = { thin: 0, color: [0, 0, 0], rough: 1, metal: false, n: [0, 1, 0], flat: [0, 1, 0], clear: 0, ior: 1.5, tint: [1, 1, 1], soft: 0, glow: null, water: false, sheen: 0 };
  function surfaceAt(px, py, pz) {
    const p = P[hit.i];
    S.water = S.foam = false;
    S.glow = null;
    if (p.kind === SEA) {
      const { sx, sz } = seaAt(water.waves, px, pz, water.time);
      let [nx, nz] = [-sx, -sz];
      S.flat = unit([nx, 1, nz]);
      for (const [size, turn, share] of [[5.3, 0, 1], [2.1, 1, 0.7], [23, 0, 1.4]]) {
        sample(growPattern('snow', texture), (turn ? pz : px) / size, (turn ? px : pz) / size);
        nx += (d4[0] / 127.5 - 1) * 0.5 * ripple * share;
        nz += (d4[1] / 127.5 - 1) * 0.5 * ripple * share;
      }
      S.n = unit([nx, 1, nz]);
      const white = foamAt(water.waves, caps, px, pz, water.time);
      const lace = value2(px * 1.7, pz * 1.7) * 0.4 + value2(px * 5.3 + 3.1, pz * 5.3 + 3.1) * 0.33 + value2(px * 15, pz * 15) * 0.27;
      if (white > 0.004 && random() < between01(1 - white * 0.74, 1.3 - white * 0.74, lace + 0.12) * 0.94) {
        // Foam is a heap of bubbles, and as white as paper.
        [S.metal, S.clear, S.soft, S.glow, S.foam, S.rough] = [false, 0, 0, null, true, 0.9];
        S.color[0] = S.color[1] = S.color[2] = 0.8;
        S.thin = S.sheen = 0;
        return;
      }
      S.water = true;
      return;
    }
    const look = looks[p.look];
    const { m, base } = look;
    S.pane = false;
    S.thin = 0;
    if (look.plant) {
      [S.metal, S.clear, S.soft, S.glow, S.water] = [false, 0, 0, null, false];
      return void plantSurface(p, look);
    }
    if (look.alps) {
      const w = 1 - hit.u - hit.v;
      const n = unit([0, 1, 2].map((k) => p.n[0][k] * w + p.n[1][k] * hit.u + p.n[2][k] * hit.v));
      const at = (k) => p.uv[0][k] * w + p.uv[1][k] * hit.u + p.uv[2][k] * hit.v;
      const q = landSurface(look, px, py, pz, n, at(0), at(1), max(2, Math.hypot(px - view.eye[0], py - view.eye[1], pz - view.eye[2])));
      const g = unit(cross(p.e, p.f));
      [S.metal, S.clear, S.soft, S.glow, S.water] = [false, 0, 0, null, false];
      S.color = q.c.map((v) => min(0.97, v));
      S.rough = max(0.02, min(1, q.rough));
      S.flat = g[1] < 0 ? g.map((v) => -v) : g;
      S.n = unit([n[0] + q.b[0], n[1] + q.b[1], n[2] + q.b[2]]);
      return;
    }
    const sheet = sheetFor(look);
    let [lx, ly, lz] = [px, py, pz];
    let ln;
    if (p.kind === TRI) {
      const w = 1 - hit.u - hit.v;
      ln = unit([0, 1, 2].map((k) => p.n[0][k] * w + p.n[1][k] * hit.u + p.n[2][k] * hit.v));
      const g = unit(cross(p.e, p.f));
      S.flat = dot(g, ln) < 0 ? g.map((v) => -v) : g;
      if (p.lie) {
        // A broken piece wears its pattern as it did before it broke.
        const { at, R } = p.lie;
        const back = (x, y, z) => [R[0] * x + R[3] * y + R[6] * z, R[1] * x + R[4] * y + R[7] * z, R[2] * x + R[5] * y + R[8] * z];
        [lx, ly, lz] = back(px - at[0], py - at[1], pz - at[2]);
        ln = back(...ln);
      } else if (look.sheet) [lx, ly, lz] = [p.uv[0][0] * w + p.uv[1][0] * hit.u + p.uv[2][0] * hit.v, p.uv[0][1] * w + p.uv[1][1] * hit.u + p.uv[2][1] * hit.v, 0];
    } else if (p.kind === FLOOR) {
      ln = [p.R[1], p.R[4], p.R[7]];
      S.flat = ln.slice();
    } else {
      [lx, ly, lz] = hit.l;
      ln = hit.ln.slice();
    }
    const { axis = 0, offset } = p;
    const local = p.lie || (p.kind !== TRI && p.kind !== FLOOR);
    const swap = (v) => (local && axis === 2 ? [v[2], v[1], v[0]] : local && axis === 1 ? [v[1], v[0], v[2]] : v);
    const q = swap([lx, ly, lz]);
    const g = 1 / m.grain;
    const qn = look.sheet ? [0, 0, 1] : swap(ln);
    threeWay(sheet, q[0] * g + offset, q[1] * g + offset, q[2] * g + offset, ...qn);
    let [r, gg, b] = [base[0] * s3.r, base[1] * s3.g, base[2] * s3.b];
    let { rough } = s3;
    let bump = s3.bump.slice();
    S.rough = m.rough;
    if (look.land) {
      const patch = value2(px * 0.11, pz * 0.11) * 0.6 + value2(px * 0.027, pz * 0.027) * 0.4;
      const k = 0.82 + 0.36 * patch;
      [r, gg, b] = [r * k, gg * k, b * k];
      if (m.pattern === 'grass') [r, gg, b] = [r * 0.74, gg * 0.74, b * 0.74];
      if (p.kind === TRI && ['grass', 'sand', 'snow', 'soil'].includes(m.pattern)) {
        const t = min(1, max(0, (0.86 - ln[1] + (0.5 - patch) * 0.1) / 0.16));
        const steep = t * t * (3 - 2 * t);
        if (steep > 0.001) {
          const rock = materials.rock;
          look.rock ??= { sheet: growPattern(rock.pattern, texture), base: linear(rock.color) };
          threeWay(look.rock.sheet, px / rock.grain, py / rock.grain, pz / rock.grain, ...ln);
          const c = [s3.r, s3.g, s3.b];
          [r, gg, b] = [r, gg, b].map((v, i) => v + (look.rock.base[i] * c[i] - v) * steep);
          bump = bump.map((v, i) => v + (s3.bump[i] - v) * steep);
          rough += (s3.rough - rough) * steep;
        }
      }
    }
    S.color[0] = min(0.97, r);
    S.color[1] = min(0.97, gg);
    S.color[2] = min(0.97, b);
    S.rough = max(0.02, min(1, S.rough * rough));
    S.metal = m.metal;
    S.clear = m.clear;
    if (look.image) return void wearPictures(p, look, ln);
    S.pane = look.pane === true;
    S.ior = m.ior;
    S.tint = look.tint;
    S.soft = m.soft;
    S.sheen = m.pattern === 'weave' ? 0.6 : 0;
    if (look.glow) S.glow = look.glow;
    else if (m.glow > 0) S.glow = base.map((v) => (v * m.glow) / 1000);
    const back = swap(bump);
    const n = look.sheet ? ln : unit([ln[0] + back[0], ln[1] + back[1], ln[2] + back[2]]);
    if (local) {
      const { R } = p.lie ?? p;
      const turn = (v) => [R[0] * v[0] + R[1] * v[1] + R[2] * v[2], R[3] * v[0] + R[4] * v[1] + R[5] * v[2], R[6] * v[0] + R[7] * v[1] + R[8] * v[2]];
      S.n = turn(n);
      if (!p.lie) S.flat = turn(ln);
    } else S.n = n;
  }

  /** The colour, shine and bumps of a model that has pictures on it. The live picture does the same (uKind 3 in shaders.js). */
  function wearPictures(p, look, ln) {
    const w = 1 - hit.u - hit.v;
    const at = (k) => p.uv[0][k] * w + p.uv[1][k] * hit.u + p.uv[2][k] * hit.v;
    const [u, v] = [at(0), at(1)];
    const { paint, surface, bump, glowing } = look.image;
    if (paint) {
      const c = colourAt(paint, u, v);
      for (let k = 0; k < 3; k++) S.color[k] = min(0.97, look.base[k] * brightness(c[k]));
    } else for (let k = 0; k < 3; k++) S.color[k] = min(0.97, look.base[k]);
    S.rough = look.m.rough;
    if (surface) {
      const c = colourAt(surface, u, v);
      S.rough *= c[1] / 255;
      S.metal = random() < (c[2] / 255) * look.shine;
    }
    S.rough = max(0.03, min(1, S.rough));
    S.pane = look.pane === true;
    S.ior = look.m.ior;
    S.tint = look.tint;
    S.soft = S.sheen = 0;
    if (look.glow) S.glow = glowing ? colourAt(glowing, u, v).map((c, k) => (k < 3 ? brightness(c) * look.glow[k] : c)) : look.glow;
    S.n = ln;
    if (!bump) return;
    // Which way the picture runs over the surface.
    const [du1, dv1, du2, dv2] = [p.uv[1][0] - p.uv[0][0], p.uv[1][1] - p.uv[0][1], p.uv[2][0] - p.uv[0][0], p.uv[2][1] - p.uv[0][1]];
    const turn = du1 * dv2 - du2 * dv1 < 0 ? -1 : 1;
    const [t, b] = [p.e.map((q, k) => (q * dv2 - p.f[k] * dv1) * turn), p.e.map((q, k) => (p.f[k] * du1 - q * du2) * turn)];
    const [lt, lb] = [Math.hypot(...t) || 1, Math.hypot(...b) || 1];
    const c = colourAt(bump, u, v);
    const [x, y, z] = [c[0] / 127.5 - 1, c[1] / 127.5 - 1, c[2] / 127.5 - 1];
    S.n = unit(ln.map((q, k) => (t[k] / lt) * x - (b[k] / lb) * y + q * max(0.05, z)));
  }
  function colourAt({ width: W, height: H, data }, u, v) {
    const [x, y] = [(u - floor(u)) * W - 0.5, (v - floor(v)) * H - 0.5];
    const [i, j] = [floor(x), floor(y)];
    const [s, t] = [x - i, y - j];
    const spot = (a, b) => (((b + H) % H) * W + ((a + W) % W)) * 4;
    const [a, b, c, d] = [spot(i, j), spot(i + 1, j), spot(i, j + 1), spot(i + 1, j + 1)];
    return [0, 1, 2].map((k) => (data[a + k] * (1 - s) + data[b + k] * s) * (1 - t) + (data[c + k] * (1 - s) + data[d + k] * s) * t);
  }
  const brightness = (c) => (c <= 10.31 ? c / 3294.6 : ((c / 255 + 0.055) / 1.055) ** 2.4);

  // --- following one path ---------------------------------------------------------------------------------------------
  let seed = 1;
  const random = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const sideways = (n) => {
    const s = n[2] >= 0 ? 1 : -1;
    const a = -1 / (s + n[2]);
    const b = n[0] * n[1] * a;
    return [[1 + s * n[0] * n[0] * a, s * b, -s * n[0]], [b, s + n[1] * n[1] * a, -n[1]]];
  };
  const mixed = (n, x, y, z) => {
    const [t, b] = sideways(n);
    return [t[0] * x + b[0] * y + n[0] * z, t[1] * x + b[1] * y + n[1] * z, t[2] * x + b[2] * y + n[2] * z];
  };
  const from = (x, y, z, v) => {
    [o[0], o[1], o[2], d[0], d[1], d[2]] = [x, y, z, v[0], v[1], v[2]];
  };
  /** Light that gets from here to a lamp or the sun, through any glass in the way. */
  function clearWay(x, y, z, v, most) {
    let left = most;
    let [a, b, c] = [x, y, z];
    const tint = [1, 1, 1];
    for (let i = 0; i < 6; i++) {
      from(a, b, c, v);
      if (!shoot(false, left) || P[hit.i].kind === SEA) return tint;
      const look = looks[P[hit.i].look];
      if (!look.m.clear) return null;
      if (look.flame) {
        const t = hit.t + 1e-3;
        [a, b, c] = [a + v[0] * t, b + v[1] * t, c + v[2] * t];
        left -= t;
        i -= 0.5;
        continue;
      }
      const t = hit.t + 1e-3;
      for (let n = 0; n < 3; n++) tint[n] *= 0.9 * (0.4 + 0.6 * look.tint[n]);
      [a, b, c] = [a + v[0] * t, b + v[1] * t, c + v[2] * t];
      left -= t;
    }
    return tint;
  }
  const ggx = (nh, a2) => a2 / (PI * (nh * nh * (a2 - 1) + 1) ** 2);
  const smith = (nv, nl, a2) => 0.5 / max(1e-6, nl * sqrt(nv * nv * (1 - a2) + a2) + nv * sqrt(nl * nl * (1 - a2) + a2));

  const LOST = [0.48, 0.105, 0.075]; // what a metre of water takes
  const airThick = 0.000035 * (scene.haze + 30 * scene.rain + 45 * scene.snow);
  const fogThick = scene.fog === null ? 0 : 3 / max(1, scene.fog);
  const guide = { color: [0, 0, 0], n: [0, 0, 0], z: 0 };

  // The sky right in front of the camera is painted finely, once for every pixel that shows it.
  let pixel = 0;
  const finely = scene.clouds > 0.01 ? new Float32Array(width * height * 3).fill(-1) : null;
  const fine4 = [0, 0, 0, 0];
  function clearView(v, out) {
    if (!finely) return void skyLight(v, out);
    if (finely[pixel * 3] < 0) {
      const start = random();
      for (let n = 0; n < 3; n++) finely[pixel * 3 + n] = 0;
      for (const k of [0, 1, 2]) {
        skyWithClouds(v, 30, (start + k) / 3, fine4);
        for (let n = 0; n < 3; n++) finely[pixel * 3 + n] += fine4[n] / 3;
      }
    }
    for (let n = 0; n < 3; n++) out[n] = finely[pixel * 3 + n];
  }

  /** Wets or whitens what lies under the open sky. The live picture does the same in shaders.js. */
  function weatherAt(px, py, pz) {
    if (S.water || S.clear > 0.3) return;
    const up = S.flat[1];
    if (up < -0.3) return;
    from(px + S.flat[0] * 0.02, py + S.flat[1] * 0.02 + 0.02, pz + S.flat[2] * 0.02, [0.02, 0.9996, 0.02]);
    if (shoot(true, 60)) return;
    if (scene.snow) {
      const lie = between01(0.3, 0.7, up + (value2(px * 1.3, pz * 1.3) - 0.5) * 0.3 - (1 - min(1, scene.snow * 1.4)) * 0.75);
      for (let n = 0; n < 3; n++) S.color[n] += ([0.86, 0.88, 0.92][n] - S.color[n]) * lie;
      S.rough += (0.8 - S.rough) * lie;
      if (lie > 0.5) S.metal = false;
    }
    if (!scene.rain) return;
    const wet = min(1, scene.rain * 1.6) * (0.5 + 0.5 * between01(-0.1, 0.4, up));
    const m = value2(px * 0.55, pz * 0.55) * 0.62 + value2(px * 1.9, pz * 1.9) * 0.38;
    const pool = between01(0.58, 0.68, m + 0.2 * (wet - 0.6)) * between01(0.985, 0.997, up) * wet;
    const dark = S.metal ? 1 : 1 - 0.45 * wet * min(1, S.rough * 1.3);
    for (let n = 0; n < 3; n++) S.color[n] *= dark;
    S.rough += (min(S.rough, 0.16) - S.rough) * wet * 0.8;
    S.rough += (0.02 - S.rough) * pool;
    const k = max(pool, wet * 0.35);
    S.n = unit(S.n.map((v, i) => v + (S.flat[i] - v) * k));
  }
  /** Streaks of rain, or flakes, in front of the picture. */
  function falling(c, u, w) {
    const heavy = max(scene.rain, scene.snow);
    const lean = (scene.wind[0] * right[0] + scene.wind[2] * right[2]) / (scene.rain ? 9 : 2);
    const pale = skyLight([0, 1, 0], [0, 0, 0]);
    for (const [far, cols] of [[1.5, 14], [3.5, 32], [8, 70]]) {
      if (guide.z < far) continue;
      const x = (u + w * lean) * cols;
      const i = floor(x);
      const h = value2(i * 7.31 + 0.5, far);
      const y = w * cols * (scene.rain ? 0.16 : 1) + h * 57;
      const j = floor(y);
      if (value2(i * 3.7 + 9.1, j * 5.3 + far) > heavy * 0.75) continue;
      const [fx, fy] = [x - i - 0.15 - 0.7 * value2(i + 0.3, j + 0.7), y - j];
      const a = scene.rain ? max(0, 1 - abs(fx) / 0.045) * fy * (1 - fy) * 4 * 0.3 : max(0, 1 - sqrt(fx * fx + (fy - 0.5) ** 2) / 0.09) * 0.9;
      if (a > 0) for (let n = 0; n < 3; n++) c[n] += (pale[n] * (scene.rain ? 0.8 : 1.1) - c[n]) * a;
    }
  }

  function follow(x0, y0, z0, dir, depth) {
    const out = [0, 0, 0];
    let [tr, tg, tb] = [1, 1, 1];
    let [x, y, z] = [x0, y0, z0];
    let v = dir;
    let sharp = true; // did the last bounce keep the picture sharp?
    let under = water ? y0 < water.level + waveAt(water.waves, x0, z0, water.time) : false;
    let blunt = 0; // paths get rougher as they go, which stops bright specks
    const L = [0, 0, 0];
    for (let bounce = 0; bounce < depth; bounce++) {
      from(x, y, z, v);
      const found = shoot(false);
      const far = found ? hit.t : under ? 200 : 1e5;
      if (under) {
        const t = min(far, 80);
        const glow = [0.012, 0.05, 0.055];
        const [a, b, c] = LOST.map((k) => exp(-k * t));
        const day = max(0, toSun[1]);
        out[0] += tr * (1 - a) * glow[0] * (sun[0] * day) * 0.35;
        out[1] += tg * (1 - b) * glow[1] * (sun[1] * day) * 0.35;
        out[2] += tb * (1 - c) * glow[2] * (sun[2] * day) * 0.35;
        tr *= a;
        tg *= b;
        tb *= c;
      } else if (bounce === 0 || sharp) {
        // Air between here and there: haze that hides, and light that it adds.
        const k = 1 / 900;
        const rise = v[1] * min(far, 3e4) * k;
        const thick = abs(rise) > 1e-4 ? (1 - exp(-rise)) / rise : 1;
        if (found || fogThick > 0) {
          const t = min(far, 3e4);
          const h = airThick * exp(-max(0, y) * k) * t * thick + fogThick * min(t, 3000);
          const c = [5.8e-6, 13.6e-6, 33.1e-6].map((q) => exp(-h - t * q * 1.2));
          skyLight(unit([v[0], max(v[1], 0.03), v[2]]), L);
          out[0] += tr * L[0] * 0.85 * (1 - c[0]);
          out[1] += tg * L[1] * 0.85 * (1 - c[1]);
          out[2] += tb * L[2] * 0.85 * (1 - c[2]);
          tr *= c[0];
          tg *= c[1];
          tb *= c[2];
        }
      }
      if (!found) {
        if (under) return out;
        if (bounce === 0 && v[1] > 0) clearView(v, L);
        else skyLight(v, L);
        if (sharp && dot(v, toSun) > 0.9999892 && !main.moon) for (let n = 0; n < 3; n++) L[n] += sun[n] * (bounce === 0 ? 900 : 60);
        out[0] += tr * L[0];
        out[1] += tg * L[1];
        out[2] += tb * L[2];
        if (bounce === 0) {
          guide.color[0] = guide.color[1] = guide.color[2] = 1;
          guide.n[0] = guide.n[1] = guide.n[2] = 0;
          guide.z = 1e6;
        }
        return out;
      }
      const [px, py, pz] = [x + v[0] * hit.t, y + v[1] * hit.t, z + v[2] * hit.t];
      const travelled = hit.t;
      const { flame } = looks[P[hit.i].look] ?? {};
      if (flame) {
        const edge = abs(dot(hit.ln, v));
        out[0] += tr * flame[0] * edge * edge;
        out[1] += tg * flame[1] * edge * edge;
        out[2] += tb * flame[2] * edge * edge;
        [x, y, z] = [px + v[0] * 1e-3, py + v[1] * 1e-3, pz + v[2] * 1e-3];
        bounce -= 0.8;
        continue;
      }
      surfaceAt(px, py, pz);
      if (scene.rain || scene.snow) weatherAt(px, py, pz);
      let { n, flat } = S;
      const inside = dot(flat, v) > 0;
      if (inside) {
        flat = flat.map((q) => -q);
        // A leaf keeps the direction of the whole crown, whichever side of it is seen.
        n = S.thin ? n : n.map((q) => -q);
      }
      if (dot(n, v) > -0.02) n = unit([n[0] - v[0] * 0.05 + flat[0] * 0.3, n[1] - v[1] * 0.05 + flat[1] * 0.3, n[2] - v[2] * 0.05 + flat[2] * 0.3]);
      const step = 1e-4 + travelled * 1e-6;
      if (bounce === 0) {
        if (S.water || S.clear) guide.color[0] = guide.color[1] = guide.color[2] = 1;
        else for (let k = 0; k < 3; k++) guide.color[k] = max(0.02, S.color[k]);
        [guide.n[0], guide.n[1], guide.n[2]] = n;
        guide.z = travelled;
      }
      if (S.glow) {
        out[0] += tr * S.glow[0];
        out[1] += tg * S.glow[1];
        out[2] += tb * S.glow[2];
      }
      const nv = max(1e-3, -dot(n, v));
      if (S.pane && random() < S.clear) {
        // A thin window: some light bounces off, and the rest goes straight on.
        const F = 0.04 + 0.96 * (1 - nv) ** 5;
        if (random() < min(1, F * 1.9)) {
          v = unit([v[0] + 2 * nv * n[0], v[1] + 2 * nv * n[1], v[2] + 2 * nv * n[2]]);
          [x, y, z] = [px + flat[0] * step, py + flat[1] * step, pz + flat[2] * step];
        } else {
          tr *= S.tint[0];
          tg *= S.tint[1];
          tb *= S.tint[2];
          [x, y, z] = [px - flat[0] * step, py - flat[1] * step, pz - flat[2] * step];
        }
        continue;
      }
      if (S.water || (S.clear > 0 && random() < S.clear)) {
        // Water and glass: part bounces off, the rest bends and goes through.
        const ior = S.water ? 1.333 : S.ior;
        const eta = inside ? ior : 1 / ior;
        const k = 1 - eta * eta * (1 - nv * nv);
        const f0 = ((ior - 1) / (ior + 1)) ** 2;
        const c = inside ? sqrt(max(0, k)) : nv;
        const F = k < 0 ? 1 : f0 + (1 - f0) * (1 - c) ** 5;
        if (inside && !S.water) {
          const tint = S.tint.map((q) => q ** min(20, travelled));
          tr *= tint[0];
          tg *= tint[1];
          tb *= tint[2];
        }
        if (random() < F) {
          v = unit([v[0] + 2 * nv * n[0], v[1] + 2 * nv * n[1], v[2] + 2 * nv * n[2]]);
          [x, y, z] = [px + flat[0] * step, py + flat[1] * step, pz + flat[2] * step];
        } else {
          const w = eta * nv - sqrt(max(0, k));
          v = unit([eta * v[0] + w * n[0], eta * v[1] + w * n[1], eta * v[2] + w * n[2]]);
          [x, y, z] = [px - flat[0] * step, py - flat[1] * step, pz - flat[2] * step];
          if (S.water) under = !under;
        }
        continue;
      }
      if (S.metal === false && !S.foam && water && py < water.level + 0.25 && !under) {
        const t = min(1, max(0, (0.25 - (py - water.level)) / 0.23));
        for (let k = 0; k < 3; k++) S.color[k] *= 1 - 0.5 * t;
        S.rough += (0.18 - S.rough) * t * 0.8;
      }
      const rough = max(S.rough, blunt);
      const a = max(0.002, rough * rough);
      const a2 = a * a;
      const f0 = S.metal ? S.color.slice() : [0.04, 0.04, 0.04];
      const body = S.metal ? [0, 0, 0] : S.color.slice();
      const [qx, qy, qz] = [px + flat[0] * step * 4, py + flat[1] * step * 4, pz + flat[2] * step * 4];
      const soft = S.soft > 0 ? min(0.5, S.soft * 40) : 0;
      const { sheen } = S;
      const light = (l, color, way) => {
        const nl = dot(n, l);
        const wrapped = soft > 0 ? max(0, (nl + soft) / ((1 + soft) * (1 + soft))) : max(0, nl);
        if (wrapped <= 0) return;
        const h = unit([l[0] - v[0], l[1] - v[1], l[2] - v[2]]);
        const nh = max(0, dot(n, h));
        const f = (1 - max(0, dot(l, h))) ** 5;
        const spec = nl > 0 ? ggx(nh, max(a2, 3e-5)) * smith(nv, nl, a2) * nl : 0;
        const edge = sheen * (1 - nv) ** 3;
        for (let k = 0; k < 3; k++) {
          const F = f0[k] + (1 - f0[k]) * f;
          const got = (body[k] * (1 - F) * wrapped * (1 + edge)) / PI + spec * F;
          out[k] += (k === 0 ? tr : k === 1 ? tg : tb) * got * color[k] * way[k];
        }
      };
      const through = S.thin > 0 && dot(flat, toSun) < 0; // sunlight that shines through a leaf
      if (sun[0] + sun[1] + sun[2] > 0 && (through || dot(flat, toSun) > -soft)) {
        // Aim at a random point of the sun's disc, which makes real soft shadows.
        const r = 0.00465 * sqrt(random());
        const t = 2 * PI * random();
        const l = mixed(toSun, r * cos(t), r * sin(t), sqrt(1 - r * r));
        const far = through ? -8 : 0;
        let way = clearWay(qx + flat[0] * step * far, qy + flat[1] * step * far, qz + flat[2] * step * far, l, FAR);
        if (way && through) way = way.map((q) => q * (0.35 + S.thin));
        if (way && under) {
          const path = (water.level - py) / max(0.2, l[1]);
          way = way.map((q, k) => q * exp(-LOST[k] * path) * 0.97);
        }
        if (way) light(l, sun, way);
      }
      for (const lamp of lamps) {
        const at = lamp.at.map((q) => q + (random() - 0.5) * lamp.size * 2);
        const g = [at[0] - qx, at[1] - qy, at[2] - qz];
        const r2 = max(0.0025, dot(g, g));
        const r = sqrt(r2);
        const l = [g[0] / r, g[1] / r, g[2] / r];
        if (dot(n, l) <= -soft) continue;
        let k = 1 / r2;
        if (lamp.dir) {
          const c = -dot(l, lamp.dir);
          const t = min(1, max(0, (c - lamp.edge) / ((1 - lamp.edge) * 0.25)));
          k *= t * t * (3 - 2 * t);
        }
        if (k * max(...lamp.color) < 1e-6) continue;
        const way = clearWay(qx, qy, qz, l, r - lamp.size * 2);
        if (way) light(l, lamp.color.map((q) => q * k), way);
      }
      // Choose where the path goes next: off the shine, or out of the body of the material.
      const f = (1 - nv) ** 5;
      const F = f0.map((q) => q + (max(1 - rough, q) - q) * f);
      const shine = max(...F);
      const flesh = max(...body);
      const odds = S.metal ? 1 : max(0.1, min(0.9, shine / (shine + flesh)));
      let w;
      if (random() < odds) {
        // Sample only facets that can be seen (Heitz 2018).
        const [tan, bit] = sideways(n);
        const e = [-dot(v, tan), -dot(v, bit), nv];
        const vh = unit([a * e[0], a * e[1], e[2]]);
        const l2 = vh[0] * vh[0] + vh[1] * vh[1];
        const t1 = l2 > 0 ? [-vh[1] / sqrt(l2), vh[0] / sqrt(l2), 0] : [1, 0, 0];
        const t2 = cross(vh, t1);
        const r = sqrt(random());
        const phi = 2 * PI * random();
        const p1 = r * cos(phi);
        const s = 0.5 * (1 + vh[2]);
        const p2 = (1 - s) * sqrt(max(0, 1 - p1 * p1)) + s * r * sin(phi);
        const p3 = sqrt(max(0, 1 - p1 * p1 - p2 * p2));
        const nh = [0, 1, 2].map((k) => p1 * t1[k] + p2 * t2[k] + p3 * vh[k]);
        const h = unit([a * nh[0], a * nh[1], max(0, nh[2])]);
        const c = dot(e, h);
        const l = [2 * c * h[0] - e[0], 2 * c * h[1] - e[1], 2 * c * h[2] - e[2]];
        if (l[2] <= 0) return out;
        v = mixed(n, ...l);
        const g1 = (q) => (2 * q) / (q + sqrt(a2 + (1 - a2) * q * q));
        const G = g1(l[2]);
        const fh = (1 - max(0, c)) ** 5;
        w = f0.map((q) => ((q + (1 - q) * fh) * G) / odds);
        sharp = rough < 0.25;
        blunt = max(blunt, rough * 0.6);
      } else {
        const r = sqrt(random());
        const t = 2 * PI * random();
        v = mixed(n, r * cos(t), r * sin(t), sqrt(max(0, 1 - r * r)));
        w = body.map((q, k) => (q * (1 - F[k])) / (1 - odds));
        sharp = false;
        blunt = max(blunt, 0.5);
      }
      if (dot(v, flat) <= 0) return out;
      tr *= w[0];
      tg *= w[1];
      tb *= w[2];
      [x, y, z] = [px + flat[0] * step, py + flat[1] * step, pz + flat[2] * step];
      if (bounce > 1) {
        const live = min(0.95, max(tr, tg, tb));
        if (random() > live) return out;
        tr /= live;
        tg /= live;
        tb /= live;
      }
    }
    return out;
  }

  // --- the camera ---------------------------------------------------------------------------------------------------------
  const { eye, target } = view;
  const ahead = unit([target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]]);
  if (abs(ahead[1]) > 0.9999) ahead[0] += 1e-3;
  const flat = unit(cross(ahead, [0, 1, 0]));
  const upward = cross(flat, ahead);
  const [lc, ls] = [Math.cos(scene.bank), Math.sin(scene.bank)];
  const right = flat.map((v, i) => v * lc - upward[i] * ls);
  const top = upward.map((v, i) => v * lc + flat[i] * ls);
  const aspect = width / height;
  const long = lensFor(scene, aspect);
  const half = 0.018 / long;
  const [hw, hh] = aspect >= 1 ? [half, half / aspect] : [half * max(0.62, aspect), (half * max(0.62, aspect)) / aspect];
  const sharpAt = scene.focus ?? sqrt((target[0] - eye[0]) ** 2 + (target[1] - eye[1]) ** 2 + (target[2] - eye[2]) ** 2);
  const pupil = long / max(0.7, scene.aperture) / 2;

  return {
    width,
    height,
    things: P.length,
    /**
     * Adds `count` light paths to each pixel of some rows.
     * @returns {Float32Array} ten numbers a pixel: light, surface colour, direction and distance
     */
    rows(y0, y1, count, round = 0) {
      const out = new Float32Array((y1 - y0) * width * 10);
      for (let py = y0; py < y1; py++) {
        for (let px = 0; px < width; px++) {
          const at = ((py - y0) * width + px) * 10;
          for (let k = 0; k < count; k++) {
            seed = Math.imul(px * 1973 + py * 9277 + (round * 4099 + k) * 26699, 0x9e3779b1) | 1;
            random();
            const n = round * count + k;
            const u = ((px + ((n * 0.7548776662 + random() * 0.6) % 1)) / width) * 2 - 1;
            const w = 1 - ((py + ((n * 0.5698402909 + random() * 0.6) % 1)) / height) * 2;
            const dir = [0, 1, 2].map((i) => ahead[i] + right[i] * u * hw + top[i] * w * hh);
            const r = pupil * sqrt(random());
            const t = 2 * PI * random();
            const [lx, ly] = [r * cos(t), r * sin(t)];
            const start = [0, 1, 2].map((i) => eye[i] + right[i] * lx + top[i] * ly);
            const v = unit([0, 1, 2].map((i) => eye[i] + dir[i] * sharpAt - start[i]));
            pixel = py * width + px;
            const c = follow(start[0], start[1], start[2], v, 7);
            if (scene.rain || scene.snow) falling(c, u * aspect, w);
            // One lucky path must not leave a white dot.
            const peak = max(c[0], c[1], c[2]);
            const cap = 40 + 8 * max(guide.color[0], guide.color[1], guide.color[2]) * (sun[1] + 5);
            const keep = peak > cap ? cap / peak : 1;
            for (let i = 0; i < 3; i++) {
              out[at + i] += Number.isFinite(c[i]) ? c[i] * keep : 0;
              out[at + 3 + i] += guide.color[i];
              out[at + 6 + i] += guide.n[i];
            }
            out[at + 9] += min(guide.z, 1e4);
          }
        }
      }
      return out;
    },
  };
}

/** Smooths grain without blurring edges: neighbours count when they lie on the same surface. */
export function clean(light, width, height, samples) {
  const N = width * height;
  let c = new Float32Array(N * 3);
  const albedo = new Float32Array(N * 3);
  const n = new Float32Array(N * 3);
  const z = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    for (let k = 0; k < 3; k++) {
      albedo[i * 3 + k] = light[i * 10 + 3 + k] / samples;
      c[i * 3 + k] = Math.log1p(light[i * 10 + k] / samples / max(0.02, albedo[i * 3 + k]));
      n[i * 3 + k] = light[i * 10 + 6 + k] / samples;
    }
    z[i] = light[i * 10 + 9] / samples;
  }
  if (samples < 256) {
    // A lone pixel much brighter than all of its neighbours is a stray path, not a detail.
    const old = c.slice();
    const bright = (i) => old[i * 3] + old[i * 3 + 1] + old[i * 3 + 2];
    for (let y = 1; y + 1 < height; y++) {
      for (let x = 1; x + 1 < width; x++) {
        const i = y * width + x;
        const around = [i - width - 1, i - width, i - width + 1, i - 1, i + 1, i + width - 1, i + width, i + width + 1].map(bright).sort((a, b) => b - a);
        const k = (around[2] * 1.15 + 0.01) / bright(i);
        if (k < 1) for (let q = 0; q < 3; q++) c[i * 3 + q] = old[i * 3 + q] * k;
      }
    }
  }
  const kernel = [0.375, 0.25, 0.0625];
  const passes = samples >= 256 ? 1 : samples >= 64 ? 3 : 5;
  for (let p = 0; p < passes; p++) {
    const gap = 1 << p;
    const next = new Float32Array(N * 3);
    const tight = (samples >= 64 ? 0.35 : 0.8) / (p + 1);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        const sum = [0, 0, 0];
        let all = 0;
        // Wide steps are shifted a little at every pixel, or their grid would show.
        const wob = gap > 1 ? (gap >> 1) : 0;
        const [sx, sy] = wob ? [(Math.imul(x * 73 + y * 151 + p * 31, 0x9e3779b1) >>> 16) % (wob * 2 + 1) - wob, (Math.imul(x * 179 + y * 83 + p * 57, 0x85ebca6b) >>> 16) % (wob * 2 + 1) - wob] : [0, 0];
        for (let b = -2; b <= 2; b++) {
          const yy = y + b * gap + (b ? sy : 0);
          if (yy < 0 || yy >= height) continue;
          for (let a = -2; a <= 2; a++) {
            const xx = x + a * gap + (a ? sx : 0);
            if (xx < 0 || xx >= width) continue;
            const j = yy * width + xx;
            const dn = max(0, n[i * 3] * n[j * 3] + n[i * 3 + 1] * n[j * 3 + 1] + n[i * 3 + 2] * n[j * 3 + 2]);
            const wn = z[i] > 9000 ? (z[j] > 9000 ? 1 : 0) : dn ** 48;
            const wz = exp(-abs(z[i] - z[j]) / (0.012 * z[i] * gap + 1e-3));
            const dc = abs(c[i * 3] - c[j * 3]) + abs(c[i * 3 + 1] - c[j * 3 + 1]) + abs(c[i * 3 + 2] - c[j * 3 + 2]);
            const w = kernel[abs(a)] * kernel[abs(b)] * wn * wz * exp(-dc / tight) + (a === 0 && b === 0 ? 1e-6 : 0);
            for (let k = 0; k < 3; k++) sum[k] += c[j * 3 + k] * w;
            all += w;
          }
        }
        for (let k = 0; k < 3; k++) next[i * 3 + k] = sum[k] / all;
      }
    }
    c = next;
  }
  for (let i = 0; i < N * 3; i++) c[i] = Math.expm1(c[i]) * max(0.02, albedo[i]);
  return c;
}

/** Exposes and develops linear light into a picture, the same way the real-time renderer does. */
export function develop(light, width, height, stops = 0) {
  const N = width * height;
  let sum = 0;
  let all = 0;
  for (let y = 0; y < 48; y++) {
    for (let x = 0; x < 48; x++) {
      const i = min(N - 1, floor(((y + 0.5) / 48) * height) * width + floor(((x + 0.5) / 48) * width)) * 3;
      const [u, v] = [(x + 0.5) / 48 - 0.5, 0.58 - (y + 0.5) / 48];
      const w = 1 - 0.75 * sqrt((u * 1.3) ** 2 + (v * 1.2) ** 2);
      sum += Math.log2(max(1e-7, light[i] * 0.2126 + light[i + 1] * 0.7152 + light[i + 2] * 0.0722)) * w;
      all += w;
    }
  }
  const mid = sum / all;
  const ev = (0.2 / 2 ** mid) * 2 ** min(0.6, max(-2.2, (mid - 1) * 0.16)) * 2 ** stops;
  const out = new Uint8ClampedArray(N * 4);
  for (let i = 0; i < N; i++) {
    const [u, v] = [((i % width) + 0.5) / width - 0.5, (floor(i / width) + 0.5) / height - 0.5];
    const k = ev * (1 - (u * u + v * v) * 0.42);
    const c = film(light[i * 3] * k, light[i * 3 + 1] * k, light[i * 3 + 2] * k);
    for (let j = 0; j < 3; j++) out[i * 4 + j] = c[j] * 255;
    out[i * 4 + 3] = 255;
  }
  return out;
}
function film(r, g, b) {
  const curve = (x) => {
    const v = min(1, max(0, (Math.log2(max(x, 1e-10)) + 12.47393) / 16.499999));
    const [x2, x4] = [v * v, v ** 4];
    return 15.5 * x4 * x2 - 40.14 * x4 * v + 31.96 * x4 - 6.868 * x2 * v + 0.4298 * x2 + 0.1191 * v - 0.00232;
  };
  let [x, y, z] = [
    curve(0.842479062253094 * r + 0.0784335999999992 * g + 0.0792237451477643 * b),
    curve(0.0423282422610123 * r + 0.878468636469772 * g + 0.0791661274605434 * b),
    curve(0.0423756549057051 * r + 0.0784336 * g + 0.879142973793104 * b),
  ].map((v) => max(0, v) ** 1.12);
  const l = x * 0.2126 + y * 0.7152 + z * 0.0722;
  [x, y, z] = [x, y, z].map((v) => l + (v - l) * 1.14);
  return [
    1.19687900512017 * x - 0.0980208811401368 * y - 0.0990297440797205 * z,
    -0.0528968517574562 * x + 1.15190312990417 * y - 0.0989611768448433 * z,
    -0.0529716355144438 * x - 0.0980434501171241 * y + 1.15107367264116 * z,
  ].map((v) => min(1, max(0, v)));
}
