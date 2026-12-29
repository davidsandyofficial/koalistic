// Solid shapes: their volume, how their mass is spread, and the faces physics needs.
// Shapes are plain objects, so they can be copied, compared and drawn anywhere.

import { cos, sin, sqrt } from './maths.js';

const SIDES = 24; // flat sides used for round shapes in the physics

const size = (v) => (v > 1e-4 ? v : 1e-4);

export const sphere = (r) => ({ kind: 'sphere', r: size(r) });
export const box = (w, h, d) => ({ kind: 'box', w: size(w), h: size(h), d: size(d) });
/** A cylinder with round ends. `h` is the whole height, ends included. */
export const capsule = (r, h) => ({ kind: 'capsule', r: size(r), h: Math.max(size(h), 2 * size(r) + 1e-4) });
export const cylinder = (r, h) => ({ kind: 'cylinder', r: size(r), h: size(h) });
export const cone = (r, h) => ({ kind: 'cone', r: size(r), h: size(h) });
export const ground = () => ({ kind: 'ground' });
/** Several shapes stuck together: compound(shape, offset, shape, offset, ...) */
export const compound = (...parts) => {
  const list = [];
  for (let i = 0; i < parts.length; i += 2) list.push({ shape: parts[i], at: parts[i + 1] });
  return { kind: 'compound', parts: list };
};
/** Land made from a height function, `across` metres wide, sampled every `cell` metres. */
export const terrain = (height, across, cell) => {
  const n = Math.min(513, Math.max(3, Math.round(across / cell) + 1));
  const step = across / (n - 1);
  const heights = new Float64Array(n * n);
  let low = Infinity;
  let high = -Infinity;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const y = height(-across / 2 + i * step, -across / 2 + j * step);
      heights[j * n + i] = y;
      if (y < low) low = y;
      if (y > high) high = y;
    }
  }
  return { kind: 'terrain', across, n, step, heights, low, high };
};
/**
 * Endless land from a height function, with gullies up to `depth` deep. A route gives the
 * middle of a road at each z, as how far across and how high, and the land shapes itself to it.
 */
const lands = new WeakMap(); // land made before, by its height function
/** The same functions and numbers always give the very same land, so a game that starts again has it ready. */
export function landscape(height, depth = 0, route = null, width = 7) {
  if (!lands.has(height)) lands.set(height, []);
  const made = lands.get(height);
  const wide = route ? width : 0;
  const deep = Math.max(0, depth);
  let land = made.find((l) => l.depth === deep && l.route === route && l.width === wide);
  if (!land) made.push((land = { kind: 'landscape', height, depth: deep, route, width: wide, tiles: new Map(), names: [height.name, route?.name ?? ''] }));
  return land;
}
export const model = (file, tall) => ({ kind: 'model', file, tall: size(tall) });

/** Land has no far side, and holds up whatever is on it. */
export const isLand = (s) => s.kind === 'ground' || s.kind === 'terrain' || s.kind === 'landscape';

/** A short name that two identical shapes share, used to draw each mesh only once. */
export function shapeKey(s) {
  if (s.kind === 'compound') return `compound(${s.parts.map((p) => `${shapeKey(p.shape)}@${p.at}`).join()})`;
  if (s.kind === 'terrain' || s.kind === 'landscape') return (s.key ??= `terrain${(terrains += 1)}`);
  return Object.values(s).filter((v) => typeof v !== 'object').join();
}
let terrains = 0;

// --- solid geometry -----------------------------------------------------------

const ring = (r, y) => Array.from({ length: SIDES }, (_, i) => {
  const a = (2 * Math.PI * i) / SIDES;
  return [r * cos(a), y, -r * sin(a)];
});

