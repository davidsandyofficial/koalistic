// Finds where two solid parts touch. Every part here is already in world space.
//
// Each function calls out(nx, ny, nz, px, py, pz, gap, id): the normal points from A to B,
// gap is the distance between the surfaces (negative when they overlap), and id names the
// point, so that the solver can carry its memory over to the next tick.

import { CELL, endlessAt } from './land.js';

const { abs, sqrt, min, max } = Math;
const sq = (x) => x * x; // ** may differ between browsers

/** Closest points of two segments; returns how far along each, in `near`. */
const near = [0, 0];
function closestSegments(p, u, q, v) {
  const rx = p[0] - q[0];
  const ry = p[1] - q[1];
  const rz = p[2] - q[2];
  const a = u[0] * u[0] + u[1] * u[1] + u[2] * u[2];
  const e = v[0] * v[0] + v[1] * v[1] + v[2] * v[2];
  const f = v[0] * rx + v[1] * ry + v[2] * rz;
  const c = u[0] * rx + u[1] * ry + u[2] * rz;
  const clamp = (t) => min(1, max(0, t));
  if (a <= 1e-12 && e <= 1e-12) return void (near[0] = near[1] = 0);
  if (a <= 1e-12) return void ((near[0] = 0), (near[1] = clamp(f / e)));
  if (e <= 1e-12) return void ((near[1] = 0), (near[0] = clamp(-c / a)));
  const b = u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  const d = a * e - b * b;
  let s = d > 1e-9 * a * e ? clamp((b * f - c * e) / d) : 0.5;
  let t = (b * s + f) / e;
  if (t < 0) [t, s] = [0, clamp(-c / a)];
  else if (t > 1) [t, s] = [1, clamp((b - c) / a)];
  near[0] = s;
  near[1] = t;
}

function pointPair(ax, ay, az, ra, bx, by, bz, rb, margin, out, id) {
  let nx = bx - ax;
  let ny = by - ay;
  let nz = bz - az;
  const d = sqrt(nx * nx + ny * ny + nz * nz);
  const gap = d - ra - rb;
  if (gap > margin) return;
  if (d > 1e-9) {
    nx /= d;
    ny /= d;
    nz /= d;
  } else [nx, ny, nz] = [0, 1, 0];
  const m = ra + gap / 2;
  out(nx, ny, nz, ax + nx * m, ay + ny * m, az + nz * m, gap, id);
}

export function roundRound(A, B, margin, out) {
  if (A.half === 0 && B.half === 0) return pointPair(...A.p, A.r, ...B.p, B.r, margin, out, 0);
  const { p, u } = A;
  const { p: q, u: v } = B;
  // Side by side capsules touch along a line, so give them two points to rest on.
  const cross = sq(u[1] * v[2] - u[2] * v[1]) + sq(u[2] * v[0] - u[0] * v[2]) + sq(u[0] * v[1] - u[1] * v[0]);
  const a = u[0] * u[0] + u[1] * u[1] + u[2] * u[2];
  const e = v[0] * v[0] + v[1] * v[1] + v[2] * v[2];
  if (a > 1e-12 && e > 1e-12 && cross < 1e-4 * a * e) {
    const along = (x) => ((x[0] - p[0]) * u[0] + (x[1] - p[1]) * u[1] + (x[2] - p[2]) * u[2]) / a;
    const [s0, s1] = [along(q), along([q[0] + v[0], q[1] + v[1], q[2] + v[2]])];
    const [lo, hi] = [max(0, min(s0, s1)), min(1, max(s0, s1))];
    if (hi - lo > 1e-3) {
      [lo, hi].forEach((s, i) => {
        const t = min(1, max(0, (s - s0) / (s1 - s0)));
        pointPair(p[0] + u[0] * s, p[1] + u[1] * s, p[2] + u[2] * s, A.r, q[0] + v[0] * t, q[1] + v[1] * t, q[2] + v[2] * t, B.r, margin, out, i);
      });
      return undefined;
    }
  }
  closestSegments(p, u, q, v);
  const [s, t] = near;
  return pointPair(p[0] + u[0] * s, p[1] + u[1] * s, p[2] + u[2] * s, A.r, q[0] + v[0] * t, q[1] + v[1] * t, q[2] + v[2] * t, B.r, margin, out, 0);
}

