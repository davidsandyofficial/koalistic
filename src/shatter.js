// Cuts solid things into the pieces they break into.
//
// A thing is cut once, before the game starts, so breaking costs nothing until it happens and
// goes the same way on every computer. Pieces are convex cells around scattered points (a
// Voronoi diagram): stretched along the grain for wood, crowded round a middle for a sheet of
// glass, and laid in courses along the mortar for brick. The idea of cells held together by
// links that crack comes from Overclock.js and NVIDIA Blast; the code is Koalistic's own.

import { cos, sin, sqrt } from './maths.js';
import { flatten, solid } from './shapes.js';

const { min, max, abs, floor, round, PI } = Math;
const BRICK = [0.23, 0.92 / 12]; // the size of a brick in the brick picture, mortar included

/** Repeatable random numbers from 0 to 1. */
function dice(seed) {
  let a = (seed * 0x9e3779b1) | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const less = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

/** Keeps the side of a solid where n.p <= d, and closes the cut with a new face. */
function slice(faces, n, d, to, tiny) {
  const kept = [];
  const rim = [];
  const note = (p) => {
    if (!rim.some((q) => abs(q[0] - p[0]) + abs(q[1] - p[1]) + abs(q[2] - p[2]) < tiny)) rim.push(p);
  };
  for (const f of faces) {
    const next = [];
    for (let i = 0; i < f.points.length; i++) {
      const p = f.points[i];
      const q = f.points[(i + 1) % f.points.length];
      const a = dot(n, p) - d;
      const b = dot(n, q) - d;
      if (a <= 0) next.push(p);
      if (a === 0) note(p);
      if ((a < 0 && b > 0) || (a > 0 && b < 0)) {
        const t = a / (a - b);
        const m = [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t];
        next.push(m);
        note(m);
      }
    }
    if (next.length > 2) kept.push({ points: next, to: f.to });
  }
  if (rim.length > 2 && kept.length) kept.push({ points: around(rim, n), to });
  return kept;
}

/** Puts the corners of a flat face in order, anticlockwise seen from the side n points to. */
function around(points, n) {
  const c = [0, 1, 2].map((k) => points.reduce((s, p) => s + p[k], 0) / points.length);
  const u = less(points[0], c);
  const v = cross(n, u);
  // A cheap stand-in for the angle that sorts the same way.
  const turn = (p) => {
    const w = less(p, c);
    const [x, y] = [dot(w, u) * sqrt(dot(v, v)), dot(w, v) * sqrt(dot(u, u))];
    const s = abs(x) + abs(y);
    const k = s === 0 ? 0 : x / s;
    return y < 0 ? 3 + k : 1 - k;
  };
  return points.map((p) => [turn(p), p]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
}

const areaOf = (points) => {
  let n = [0, 0, 0];
  for (let i = 1; i + 1 < points.length; i++) {
    const t = cross(less(points[i], points[0]), less(points[i + 1], points[0]));
    n = [n[0] + t[0], n[1] + t[1], n[2] + t[2]];
  }
  return sqrt(dot(n, n)) / 2;
};

/** Turns loose faces into a solid with shared corners, dropping slivers. */
function tidy(faces, tiny) {
  const points = [];
  const out = [];
  for (const f of faces) {
    const ids = [];
    for (const p of f.points) {
      let i = points.findIndex((q) => abs(q[0] - p[0]) + abs(q[1] - p[1]) + abs(q[2] - p[2]) < tiny);
      if (i < 0) i = points.push(p) - 1;
      if (!ids.includes(i)) ids.push(i);
    }
    if (ids.length > 2) {
      const area = areaOf(ids.map((i) => points[i]));
      if (area > tiny * tiny) out.push({ ids, to: f.to, area });
    }
  }
  return { points, faces: out };
}

/** Points inside a solid, spread out the way its material breaks. */
function scatter(faces, box, n, style, random) {
  const [low, high] = box;
  const size = less(high, low);
  // A plate or a stick is cut right through, so its thin directions don't count.
  let wide = [0, 1, 2];
  let gap = 0;
  for (;;) {
    let room = 1;
    for (const k of wide) room *= size[k];
    gap = wide.length === 3 ? cube(room / n) : wide.length === 2 ? sqrt(room / n) : room / n;
    const thick = wide.filter((k) => size[k] > gap * 0.75);
    if (thick.length === wide.length || !thick.length) break;
    wide = thick;
  }
  const planes = faces.map((f) => {
    const m = cross(less(f.points[1], f.points[0]), less(f.points[2], f.points[0]));
    return [m, dot(m, f.points[0])];
  });
  const inside = (p) => planes.every(([m, d]) => dot(m, p) <= d);
  const middle = [0, 1, 2].map((k) => (low[k] + high[k]) / 2);
  const sheet = style === 'glass' && wide.length === 2;
  const eye = middle.map((v, k) => (wide.includes(k) ? v + (random() - 0.5) * size[k] * 0.3 : v));
  const reach = sheet ? sqrt(size[wide[0]] * size[wide[0]] + size[wide[1]] * size[wide[1]]) / 2 : 0;
  const one = () => {
    for (let tries = 0; tries < 60; tries++) {
      const p = middle.slice();
      if (sheet) {
        // Glass breaks into slivers where it is hit and into long blades further out.
        const [r, a] = [reach * random() * (0.25 + 0.75 * random()), random() * 2 * PI];
        p[wide[0]] = eye[wide[0]] + r * cos(a);
        p[wide[1]] = eye[wide[1]] + r * sin(a);
      } else for (const k of wide) p[k] = low[k] + random() * size[k];
      if (inside(p)) return p;
    }
    return null;
  };
  const seeds = [];
  while (seeds.length < n) {
    // The best of a few throws: even enough to have no crumbs, uneven enough to look broken.
    let best = null;
    let far = -1;
    for (let t = 0; t < (sheet ? 2 : 4); t++) {
      const p = one();
      if (!p) continue;
      let near = Infinity;
      for (const s of seeds) near = min(near, dot(less(p, s), less(p, s)));
      if (near > far) [far, best] = [near, p];
    }
    if (!best) break;
    if (far < 1e-12 && seeds.length) break;
    seeds.push(best);
  }
  return seeds;
}

/** Cube root, from sums that every computer does alike. */
function cube(x) {
  let y = max(1e-4, x < 1 ? sqrt(x) : x / 2);
  for (let i = 0; i < 60; i++) y = (2 * y + x / (y * y)) / 3;
  return y;
}

/** The cell around each seed. */
function cells(faces, seeds, tiny) {
  return seeds.map((s, i) => {
    let mine = faces;
    let far = 0;
    const measure = () => {
      far = 0;
      for (const f of mine) for (const p of f.points) far = max(far, dot(less(p, s), less(p, s)));
    };
    measure();
    const others = seeds.map((q, j) => [dot(less(q, s), less(q, s)), j]).filter(([, j]) => j !== i).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    for (const [d2, j] of others) {
      if (d2 > 4 * far) break; // too far away to matter, and so are all the rest
      const q = seeds[j];
      const n = less(q, s);
      const l = sqrt(d2);
      const u = [n[0] / l, n[1] / l, n[2] / l];
      mine = slice(mine, u, dot(u, [(s[0] + q[0]) / 2, (s[1] + q[1]) / 2, (s[2] + q[2]) / 2]), j, tiny);
      if (!mine.length) break;
      measure();
    }
    return mine;
  });
}

/** Lays a box out in courses of bricks, with enough bricks to a piece that there are at most n or so. */
function courses(box, n) {
  let [across, tall] = [1, 1];
  for (;;) {
    const out = lay(box, across, tall);
    if (out.length <= max(2, n * 1.1) || across > 400) return out;
    if (BRICK[1] * tall <= BRICK[0] * across * 0.6) tall++;
    else across++;
  }
}

function lay([low, high], across, tall) {
  const size = less(high, low);
  const [long, deep] = size[0] >= size[2] ? [0, 2] : [2, 0];
  const layers = max(1, min(4, round(size[deep] / (BRICK[0] * across * 1.2))));
  const lines = (from, to, step, start) => {
    const at = [from];
    for (let i = floor((from - start) / step) - 1; start + i * step < to; i++) {
      const v = start + i * step;
      if (v > at[at.length - 1] + step * 0.2 && v < to - step * 0.2) at.push(v);
    }
    at.push(to);
    return at;
  };
  const out = [];
  const rows = lines(low[1], high[1], BRICK[1] * tall, 0);
  for (let r = 0; r + 1 < rows.length; r++) {
    // Every other course starts half a brick along, as in the picture and in real walls.
    const course = floor((rows[r] + rows[r + 1]) / 2 / (BRICK[1] * tall));
    const step = BRICK[0] * across;
    const cols = lines(low[long], high[long], step, course % 2 ? step / 2 : 0);
    for (let c = 0; c + 1 < cols.length; c++) {
      for (let k = 0; k < layers; k++) {
        const a = [0, rows[r], 0];
        const b = [0, rows[r + 1], 0];
        [a[long], b[long]] = [cols[c], cols[c + 1]];
        [a[deep], b[deep]] = [low[deep] + (size[deep] * k) / layers, low[deep] + (size[deep] * (k + 1)) / layers];
        out.push([a, b]);
      }
    }
  }
  return out;
}

const boxFaces = ([a, b]) => {
  const p = [[a[0], a[1], a[2]], [b[0], a[1], a[2]], [b[0], b[1], a[2]], [a[0], b[1], a[2]], [a[0], a[1], b[2]], [b[0], a[1], b[2]], [b[0], b[1], b[2]], [a[0], b[1], b[2]]];
  return [[1, 0, 3, 2], [4, 5, 6, 7], [0, 4, 7, 3], [5, 1, 2, 6], [3, 7, 6, 2], [0, 1, 5, 4]].map((f) => f.map((i) => p[i]));
};

const overlap = (a, b) => [0, 1, 2].map((k) => min(a[1][k], b[1][k]) - max(a[0][k], b[0][k]));
const boundsOf = (points) => [[0, 1, 2].map((k) => points.reduce((m, p) => min(m, p[k]), Infinity)), [0, 1, 2].map((k) => points.reduce((m, p) => max(m, p[k]), -Infinity))];

let made = 0;

/**
 * Cuts a shape into about `count` pieces.
 *
 *   pieces  { shape, centre, volume }: a `shard` shape, drawn in the frame of the whole thing,
 *           and the centre of mass it has there
 *   links   { a, b, area, at }: which pieces hold each other, over how many square metres
 *   middle  the centre of mass of the whole thing, in the same frame
 */
export function cut(shape, count, material, seed = 1, models) {
  const random = dice(seed);
  const whole = solid(shape, models);
  const lumps = flatten(shape, models);
  const pieces = [];
  const links = [];
  const total = lumps.reduce((s, l) => s + l.volume, 0);
  const style = material.pattern === 'wood' || material.pattern === 'bark' ? 'wood' : material.clear > 0.3 || material.name === 'glass' ? 'glass' : material.pattern === 'brick' ? 'brick' : 'stone';
  lumps.forEach((lump, part) => {
    const box = boundsOf(lump.points);
    const size = less(box[1], box[0]);
    const tiny = 1e-6 * max(size[0], size[1], size[2]);
    const n = max(1, round((count * lump.volume) / total));
    const first = pieces.length;
    const long = size[0] >= size[1] && size[0] >= size[2] ? 0 : size[1] >= size[2] ? 1 : 2;
    let found;
    if (style === 'brick' && lump.box) {
      const laid = courses(box, n);
      found = laid.map((b, i) => ({ box: less(b[1], b[0]), faces: boxFaces(b).map((points, f) => {
        // Which neighbours lie against this face, and over how much of it.
        const [axis, side] = [[2, 0], [2, 1], [0, 0], [0, 1], [1, 1], [1, 0]][f];
        const at = b[side][axis];
        const beside = [];
        laid.forEach((o, j) => {
          if (j === i || abs(o[1 - side][axis] - at) > tiny * 10) return;
          const q = overlap(b, o);
          const [u, v] = [q[(axis + 1) % 3], q[(axis + 2) % 3]];
          if (u > tiny * 10 && v > tiny * 10) beside.push([j, u * v]);
        });
        return { points, to: beside.length ? beside[0][0] : -1, beside };
      }) }));
    } else {
      // Wood cracks along its grain, which runs the long way: cut a squashed copy, then stretch it back.
      const k = style === 'wood' ? 0.22 : 1;
      const squash = (p, s) => p.map((v, a) => (a === long ? v * s : v));
      const faces = lump.faces.map((f) => ({ points: f.map((i) => squash(lump.points[i], k)), to: -1 }));
      const seeds = n < 2 ? [] : scatter(faces, [squash(box[0], k), squash(box[1], k)], n, style, random);
      found = (seeds.length < 2 ? [faces] : cells(faces, seeds, tiny)).map((c) => ({ faces: c.map((f) => ({ ...f, points: f.points.map((p) => squash(p, 1 / k)) })) }));
    }
    const at = []; // where each cell ended up in the list, since slivers are left out
    for (const cell of found) {
      const neat = tidy(cell.faces, tiny * 4);
      const s = neat.faces.length < 4 ? null : { kind: 'shard', points: neat.points, faces: neat.faces.map((f) => f.ids), curves: neat.faces.map((f) => (f.to < 0 ? lump.curve : null)), beside: null, grain: long, box: cell.box ?? null, key: `shard${(made += 1)}` };
      const body = s && solid(s);
      if (!body || !(body.volume > (1e-5 * lump.volume) / n)) {
        at.push(-1);
        continue;
      }
      at.push(pieces.length);
      pieces.push({ shape: s, centre: body.centre, volume: body.volume, part });
      cell.neat = neat;
    }
    found.forEach((cell, i) => {
      if (at[i] < 0) return;
      const met = cell.box ? cell.faces.map((f) => f.beside.map((q) => at[q[0]])) : cell.neat.faces.map((f) => (f.to < 0 ? [] : [at[f.to]]));
      pieces[at[i]].shape.beside = met;
      const seen = new Map();
      const add = (j, area, points) => {
        if (at[j] === undefined || at[j] < 0 || at[j] <= at[i]) return;
        const mid = [0, 1, 2].map((k) => points.reduce((s, p) => s + p[k], 0) / points.length);
        const link = seen.get(j);
        if (link) link.area += area;
        else {
          seen.set(j, { a: at[i], b: at[j], area, at: mid });
          links.push(seen.get(j));
        }
      };
      if (cell.box) for (const f of cell.faces) for (const [j, area] of f.beside) add(j, area, [pieces[at[i]].centre, pieces[at[j]]?.centre ?? f.points[0]]);
      else for (const f of cell.neat.faces) if (f.to >= 0) add(f.to, f.area, f.ids.map((p) => cell.neat.points[p]));
    });
    // Parts of a compound are glued where they meet.
    const bounds = pieces.map((p) => boundsOf(p.shape.points));
    for (let i = 0; i < first; i++) {
      for (let j = first; j < pieces.length; j++) {
        const q = overlap(bounds[i], bounds[j]);
        if (q.some((v) => v < -0.004)) continue;
        const [x, y] = q.sort((a, b) => b - a);
        const area = max(x, 0) * max(y, 0);
        if (area > 0) links.push({ a: i, b: j, area, at: [0, 1, 2].map((k) => (max(bounds[i][0][k], bounds[j][0][k]) + min(bounds[i][1][k], bounds[j][1][k])) / 2) });
      }
    }
  });
  const middle = shape.kind === 'compound' || shape.kind === 'model' ? whole.centre : [0, 0, 0];
  return { pieces, links, middle, style };
}

/**
 * One shape to draw for several pieces that still hold together, without the faces between
 * them. `held` is where each piece comes in its thing, the way `beside` counts them.
 */
export function gather(shapes, held) {
  if (shapes.length === 1) return shapes[0];
  const here = new Set(held);
  const out = { kind: 'shard', points: [], faces: [], curves: [], beside: null, grain: shapes[0].grain, box: null, key: shapes.map((s) => s.key).join('+') };
  for (const s of shapes) {
    const from = out.points.length;
    out.points.push(...s.points);
    s.faces.forEach((f, i) => {
      if (s.beside[i].length && s.beside[i].every((k) => here.has(k))) return;
      out.faces.push(f.map((k) => k + from));
      out.curves.push(s.curves[i]);
    });
  }
  return out;
}