function facesOf(shape) {
  if (shape.kind === 'box') {
    const [x, y, z] = [shape.w / 2, shape.h / 2, shape.d / 2];
    const points = [[-x, -y, -z], [x, -y, -z], [x, y, -z], [-x, y, -z], [-x, -y, z], [x, -y, z], [x, y, z], [-x, y, z]];
    return { points, faces: [[1, 0, 3, 2], [4, 5, 6, 7], [0, 4, 7, 3], [5, 1, 2, 6], [3, 7, 6, 2], [0, 1, 5, 4]] };
  }
  const h = shape.h / 2;
  // The flat sides sit so that the solid has the same volume as the round one.
  const r = shape.r * sqrt((2 * Math.PI) / (SIDES * sin((2 * Math.PI) / SIDES)));
  const low = ring(r, -h);
  const next = (i) => (i + 1) % SIDES;
  const base = low.map((_, i) => SIDES - 1 - i);
  if (shape.kind === 'cone') {
    return { points: [...low, [0, h, 0]], faces: [base, ...low.map((_, i) => [i, next(i), SIDES])] };
  }
  return {
    points: [...low, ...ring(r, h)],
    faces: [base, low.map((_, i) => SIDES + i), ...low.map((_, i) => [i, next(i), SIDES + next(i), SIDES + i])],
  };
}

/** Rings of flat sides for a ball, or for a rod with round ends. */
function ballOf(r, half) {
  const [sides, bands] = [14, 6];
  const points = [];
  const faces = [];
  const level = (k, up) => {
    const a = (Math.PI * k) / bands;
    points.push(...Array.from({ length: sides }, (_, i) => {
      const t = (2 * Math.PI * i) / sides;
      return [r * sin(a) * cos(t), up - r * cos(a), -r * sin(a) * sin(t)];
    }));
  };
  for (let k = 1; k < bands; k++) {
    if (k <= bands / 2) level(k, -half);
    if (k >= bands / 2 && (half > 0 || k > bands / 2)) level(k, half);
  }
  const rows = points.length / sides;
  points.push([0, -half - r, 0], [0, half + r, 0]);
  const [low, high] = [points.length - 2, points.length - 1];
  for (let i = 0; i < sides; i++) {
    const j = (i + 1) % sides;
    faces.push([low, j, i], [high, (rows - 1) * sides + i, (rows - 1) * sides + j]);
    for (let k = 0; k + 1 < rows; k++) faces.push([k * sides + i, k * sides + j, (k + 1) * sides + j, (k + 1) * sides + i]);
  }
  // Flat sides cut the corners, so make up for the volume they lose.
  const want = (4 / 3) * Math.PI * r * r * r + 2 * half * Math.PI * r * r;
  let grow = 1;
  for (let i = 0; i < 4; i++) grow *= 1 + (want / measure(points.map((p) => [p[0] * grow, p[1] * grow, p[2] * grow]), faces).volume - 1) / 3;
  return { points: points.map((p) => [p[0] * grow, p[1] * grow, p[2] * grow]), faces };
}

/**
 * The flat-faced solids a shape is made of, in the space it is drawn in. `curve` says how to
 * light the outside of the ones that are really round.
 */
export function flatten(shape, models) {
  const lump = (made, more) => ({ ...made, volume: measure(made.points, made.faces).volume, box: false, curve: null, ...more });
  const move = (l, at) => ({ ...l, points: l.points.map((p) => [p[0] + at[0], p[1] + at[1], p[2] + at[2]]), curve: l.curve && { ...l.curve, at: l.curve.at.map((v, k) => v + at[k]) } });
  if (isLand(shape)) return [];
  if (shape.kind === 'compound') return shape.parts.flatMap((p) => flatten(p.shape, models).map((l) => move(l, p.at)));
  if (shape.kind === 'model') {
    const found = models?.get(shape.file);
    if (!found) throw new Error(`the model "${shape.file}" has not been loaded`);
    const k = shape.tall / found.height;
    return found.hulls.map((h) => lump({ points: h.points.map((p) => p.map((v) => v * k)), faces: h.faces }));
  }
  if (shape.kind === 'sphere') return [lump(ballOf(shape.r, 0), { curve: { kind: 'round', at: [0, 0, 0], half: 0 } })];
  if (shape.kind === 'capsule') return [lump(ballOf(shape.r, shape.h / 2 - shape.r), { curve: { kind: 'round', at: [0, 0, 0], half: shape.h / 2 - shape.r } })];
  const made = lump(facesOf(shape), { box: shape.kind === 'box' });
  if (shape.kind === 'cylinder') return [{ ...made, curve: { kind: 'tube', at: [0, 0, 0], lean: 0 } }];
  // A cone is drawn around its centre of mass, a quarter of the way up.
  if (shape.kind === 'cone') return [move({ ...made, curve: { kind: 'tube', at: [0, 0, 0], lean: shape.r / shape.h } }, [0, shape.h / 4, 0])];
  return [made];
}