const best = [0, 0, 0];

/** Closest point on a hull to a point outside it, left in `best`. Returns the squared distance. */
function closestOnHull(H, x, y, z) {
  const { points: P, normals: N, offsets: O, faces } = H;
  let found = Infinity;
  for (let f = 0; f < faces.length; f++) {
    const nx = N[f * 3];
    const ny = N[f * 3 + 1];
    const nz = N[f * 3 + 2];
    const d = nx * x + ny * y + nz * z - O[f];
    if (d <= 0 || d * d >= found) continue;
    let qx = x - nx * d;
    let qy = y - ny * d;
    let qz = z - nz * d;
    const face = faces[f];
    let inside = true;
    let nearest = Infinity;
    let ex = qx;
    let ey = qy;
    let ez = qz;
    for (let i = 0; i < face.length; i++) {
      const a = face[i] * 3;
      const b = face[(i + 1) % face.length] * 3;
      const ux = P[b] - P[a];
      const uy = P[b + 1] - P[a + 1];
      const uz = P[b + 2] - P[a + 2];
      const wx = qx - P[a];
      const wy = qy - P[a + 1];
      const wz = qz - P[a + 2];
      // Outside this edge?
      const side = (uy * nz - uz * ny) * wx + (uz * nx - ux * nz) * wy + (ux * ny - uy * nx) * wz;
      if (side <= 0) continue;
      inside = false;
      const t = min(1, max(0, (wx * ux + wy * uy + wz * uz) / (ux * ux + uy * uy + uz * uz)));
      const cx = P[a] + ux * t;
      const cy = P[a + 1] + uy * t;
      const cz = P[a + 2] + uz * t;
      const dd = sq(qx - cx) + sq(qy - cy) + sq(qz - cz);
      if (dd < nearest) [nearest, ex, ey, ez] = [dd, cx, cy, cz];
    }
    if (!inside) [qx, qy, qz] = [ex, ey, ez];
    const dd = sq(x - qx) + sq(y - qy) + sq(z - qz);
    if (dd < found) {
      found = dd;
      best[0] = qx;
      best[1] = qy;
      best[2] = qz;
    }
  }
  return found;
}

/** The face a point is behind by the least. Returns its index and how deep. */
function deepestFace(H, x, y, z) {
  let face = -1;
  let gap = -Infinity;
  for (let f = 0; f < H.offsets.length; f++) {
    const d = H.normals[f * 3] * x + H.normals[f * 3 + 1] * y + H.normals[f * 3 + 2] * z - H.offsets[f];
    if (d > gap) [gap, face] = [d, f];
  }
  return [face, gap];
}