/** Several pieces that still hold together, moving as one. `at` is where each one's middle is. */
export function clump(solids, at) {
  if (solids.length === 1) return solids[0];
  const made = fuse(solids.map((s, i) => ({ ...s, centre: at[i] })));
  let fluid = null;
  Object.defineProperty(made, 'fluid', { get: () => (fluid ??= floats(made)) });
  return made;
}

const minus = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const crossed = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dotted = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Volume, centre and spread of a solid made of flat faces, by adding up tetrahedra. */
function measure(points, faces) {
  let volume = 0;
  const centre = [0, 0, 0];
  const c = [0, 0, 0, 0, 0, 0]; // xx yy zz xy yz zx
  for (const face of faces) {
    for (let i = 1; i + 1 < face.length; i++) {
      const [a, b, d] = [points[face[0]], points[face[i]], points[face[i + 1]]];
      const v = dotted(a, crossed(b, d)) / 6;
      volume += v;
      for (let k = 0; k < 3; k++) centre[k] += (v * (a[k] + b[k] + d[k])) / 4;
      const s = (p, q) => (v / 20) * ((a[p] + b[p] + d[p]) * (a[q] + b[q] + d[q]) + a[p] * a[q] + b[p] * b[q] + d[p] * d[q]);
      c[0] += s(0, 0);
      c[1] += s(1, 1);
      c[2] += s(2, 2);
      c[3] += s(0, 1);
      c[4] += s(1, 2);
      c[5] += s(2, 0);
    }
  }
  return { volume, centre: centre.map((v) => v / volume), c };
}

/** Turns second moments about the origin into an inertia matrix per kilogram about the centre. */
function inertiaFrom({ volume, centre: [x, y, z], c }) {
  const [xx, yy, zz, xy, yz, zx] = c.map((v) => v / volume);
  const [cx, cy, cz] = [xx - x * x, yy - y * y, zz - z * z];
  const [cxy, cyz, czx] = [xy - x * y, yz - y * z, zx - z * x];
  return [cy + cz, -cxy, -czx, -cxy, cx + cz, -cyz, -czx, -cyz, cx + cy];
}

/** Packs a convex solid into flat arrays with outward face normals. */
export function makeHull(points, faces) {
  const normals = [];
  const offsets = [];
  const edges = new Map();
  const directions = [];
  for (const face of faces) {
    let n = [0, 0, 0];
    for (let i = 1; i + 1 < face.length; i++) {
      const t = crossed(minus(points[face[i]], points[face[0]]), minus(points[face[i + 1]], points[face[0]]));
      n = [n[0] + t[0], n[1] + t[1], n[2] + t[2]];
    }
    const len = sqrt(dotted(n, n));
    n = [n[0] / len, n[1] / len, n[2] / len];
    normals.push(...n);
    offsets.push(dotted(n, points[face[0]]));
    face.forEach((a, i) => {
      const b = face[(i + 1) % face.length];
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      if (edges.has(key)) return;
      const e = minus(points[b], points[a]);
      const l = sqrt(dotted(e, e));
      const d = [e[0] / l, e[1] / l, e[2] / l];
      let same = directions.findIndex((o) => Math.abs(Math.abs(dotted(o, d)) - 1) < 1e-9);
      if (same < 0) same = directions.push(d) - 1;
      edges.set(key, [Math.min(a, b), Math.max(a, b), same]);
    });
  }
  return { points: Float64Array.from(points.flat()), faces, normals: Float64Array.from(normals), offsets: Float64Array.from(offsets), edges: [...edges.values()], directions: Float64Array.from(directions.flat()) };
}