/** A ball or capsule (A) against a flat-faced solid (B). */
export function roundHull(A, B, margin, out) {
  const H = B.hull;
  const { p, u, r } = A;
  const single = A.half === 0;
  if (single) {
    const [face, gap] = deepestFace(H, p[0], p[1], p[2]);
    if (gap - r > margin) return;
    if (gap <= 1e-9) return emitFace(face, gap, p[0], p[1], p[2], 0);
    const d = sqrt(closestOnHull(H, p[0], p[1], p[2]));
    if (d - r > margin) return;
    const [nx, ny, nz] = [(best[0] - p[0]) / d, (best[1] - p[1]) / d, (best[2] - p[2]) / d];
    const m = r + (d - r) / 2;
    return out(nx, ny, nz, p[0] + nx * m, p[1] + ny * m, p[2] + nz * m, d - r, 0);
  }
  // Which face separates the whole capsule best?
  const e = [p[0] + u[0], p[1] + u[1], p[2] + u[2]];
  let face = -1;
  let faceGap = -Infinity;
  for (let f = 0; f < H.offsets.length; f++) {
    const n = f * 3;
    const a = H.normals[n] * p[0] + H.normals[n + 1] * p[1] + H.normals[n + 2] * p[2] - H.offsets[f];
    const b = H.normals[n] * e[0] + H.normals[n + 1] * e[1] + H.normals[n + 2] * e[2] - H.offsets[f];
    if (min(a, b) > faceGap) [faceGap, face] = [min(a, b), f];
  }
  if (faceGap - r > margin) return;
  // The closest pair of features, when the core of the capsule is outside.
  let d2 = Infinity;
  let from = null;
  let to = null;
  for (const c of [p, e]) {
    const d = closestOnHull(H, c[0], c[1], c[2]);
    if (d < d2 && d > 1e-16) [d2, from, to] = [d, c, best.slice()];
  }
  for (const [a, b] of H.edges) {
    const q = [H.points[a * 3], H.points[a * 3 + 1], H.points[a * 3 + 2]];
    const v = [H.points[b * 3] - q[0], H.points[b * 3 + 1] - q[1], H.points[b * 3 + 2] - q[2]];
    closestSegments(p, u, q, v);
    const c = [p[0] + u[0] * near[0], p[1] + u[1] * near[0], p[2] + u[2] * near[0]];
    const o = [q[0] + v[0] * near[1], q[1] + v[1] * near[1], q[2] + v[2] * near[1]];
    const d = sq(c[0] - o[0]) + sq(c[1] - o[1]) + sq(c[2] - o[2]);
    if (d < d2 && d > 1e-16) [d2, from, to] = [d, c, o];
  }
  const outside = clipCore(H, p, u) === null;
  const n = face * 3;
  const flat = [H.normals[n], H.normals[n + 1], H.normals[n + 2]];
  if (outside) {
    const d = sqrt(d2);
    if (d - r > margin) return;
    const dir = [(to[0] - from[0]) / d, (to[1] - from[1]) / d, (to[2] - from[2]) / d];
    if (-(dir[0] * flat[0] + dir[1] * flat[1] + dir[2] * flat[2]) < 0.995) {
      const m = r + (d - r) / 2;
      return out(dir[0], dir[1], dir[2], from[0] + dir[0] * m, from[1] + dir[1] * m, from[2] + dir[2] * m, d - r, 0);
    }
  }
  // Lying against a face: rest on both ends of the part that is over the face.
  const span = clipOver(H, face, p, u);
  let any = false;
  span.forEach((t, i) => {
    const c = [p[0] + u[0] * t, p[1] + u[1] * t, p[2] + u[2] * t];
    const gap = flat[0] * c[0] + flat[1] * c[1] + flat[2] * c[2] - H.offsets[face];
    if (gap - r > margin) return;
    any = true;
    emitFace(face, gap, c[0], c[1], c[2], i);
  });
  if (!any && from) {
    const d = sqrt(d2);
    pointPair(from[0], from[1], from[2], r, to[0], to[1], to[2], 0, margin, out, 0);
    return d;
  }
  return undefined;

  function emitFace(f, gap, x, y, z, id) {
    const [nx, ny, nz] = [H.normals[f * 3], H.normals[f * 3 + 1], H.normals[f * 3 + 2]];
    const m = r + (gap - r) / 2;
    out(-nx, -ny, -nz, x - nx * m, y - ny * m, z - nz * m, gap - r, id);
  }
}

/** The part of a segment inside a hull, or null. */
function clipCore(H, p, u) {
  let lo = 0;
  let hi = 1;
  for (let f = 0; f < H.offsets.length; f++) {
    const n = f * 3;
    const a = H.normals[n] * p[0] + H.normals[n + 1] * p[1] + H.normals[n + 2] * p[2] - H.offsets[f];
    const s = H.normals[n] * u[0] + H.normals[n + 1] * u[1] + H.normals[n + 2] * u[2];
    if (abs(s) < 1e-12) {
      if (a > 0) return null;
    } else if (s > 0) hi = min(hi, -a / s);
    else lo = max(lo, -a / s);
    if (lo > hi) return null;
  }
  return [lo, hi];
}