const spread = (x, y, z) => [x, 0, 0, 0, y, 0, 0, 0, z];

/**
 * Works out everything the physics needs from a shape: parts to collide with, centred on the
 * centre of mass, plus volume, inertia per kilogram, outer radius and points for buoyancy.
 */
export function solid(shape, models) {
  const made = solidOf(shape, models);
  if (!made.fluid) made.fluid = floats(made);
  return made;
}

function solidOf(shape, models) {
  if (isLand(shape)) {
    return { endless: true, parts: [{ type: shape.kind, land: shape, at: [0, 0, 0] }], volume: Infinity, spread: spread(1, 1, 1), centre: [0, 0, 0], radius: Infinity, face: 1, drag: 0, fluid: [] };
  }
  if (shape.kind === 'sphere') {
    const { r } = shape;
    const i = 0.4 * r * r;
    return { parts: [{ type: 'round', at: [0, 0, 0], half: 0, r }], volume: (4 / 3) * Math.PI * r * r * r, spread: spread(i, i, i), centre: [0, 0, 0], radius: r, face: Math.PI * r * r, drag: 0.47 };
  }
  if (shape.kind === 'capsule') {
    const { r } = shape;
    const half = shape.h / 2 - r;
    const [tube, ball] = [2 * half * Math.PI * r * r, (4 / 3) * Math.PI * r * r * r];
    const volume = tube + ball;
    const up = (tube * r * r) / 2 + ball * 0.4 * r * r;
    const side = tube * ((r * r) / 4 + (half * half) / 3) + ball * (0.4 * r * r + half * half + 0.75 * half * r);
    return { parts: [{ type: 'round', at: [0, 0, 0], half, r }], volume, spread: spread(side / volume, up / volume, side / volume), centre: [0, 0, 0], radius: half + r, face: Math.PI * r * r + 4 * r * half, drag: 0.7 };
  }
  if (shape.kind === 'compound') return join(shape, models);
  if (shape.kind === 'model') {
    const found = models?.get(shape.file);
    if (!found) throw new Error(`the model "${shape.file}" has not been loaded`);
    const k = shape.tall / found.height;
    const hulls = found.hulls.map((h) => ({ points: h.points.map((p) => p.map((v) => v * k)), faces: h.faces }));
    return fuse(hulls.map((h) => flat(h.points, h.faces, 1)));
  }
  if (shape.kind === 'shard') {
    const made = flat(shape.points, shape.faces, 1.05);
    if (shape.box) made.parts[0].even = [shape.box[0] / 2, shape.box[1] / 2, shape.box[2] / 2, 0];
    else made.parts[0].crumb = true;
    return made;
  }
  const { points, faces } = facesOf(shape);
  const made = flat(points, faces, { box: 1.05, cylinder: 0.82, cone: 0.6 }[shape.kind]);
  // Even shapes can say how far they reach in any direction without looking at every corner.
  if (shape.kind === 'box') made.parts[0].even = [shape.w / 2, shape.h / 2, shape.d / 2, 0];
  if (shape.kind === 'cylinder' || shape.kind === 'cone') made.parts[0].turns = shape.r;
  if (shape.kind === 'cylinder') made.parts[0].even = [0, shape.h / 2, 0, sqrt(points[0][0] * points[0][0] + points[0][2] * points[0][2])];
  return made;
}