/** The part of a segment that is over a face, looking straight down at it. */
function clipOver(H, f, p, u) {
  let lo = 0;
  let hi = 1;
  const face = H.faces[f];
  const [nx, ny, nz] = [H.normals[f * 3], H.normals[f * 3 + 1], H.normals[f * 3 + 2]];
  for (let i = 0; i < face.length; i++) {
    const a = face[i] * 3;
    const b = face[(i + 1) % face.length] * 3;
    const ex = H.points[b] - H.points[a];
    const ey = H.points[b + 1] - H.points[a + 1];
    const ez = H.points[b + 2] - H.points[a + 2];
    const sx = ey * nz - ez * ny;
    const sy = ez * nx - ex * nz;
    const sz = ex * ny - ey * nx;
    const d = sx * (p[0] - H.points[a]) + sy * (p[1] - H.points[a + 1]) + sz * (p[2] - H.points[a + 2]);
    const s = sx * u[0] + sy * u[1] + sz * u[2];
    if (abs(s) < 1e-12) {
      if (d > 1e-9) return [];
    } else if (s > 0) hi = min(hi, -d / s);
    else lo = max(lo, -d / s);
  }
  return lo > hi ? [] : [lo, hi];
}

/** How far an even part (box or cylinder) reaches from its centre along a direction. */
function reachOf(E, nx, ny, nz) {
  const y = E[3] * nx + E[4] * ny + E[5] * nz;
  if (E[9] > 0) return abs(y) * E[0] + E[9] * sqrt(max(0, 1 - y * y));
  return abs(E[0] * nx + E[1] * ny + E[2] * nz) + abs(y) + abs(E[6] * nx + E[7] * ny + E[8] * nz);
}
function lowest(B, nx, ny, nz) {
  if (B.even) return nx * B.c[0] + ny * B.c[1] + nz * B.c[2] - reachOf(B.even, nx, ny, nz);
  const P = B.hull.points;
  let low = Infinity;
  for (let i = 0; i < P.length; i += 3) {
    const d = nx * P[i] + ny * P[i + 1] + nz * P[i + 2];
    if (d < low) low = d;
  }
  return low;
}

/** How far B is in front of A's best face. Leaves the face in `pick`. */
const pick = { face: -1, gap: 0 };
function faceQuery(A, B, margin) {
  pick.gap = -Infinity;
  const { normals: N, offsets: O } = A.hull;
  for (let f = 0; f < O.length; f++) {
    const nx = N[f * 3];
    const ny = N[f * 3 + 1];
    const nz = N[f * 3 + 2];
    const gap = lowest(B, nx, ny, nz) - O[f];
    if (gap > pick.gap) {
      pick.gap = gap;
      pick.face = f;
      if (gap > margin) return false;
    }
  }
  return true;
}

/** Two flat-faced solids: find the axis that separates them best, then the touching polygon. */
export function hullHull(A, B, margin, out) {
  const HA = A.hull;
  const HB = B.hull;
  const [ox, oy, oz] = [B.c[0] - A.c[0], B.c[1] - A.c[1], B.c[2] - A.c[2]];
  if (ox * ox + oy * oy + oz * oz > sq(A.radius + B.radius + margin)) return;
  if (!faceQuery(A, B, margin)) return;
  const [fa, ga] = [pick.face, pick.gap];
  if (!faceQuery(B, A, margin)) return;
  const [fb, gb] = [pick.face, pick.gap];

  let edgeGap = -Infinity;
  let ex = 0;
  let ey = 0;
  let ez = 0;
  let ea = 0;
  let eb = 0;
  // Rubble lies about in heaps, and is small and rough: its faces are enough to go by.
  const rough = A.src?.crumb && B.src?.crumb;
  const DA = rough ? [] : HA.directions;
  const DB = HB.directions;
  for (let i = 0; i < DA.length; i += 3) {
    for (let j = 0; j < DB.length; j += 3) {
      let nx = DA[i + 1] * DB[j + 2] - DA[i + 2] * DB[j + 1];
      let ny = DA[i + 2] * DB[j] - DA[i] * DB[j + 2];
      let nz = DA[i] * DB[j + 1] - DA[i + 1] * DB[j];
      const l = sqrt(nx * nx + ny * ny + nz * nz);
      if (l < 1e-3) continue;
      nx /= l;
      ny /= l;
      nz /= l;
      if (nx * ox + ny * oy + nz * oz < 0) {
        nx = -nx;
        ny = -ny;
        nz = -nz;
      }
      const gap = lowest(B, nx, ny, nz) + lowest(A, -nx, -ny, -nz);
      if (gap > margin) return;
      if (gap > edgeGap) [edgeGap, ex, ey, ez, ea, eb] = [gap, nx, ny, nz, i / 3, j / 3];
    }
  }

  const faceGap = max(ga, gb);
  // Faces give steadier contact, so an edge has to be clearly better.
  if (edgeGap > faceGap + 0.002 + 0.02 * abs(faceGap)) {
    if (edgeContact(HA, HB, ex, ey, ez, ea, eb, edgeGap, out)) return;
  }
  const flip = gb > ga + 0.001 + 0.01 * abs(ga);
  // Four points hold a box still, but a round base needs more, or it rocks from point to point.
  const most = A.turns || B.turns ? 8 : 4;
  if (flip) faceContact(HB, fb, HA, margin, (nx, ny, nz, px, py, pz, gap, id) => out(-nx, -ny, -nz, px, py, pz, gap, id + 5000), most);
  else faceContact(HA, fa, HB, margin, out, most);
}