function flat(points, faces, drag) {
  const m = measure(points, faces);
  const moved = points.map((p) => minus(p, m.centre));
  const radius = Math.max(...moved.map((p) => sqrt(dotted(p, p))));
  const across = [0, 1, 2].map((k) => Math.max(...moved.map((p) => p[k])) - Math.min(...moved.map((p) => p[k])));
  const face = (across[0] * across[1] + across[1] * across[2] + across[2] * across[0]) / 3;
  return { parts: [{ type: 'hull', at: [0, 0, 0], hull: makeHull(moved, faces), radius }], volume: m.volume, spread: inertiaFrom(m), centre: m.centre, radius, face, drag };
}

function join(shape, models) {
  return fuse(shape.parts.map((p) => {
    const s = solidOf(p.shape, models);
    if (s.endless) throw new Error('land can\'t be part of a compound');
    // A part is placed by its centre of mass, as a body is; for a cone that isn't its middle.
    const c = p.shape.kind === 'cone' ? [0, 0, 0] : s.centre;
    return { ...s, centre: [c[0] + p.at[0], c[1] + p.at[1], c[2] + p.at[2]] };
  }));
}

function fuse(pieces) {
  if (pieces.length === 1) return pieces[0];
  const volume = pieces.reduce((sum, s) => sum + s.volume, 0);
  const centre = [0, 1, 2].map((k) => pieces.reduce((sum, s) => sum + s.centre[k] * s.volume, 0) / volume);
  const I = Array(9).fill(0);
  const parts = [];
  let radius = 0;
  for (const s of pieces) {
    const d = minus(s.centre, centre);
    const d2 = dotted(d, d);
    const w = s.volume / volume;
    for (let i = 0; i < 9; i++) {
      const [row, col] = [(i / 3) | 0, i % 3];
      I[i] += w * (s.spread[i] + (row === col ? d2 : 0) - d[row] * d[col]);
    }
    for (const part of s.parts) parts.push({ ...part, at: [part.at[0] + d[0], part.at[1] + d[1], part.at[2] + d[2]] });
    radius = Math.max(radius, sqrt(d2) + s.radius);
  }
  return { parts, volume, spread: I, centre, radius, face: pieces.reduce((sum, s) => sum + s.face, 0) * 0.8, drag: Math.max(...pieces.map((s) => s.drag)) };
}

const insideHull = (hull, p) => hull.offsets.every((d, i) => hull.normals[i * 3] * p[0] + hull.normals[i * 3 + 1] * p[1] + hull.normals[i * 3 + 2] * p[2] <= d);
const insidePart = (part, p) => {
  const q = minus(p, part.at);
  if (part.type === 'hull') return insideHull(part.hull, q);
  const y = q[1] - Math.min(part.half, Math.max(-part.half, q[1]));
  return q[0] * q[0] + y * y + q[2] * q[2] <= part.r * part.r;
};

/** Little cells of volume that water pushes on. */
function floats(s) {
  const N = 5;
  const low = [Infinity, Infinity, Infinity];
  const high = [-Infinity, -Infinity, -Infinity];
  for (const part of s.parts) {
    for (let k = 0; k < 3; k++) {
      const reach = part.type === 'hull' ? null : part.r + (k === 1 ? part.half : 0);
      const values = reach === null ? part.hull.points.filter((_, i) => i % 3 === k) : [-reach, reach];
      low[k] = Math.min(low[k], part.at[k] + Math.min(...values));
      high[k] = Math.max(high[k], part.at[k] + Math.max(...values));
    }
  }
  const cells = [];
  for (let i = 0; i < N * N * N; i++) {
    const p = [i % N, ((i / N) | 0) % N, (i / (N * N)) | 0].map((v, k) => low[k] + ((v + 0.5) / N) * (high[k] - low[k]));
    if (s.parts.some((part) => insidePart(part, p))) cells.push(p);
  }
  if (!cells.length) cells.push([0, 0, 0]);
  // Shift the cells so that a level object floats level.
  const mid = [0, 1, 2].map((k) => cells.reduce((sum, p) => sum + p[k], 0) / cells.length);
  return Object.assign(cells.map((p) => minus(p, mid)), { size: [0, 1, 2].map((k) => (high[k] - low[k]) / N) });
}