/** The pair of edges that touch, for an axis that came from two edge directions. */
function edgeContact(HA, HB, nx, ny, nz, da, db, gap, out) {
  const support = (H, dir, sign) => {
    let top = -Infinity;
    let edge = null;
    const P = H.points;
    for (const e of H.edges) {
      if (e[2] !== dir) continue;
      const m = sign * (nx * (P[e[0] * 3] + P[e[1] * 3]) + ny * (P[e[0] * 3 + 1] + P[e[1] * 3 + 1]) + nz * (P[e[0] * 3 + 2] + P[e[1] * 3 + 2]));
      if (m > top) [top, edge] = [m, e];
    }
    const q = [P[edge[0] * 3], P[edge[0] * 3 + 1], P[edge[0] * 3 + 2]];
    return [q, [P[edge[1] * 3] - q[0], P[edge[1] * 3 + 1] - q[1], P[edge[1] * 3 + 2] - q[2]]];
  };
  const [p, u] = support(HA, da, 1);
  const [q, v] = support(HB, db, -1);
  closestSegments(p, u, q, v);
  const [s, t] = near;
  if (s < 1e-6 || s > 1 - 1e-6 || t < 1e-6 || t > 1 - 1e-6) return false; // really a corner
  out(nx, ny, nz, (p[0] + u[0] * s + q[0] + v[0] * t) / 2, (p[1] + u[1] * s + q[1] + v[1] * t) / 2, (p[2] + u[2] * s + q[2] + v[2] * t) / 2, gap, 9000 + da * 64 + db);
  return true;
}

function faceContact(HA, f, HB, margin, out, most) {
  const nx = HA.normals[f * 3];
  const ny = HA.normals[f * 3 + 1];
  const nz = HA.normals[f * 3 + 2];
  // The face of B that looks back at us the most.
  let other = 0;
  let facing = Infinity;
  for (let i = 0; i < HB.offsets.length; i++) {
    const d = HB.normals[i * 3] * nx + HB.normals[i * 3 + 1] * ny + HB.normals[i * 3 + 2] * nz;
    if (d < facing) [facing, other] = [d, i];
  }
  let poly = HB.faces[other].map((i) => [HB.points[i * 3], HB.points[i * 3 + 1], HB.points[i * 3 + 2], i]);
  const face = HA.faces[f];
  for (let i = 0; i < face.length && poly.length; i++) {
    const a = face[i] * 3;
    const b = face[(i + 1) % face.length] * 3;
    const ux = HA.points[b] - HA.points[a];
    const uy = HA.points[b + 1] - HA.points[a + 1];
    const uz = HA.points[b + 2] - HA.points[a + 2];
    const sx = uy * nz - uz * ny;
    const sy = uz * nx - ux * nz;
    const sz = ux * ny - uy * nx;
    const d = sx * HA.points[a] + sy * HA.points[a + 1] + sz * HA.points[a + 2];
    const next = [];
    for (let k = 0; k < poly.length; k++) {
      const c = poly[k];
      const e = poly[(k + 1) % poly.length];
      const dc = sx * c[0] + sy * c[1] + sz * c[2] - d;
      const de = sx * e[0] + sy * e[1] + sz * e[2] - d;
      if (dc <= 0) next.push(c);
      if ((dc < 0 && de > 0) || (dc > 0 && de < 0)) {
        const t = dc / (dc - de);
        next.push([c[0] + (e[0] - c[0]) * t, c[1] + (e[1] - c[1]) * t, c[2] + (e[2] - c[2]) * t, 100 + i * 40 + (dc < 0 ? c[3] : e[3]) % 40]);
      }
    }
    poly = next;
  }
  const points = [];
  for (const q of poly) {
    const gap = nx * q[0] + ny * q[1] + nz * q[2] - HA.offsets[f];
    if (gap <= margin) points.push([q[0] - (nx * gap) / 2, q[1] - (ny * gap) / 2, q[2] - (nz * gap) / 2, gap, q[3]]);
  }
  if (most === 4) {
    for (const q of fewest(points, nx, ny, nz)) out(nx, ny, nz, q[0], q[1], q[2], q[3], q[4]);
    return;
  }
  // Every other corner of the rim, always the same ones, so that none comes and goes.
  const corner = (q) => (q[4] < 100 ? q[4] : Math.floor((q[4] - 100) / 40));
  const some = points.length > most ? points.filter((q) => corner(q) % 2 === 0) : points;
  for (const q of some.length > 2 ? some : fewest(points, nx, ny, nz)) out(nx, ny, nz, q[0], q[1], q[2], q[3], q[4]);
}

/** Keeps the four points that hold a thing up best: the deepest, then the widest spread. */
export function fewest(points, nx, ny, nz) {
  if (points.length <= 4) return points;
  const keep = [points.reduce((a, b) => (b[3] < a[3] - 1e-6 ? b : a))];
  const far = (score) => {
    let top = 1e-10;
    let found = null;
    for (const q of points) {
      if (keep.includes(q)) continue;
      const s = score(q);
      if (s > top) [top, found] = [s, q];
    }
    if (found) keep.push(found);
  };
  const [a] = keep;
  far((q) => sq(q[0] - a[0]) + sq(q[1] - a[1]) + sq(q[2] - a[2]));
  if (keep.length < 2) return keep;
  const b = keep[1];
  const area = (o, q, w) => {
    const [ux, uy, uz] = [q[0] - o[0], q[1] - o[1], q[2] - o[2]];
    const [vx, vy, vz] = [w[0] - o[0], w[1] - o[1], w[2] - o[2]];
    return (uy * vz - uz * vy) * nx + (uz * vx - ux * vz) * ny + (ux * vy - uy * vx) * nz;
  };
  far((q) => abs(area(a, b, q)));
  if (keep.length < 3) return keep;
  const c = keep[2];
  const turn = area(a, b, c) > 0 ? 1 : -1;
  far((q) => max(-turn * area(a, b, q), -turn * area(b, c, q), -turn * area(c, a, q)));
  return keep;
}

// --- land -----------------------------------------------------------------------

const land = [0, 0, 1, 0]; // height, then the normal

function slopesOf(T) {
  const { n, heights: h } = T;
  const out = new Float64Array(n * n * 2);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const [w, e] = [max(0, i - 1), min(n - 1, i + 1)];
      const [u, d] = [max(0, j - 1), min(n - 1, j + 1)];
      out[(j * n + i) * 2] = (h[j * n + e] - h[j * n + w]) / (e - w);
      out[(j * n + i) * 2 + 1] = (h[d * n + i] - h[u * n + i]) / (d - u);
    }
  }
  return out;
}

/** Height and slope of terrain at a place, in the land's own space. Outside it, the edge carries on. */
export function landAt(T, x, z) {
  if (T.kind === 'landscape') return endlessAt(T, x, z, land);
  const u = (x + T.across / 2) / T.step;
  const v = (z + T.across / 2) / T.step;
  const i = min(T.n - 2, max(0, Math.floor(u)));
  const j = min(T.n - 2, max(0, Math.floor(v)));
  const a = min(1, max(0, u - i));
  const b = min(1, max(0, v - j));
  const h = T.heights;
  const at = j * T.n + i;
  const [p, q, r, s] = [h[at], h[at + 1], h[at + T.n], h[at + T.n + 1]];
  land[0] = a + b <= 1 ? p + (q - p) * a + (r - p) * b : s + (r - s) * (1 - a) + (q - s) * (1 - b);
  // The slope is blended between grid points. A slope that jumped at every triangle edge
  // would make things that rest across one tremble.
  T.slopes ??= slopesOf(T);
  const g = T.slopes;
  const blend = (k) => (g[at * 2 + k] * (1 - a) + g[at * 2 + 2 + k] * a) * (1 - b) + (g[(at + T.n) * 2 + k] * (1 - a) + g[(at + T.n) * 2 + 2 + k] * a) * b;
  const dx = blend(0);
  const dz = blend(1);
  const l = sqrt(dx * dx + dz * dz + T.step * T.step);
  land[1] = -dx / l;
  land[2] = T.step / l;
  land[3] = -dz / l;
  return land;
}

/** Any part (A) against flat ground or terrain (B). */
export function anyLand(A, B, margin, out) {
  const T = B.land;
  const flat = T.kind === 'ground';
  const { m, c } = B; // rotation rows and position of the land
  const probe = (x, y, z, r, id, list) => {
    const [dx, dy, dz] = [x - c[0], y - c[1], z - c[2]];
    let lx = m[0] * dx + m[3] * dy + m[6] * dz;
    const ly = m[1] * dx + m[4] * dy + m[7] * dz;
    let lz = m[2] * dx + m[5] * dy + m[8] * dz;
    let [h, nx, ny, nz] = [0, 0, 1, 0];
    if (!flat) {
      // The nearest point is towards the slope, so look again from there.
      const [x0, z0] = [lx, lz];
      for (let i = 0; i < (r > 0 ? 3 : 1); i++) {
        if (i > 0) [lx, lz] = [x0 - nx * r, z0 - nz * r];
        landAt(T, lx, lz);
        [h, nx, ny, nz] = land;
      }
      return note((ly - h) * ny + (x0 - lx) * nx + (z0 - lz) * nz - r);
    }
    return note(ly - r);
    function note(gap) {
      if (gap > margin) return;
      const wx = m[0] * nx + m[1] * ny + m[2] * nz;
      const wy = m[3] * nx + m[4] * ny + m[5] * nz;
      const wz = m[6] * nx + m[7] * ny + m[8] * nz;
      const k = r + gap / 2;
      list.push([x - wx * k, y - wy * k, z - wz * k, gap, id, wx, wy, wz]);
    }
  };
  const list = [];
  if (A.type === 'round') {
    probe(A.p[0], A.p[1], A.p[2], A.r, 0, list);
    if (A.half > 0) {
      probe(A.p[0] + A.u[0], A.p[1] + A.u[1], A.p[2] + A.u[2], A.r, 1, list);
      if (!flat) probe(A.p[0] + A.u[0] / 2, A.p[1] + A.u[1] / 2, A.p[2] + A.u[2] / 2, A.r, 2, list);
    }
  } else {
    const P = A.hull.points;
    for (let i = 0; i < P.length; i += 3) probe(P[i], P[i + 1], P[i + 2], 0, i / 3, list);
  }
  if (!list.length) return;
  // Rubble has odd corners all round, so go by the ones that really touch, or it never lies still.
  const some = A.src?.crumb ? list.sort((a, b) => a[3] - b[3] || a[4] - b[4]).slice(0, 12) : fewest(list, list[0][5], list[0][6], list[0][7]);
  for (const q of some) out(-q[5], -q[6], -q[7], q[0], q[1], q[2], q[3], q[4]);
}

// --- rays -----------------------------------------------------------------------

/** Distance along a ray (o, unit d) to a part, or Infinity. Leaves the surface normal in `struck`. */
export const struck = [0, 1, 0];
export function rayPart(part, o, d, most) {
  if (part.type === 'hull') {
    let lo = 0;
    let hi = most;
    let face = -1;
    const { normals: N, offsets: O } = part.hull;
    for (let f = 0; f < O.length; f++) {
      const a = N[f * 3] * o[0] + N[f * 3 + 1] * o[1] + N[f * 3 + 2] * o[2] - O[f];
      const s = N[f * 3] * d[0] + N[f * 3 + 1] * d[1] + N[f * 3 + 2] * d[2];
      if (s === 0) {
        if (a > 0) return Infinity;
      } else if (s < 0) {
        if (-a / s > lo) [lo, face] = [-a / s, f];
      } else hi = min(hi, -a / s);
      if (lo > hi) return Infinity;
    }
    if (face < 0) return Infinity; // started inside
    [struck[0], struck[1], struck[2]] = [N[face * 3], N[face * 3 + 1], N[face * 3 + 2]];
    return lo;
  }
  if (part.type === 'round') return rayRound(part, o, d, most);
  const { m, c, land: T } = part;
  const local = (x, y, z) => [m[0] * x + m[3] * y + m[6] * z, m[1] * x + m[4] * y + m[7] * z, m[2] * x + m[5] * y + m[8] * z];
  const p = local(o[0] - c[0], o[1] - c[1], o[2] - c[2]);
  const v = local(...d);
  const world = (n) => {
    struck[0] = m[0] * n[0] + m[1] * n[1] + m[2] * n[2];
    struck[1] = m[3] * n[0] + m[4] * n[1] + m[5] * n[2];
    struck[2] = m[6] * n[0] + m[7] * n[1] + m[8] * n[2];
  };
  if (T.kind === 'ground') {
    if (p[1] < 0 || v[1] >= 0) return Infinity;
    const t = -p[1] / v[1];
    if (t > most) return Infinity;
    world([0, 1, 0]);
    return t;
  }
  // Walk over the land a step at a time, then close in on the crossing.
  const over = (t) => p[1] + v[1] * t - landAt(T, p[0] + v[0] * t, p[2] + v[2] * t)[0];
  if (over(0) < 0) return Infinity;
  const stride = (T.step ?? CELL) / max(0.2, sqrt(v[0] * v[0] + v[2] * v[2]));
  for (let t = 0; t < most; t += stride) {
    const end = min(most, t + stride);
    if (over(end) >= 0) continue;
    let [a, b] = [t, end];
    for (let i = 0; i < 24; i++) {
      const mid = (a + b) / 2;
      if (over(mid) >= 0) a = mid;
      else b = mid;
    }
    landAt(T, p[0] + v[0] * a, p[2] + v[2] * a);
    world([land[1], land[2], land[3]]);
    return a;
  }
  return Infinity;
}

function rayRound(part, o, d, most) {
  const { p, u, r } = part;
  const ball = (c) => {
    const [x, y, z] = [o[0] - c[0], o[1] - c[1], o[2] - c[2]];
    const b = x * d[0] + y * d[1] + z * d[2];
    const k = x * x + y * y + z * z - r * r;
    const q = b * b - k;
    if (k < 0 || q < 0 || b > 0) return Infinity;
    return -b - sqrt(q);
  };
  const point = (t, c) => {
    struck[0] = (o[0] + d[0] * t - c[0]) / r;
    struck[1] = (o[1] + d[1] * t - c[1]) / r;
    struck[2] = (o[2] + d[2] * t - c[2]) / r;
  };
  let found = Infinity;
  let centre = p;
  const ends = part.half > 0 ? [p, [p[0] + u[0], p[1] + u[1], p[2] + u[2]]] : [p];
  for (const c of ends) {
    const t = ball(c);
    if (t < found) [found, centre] = [t, c];
  }
  if (part.half > 0) {
    const uu = u[0] * u[0] + u[1] * u[1] + u[2] * u[2];
    const w = [o[0] - p[0], o[1] - p[1], o[2] - p[2]];
    const ud = u[0] * d[0] + u[1] * d[1] + u[2] * d[2];
    const uw = u[0] * w[0] + u[1] * w[1] + u[2] * w[2];
    const a = uu - ud * ud;
    const b = uu * (w[0] * d[0] + w[1] * d[1] + w[2] * d[2]) - uw * ud;
    const k = uu * (w[0] * w[0] + w[1] * w[1] + w[2] * w[2]) - uw * uw - r * r * uu;
    const q = b * b - a * k;
    if (a > 1e-12 && q >= 0) {
      const t = (-b - sqrt(q)) / a;
      const along = (uw + t * ud) / uu;
      if (t >= 0 && along > 0 && along < 1 && t < found) [found, centre] = [t, [p[0] + u[0] * along, p[1] + u[1] * along, p[2] + u[2] * along]];
    }
  }
  if (found > most) return Infinity;
  point(found, centre);
  return found;
}
