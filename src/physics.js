// Rigid body physics in three dimensions.
//
// The method is small steps with soft contacts: every tick is cut into substeps, and contacts
// push back like very stiff, heavily damped springs. (See Erin Catto's "Solver2D" and the
// "Small Steps in Physics Simulation" paper by Macklin and others.) Only + - * / and square
// roots are used, in a fixed order, so every computer gets the same bits.
//
// A body is the game's own entity object. Its $position, $velocity, $facing and $spin are read
// at the start of a tick and written back at the end. Everything else a tick needs to remember
// is in the state made by start(), which can be copied for replays, bots and online play.

import { onRoad } from './land.js';
import { anyLand, hullHull, rayPart, roundHull, roundRound, struck } from './collide.js';
import { MATERIALS, meet } from './materials.js';
import { atan2, rotate } from './maths.js';
import { clump, solid } from './shapes.js';
import { makeWaves, waveAt } from './water.js';

const { abs, sqrt, min, max } = Math;
const sq = (x) => x * x; // ** may differ between browsers

const SMALL_STEP = 480; // substeps in a second, whatever the game's rate
const CONTACT_HERTZ = 60;
const CONTACT_DAMPING = 10;
const JOINT_HERTZ = 60;
const JOINT_DAMPING = 2;
const FASTEST_PUSH = 3; // m/s, how fast overlapping things are moved apart
const TURN_MOST = 3; // radians in one tick, for things that touch
const SPEED_MOST = 5000; // m/s, faster than any bullet; past it a tick jumps over whole hills
const BOUNCE_FROM = 0.25; // m/s, gentler touches don't bounce
const MANY = 350; // contacts
const CRUMBLED = 0.97;
const BREAK_FROM = 0.5; // m/s, gentler touches break nothing
const SLEEP_AFTER = 0.5; // s
const SLEEP_BELOW = 0.04; // m/s
const SLOT = 20; // numbers remembered for each joint
const ROAD = [null, MATERIALS.get('asphalt'), MATERIALS.get('gravel')];
export const SLOTS = { speed: 7, power: 8, cut: 9, angle: 11, wheelSpin: 12, steer: 13, drive: 14, brake: 15, squash: 16, load: 17, slip: 18, turned: 19 };
const AIR_THICKNESS = 1.5e-5; // m^2/s, kinematic viscosity
export const WATER = 1000; // kg/m^3

const ROUND = 'round';
const HULL = 'hull';

const soft = (hertz, damping, h) => {
  const omega = 2 * Math.PI * hertz;
  const a1 = 2 * damping + h * omega;
  const a2 = h * omega * a1;
  const a3 = 1 / (1 + a2);
  return { rate: omega / a1, mass: a2 * a3, keep: a3 };
};

/** Inverse of a 3 by 3 matrix. */
function invert(m) {
  const a = m[4] * m[8] - m[5] * m[7];
  const b = m[5] * m[6] - m[3] * m[8];
  const c = m[3] * m[7] - m[4] * m[6];
  const det = m[0] * a + m[1] * b + m[2] * c;
  if (det === 0) return Array(9).fill(0);
  const d = 1 / det;
  return [
    a * d, (m[2] * m[7] - m[1] * m[8]) * d, (m[1] * m[5] - m[2] * m[4]) * d,
    b * d, (m[0] * m[8] - m[2] * m[6]) * d, (m[2] * m[3] - m[0] * m[5]) * d,
    c * d, (m[1] * m[6] - m[0] * m[7]) * d, (m[0] * m[4] - m[1] * m[3]) * d,
  ];
}

/** Rows of the rotation matrix for a quaternion, written into m at i. */
function matrix(x, y, z, w, m, i) {
  const [x2, y2, z2] = [x + x, y + y, z + z];
  const [xx, yy, zz] = [x * x2, y * y2, z * z2];
  const [xy, xz, yz] = [x * y2, x * z2, y * z2];
  const [wx, wy, wz] = [w * x2, w * y2, w * z2];
  m[i] = 1 - yy - zz;
  m[i + 1] = xy - wz;
  m[i + 2] = xz + wy;
  m[i + 3] = xy + wz;
  m[i + 4] = 1 - xx - zz;
  m[i + 5] = yz - wx;
  m[i + 6] = xz - wy;
  m[i + 7] = yz + wx;
  m[i + 8] = 1 - xx - yy;
}

/** Air resistance of a ball drops suddenly when it goes fast, which is why footballs dip. */
const ballDrag = (speed, r) => {
  const reynolds = (speed * 2 * r) / AIR_THICKNESS;
  if (reynolds <= 1.5e5) return 0.47;
  return reynolds >= 3.5e5 ? 0.2 : 0.47 - (0.27 * (reynolds - 1.5e5)) / 2e5;
};

/**
 * Prepares a world. Nothing in it changes while a game runs.
 * @param {{ shape: object, material: object, mass?: number }[]} defs one for each body
 * @param {object[]} [links] joints, see joints.js for how the language describes them
 * @param {Map} [models] loaded 3D models by file name
 */
export function createPhysics(defs, links = [], models = new Map()) {
  const N = defs.length;
  const shapes = new Map();
  const bodies = defs.map((d) => {
    let s = shapes.get(d.shape);
    if (!s) shapes.set(d.shape, (s = solid(d.shape, models)));
    const mass = s.endless ? Infinity : d.mass ?? d.material.density * s.volume;
    const I = s.endless ? null : s.spread.map((v) => v * mass);
    return { solid: s, material: d.material, mass, I, invI: I && invert(I) };
  });
  const fragile = defs.map((d) => d.breaks === true);
  // Rubble grinds to a halt sooner than whole things do, and a heap of it must not twitch for ever.
  const calmBelow = defs.map((d) => (d.shape.kind === 'shard' ? 0.12 : SLEEP_BELOW));

  // Working space, filled at the start of every tick and never remembered.
  const px = new Float64Array(N * 3);
  const qt = new Float64Array(N * 4);
  const vl = new Float64Array(N * 3);
  const wl = new Float64Array(N * 3);
  const im = new Float64Array(N);
  const rm = new Float64Array(N * 9);
  const ii = new Float64Array(N * 9);
  const dp = new Float64Array(N * 3); // how far each body moved and turned this tick
  const da = new Float64Array(N * 3);
  const box = new Float64Array(N * 6);
  const awake = new Uint8Array(N); // 0 fixed or off, 1 moving, 2 asleep
  const present = new Uint8Array(N);
  const free = new Uint8Array(N);
  const wet = new Uint8Array(N);
  const parent = new Int32Array(N);
  const frozen = new Uint8Array(N);

  // World-space copies of each part.
  const parts = [];
  // A piece on its own is a little smaller than the hole it left, as crumbs and mortar are gone.
  const sizeOf = (d) => (d.shape.kind === 'shard' ? CRUMBLED : 1);
  const firstPart = new Int32Array(N + 1);
  bodies.forEach((b, i) => {
    firstPart[i] = parts.length;
    for (const p of b.solid.parts) {
      const part = { body: i, type: p.type, at: p.at, src: p, c: [0, 0, 0], r: p.r ?? 0, half: p.half ?? 0, p: [0, 0, 0], u: [0, 0, 0], land: p.land, m: null, hull: null, even: p.even ? new Float64Array(10) : null, turns: p.turns ?? 0, radius: p.radius ?? 0, scale: sizeOf(defs[i]), id: parts.length, box: new Float64Array(6) };
      if (p.type === HULL) {
        part.hull = { points: new Float64Array(p.hull.points.length), normals: new Float64Array(p.hull.normals.length), offsets: new Float64Array(p.hull.offsets.length), directions: new Float64Array(p.hull.directions.length), faces: p.hull.faces, edges: p.hull.edges };
      }
      parts.push(part);
    }
  });
  firstPart[N] = parts.length;

  // Pieces of a broken thing that still hold together are one body: the first of them carries
  // the parts of them all. Who carries whom is read from the game's own entities.
  const alone = bodies.slice();
  const partsOf = bodies.map((_, i) => parts.slice(firstPart[i], firstPart[i + 1]));
  const own = partsOf.slice();
  const carried = Array(N).fill(null);
  const clumps = new Map();
  const idle = new Uint8Array(N); // switched off, and everything about it is already zero

  /** What a body is: its solid, its material and its mass. */
  function what(o, i) {
    const held = o.$held;
    if (!held) return alone[i];
    const key = held.join();
    let c = clumps.get(key);
    if (!c) {
      const s = clump(held.map((k) => alone[k].solid), held.map((k) => alone[k].solid.centre));
      const mass = held.reduce((sum, k) => sum + alone[k].mass, 0);
      const I = s.spread.map((v) => v * mass);
      c = { solid: s, material: alone[i].material, mass, I, invI: invert(I) };
      if (clumps.size > 4000) clumps.clear();
      clumps.set(key, c);
    }
    return c;
  }

  function muster(list) {
    const changed = [];
    for (let i = 0; i < N; i++) {
      const held = list[i].$held ?? null;
      if (held === carried[i]) continue;
      if (held && carried[i] && held.length === carried[i].length && held.every((k, n) => k === carried[i][n])) carried[i] = held;
      else changed.push(i);
    }
    for (const i of changed) {
      for (const k of carried[i] ?? []) {
        for (const p of own[k]) [p.body, p.at, p.scale] = [k, p.src.at, CRUMBLED];
        [partsOf[k], placed[k]] = [own[k], null];
      }
      [bodies[i], partsOf[i], carried[i], placed[i]] = [alone[i], own[i], null, null];
    }
    for (const i of changed) {
      const held = list[i].$held;
      if (!held) continue;
      bodies[i] = what(list[i], i);
      const { centre } = bodies[i].solid;
      for (const k of held) partsOf[k] = [];
      partsOf[i] = held.flatMap((k) => own[k]);
      for (const k of held) {
        const c = alone[k].solid.centre;
        for (const p of own[k]) [p.body, p.scale, p.at] = [i, 1, [p.src.at[0] + c[0] - centre[0], p.src.at[1] + c[1] - centre[1], p.src.at[2] + c[2] - centre[2]]];
      }
      carried[i] = held;
    }
  }
  const placed = Array(N).fill(null); // what the parts of a still body were last placed for

  function place(i) {
    const m = i * 9;
    box[i * 6] = box[i * 6 + 1] = box[i * 6 + 2] = Infinity;
    box[i * 6 + 3] = box[i * 6 + 4] = box[i * 6 + 5] = -Infinity;
    for (const part of partsOf[i]) {
      const [x, y, z] = part.at;
      for (let a = 0; a < 3; a++) part.c[a] = px[i * 3 + a] + rm[m + a * 3] * x + rm[m + a * 3 + 1] * y + rm[m + a * 3 + 2] * z;
      const b = part.box;
      if (part.type === ROUND) {
        for (let a = 0; a < 3; a++) {
          const up = rm[m + a * 3 + 1] * part.half;
          part.p[a] = part.c[a] - up;
          part.u[a] = 2 * up;
          b[a] = part.c[a] - abs(up) - part.r;
          b[a + 3] = part.c[a] + abs(up) + part.r;
        }
      } else if (part.type === HULL) {
        if (part.even) {
          const e = part.src.even;
          for (let a = 0; a < 3; a++) for (let k = 0; k < 3; k++) part.even[k * 3 + a] = rm[m + a * 3 + k] * (e[3] > 0 ? 1 : e[k] * part.scale);
          part.even[9] = e[3];
          if (e[3] > 0) part.even[0] = e[1];
        }
        const from = part.src.hull;
        const to = part.hull;
        const { scale } = part;
        b[0] = b[1] = b[2] = Infinity;
        b[3] = b[4] = b[5] = -Infinity;
        for (let j = 0; j < from.points.length; j += 3) {
          for (let a = 0; a < 3; a++) {
            const v = part.c[a] + scale * (rm[m + a * 3] * from.points[j] + rm[m + a * 3 + 1] * from.points[j + 1] + rm[m + a * 3 + 2] * from.points[j + 2]);
            to.points[j + a] = v;
            if (v < b[a]) b[a] = v;
            if (v > b[a + 3]) b[a + 3] = v;
          }
        }
        for (let j = 0; j < from.normals.length; j += 3) {
          let away = scale * from.offsets[j / 3];
          for (let a = 0; a < 3; a++) {
            const v = rm[m + a * 3] * from.normals[j] + rm[m + a * 3 + 1] * from.normals[j + 1] + rm[m + a * 3 + 2] * from.normals[j + 2];
            to.normals[j + a] = v;
            away += v * part.c[a];
          }
          to.offsets[j / 3] = away;
        }
        for (let j = 0; j < from.directions.length; j += 3) {
          for (let a = 0; a < 3; a++) to.directions[j + a] = rm[m + a * 3] * from.directions[j] + rm[m + a * 3 + 1] * from.directions[j + 1] + rm[m + a * 3 + 2] * from.directions[j + 2];
        }
      } else {
        part.m = rm.slice(m, m + 9);
        b[0] = b[1] = b[2] = -Infinity;
        b[3] = b[4] = b[5] = Infinity;
        if (part.land.kind === 'terrain' && rm[m + 4] > 0.9999) b[4] = part.c[1] + part.land.high;
        else if (part.land.kind === 'ground' && rm[m + 4] > 0.9999) b[4] = part.c[1];
      }
      for (let a = 0; a < 3; a++) {
        box[i * 6 + a] = min(box[i * 6 + a], b[a]);
        box[i * 6 + 3 + a] = max(box[i * 6 + 3 + a], b[a + 3]);
      }
    }
  }

  function turnInertia(i) {
    const I = bodies[i].invI;
    const m = i * 9;
    if (!im[i] || !I || frozen[i]) return void ii.fill(0, m, m + 9);
    // R * I * transpose(R)
    for (let a = 0; a < 3; a++) {
      const r0 = rm[m + a * 3];
      const r1 = rm[m + a * 3 + 1];
      const r2 = rm[m + a * 3 + 2];
      const x = r0 * I[0] + r1 * I[3] + r2 * I[6];
      const y = r0 * I[1] + r1 * I[4] + r2 * I[7];
      const z = r0 * I[2] + r1 * I[5] + r2 * I[8];
      for (let b = 0; b < 3; b++) ii[m + a * 3 + b] = x * rm[m + b * 3] + y * rm[m + b * 3 + 1] + z * rm[m + b * 3 + 2];
    }
  }

  const find = (i) => {
    let r = i;
    while (parent[r] !== r) r = parent[r];
    while (parent[i] !== r) [parent[i], i] = [r, parent[i]];
    return r;
  };
  const unite = (a, b) => {
    const [x, y] = [find(a), find(b)];
    if (x < y) parent[y] = x;
    else parent[x] = y;
  };

  // --- joints ----------------------------------------------------------------------

  const local = (i, p, body) => {
    // Where a world point sits on a body at the start of the game.
    if (i < 0) return p;
    const q = body.$facing;
    return rotate([-q[0], -q[1], -q[2], q[3]], [p[0] - body.$position[0], p[1] - body.$position[1], p[2] - body.$position[2]]);
  };
  const turnBack = (i, v, body) => (i < 0 ? v : rotate([-body.$facing[0], -body.$facing[1], -body.$facing[2], body.$facing[3]], v));

  let pins = null; // joint frames, measured once from where things start
  function measure(list) {
    pins = links.map((l) => {
      const A = l.a < 0 ? null : list[l.a];
      const B = l.b < 0 ? null : list[l.b];
      const pin = { ...l };
      const at = l.at ?? (A ? A.$position : [0, 0, 0]);
      if (l.kind === 'wheel') {
        pin.la = l.at;
        return pin;
      }
      if (l.kind === 'rope' || l.kind === 'spring') {
        pin.la = l.from ?? [0, 0, 0];
        pin.lb = l.b < 0 ? l.point : l.to ?? [0, 0, 0];
        return pin;
      }
      pin.la = local(l.a, at, A);
      pin.lb = local(l.b, at, B);
      if (l.axis) {
        const size = sqrt(sq(l.axis[0]) + sq(l.axis[1]) + sq(l.axis[2])) || 1;
        const axis = l.axis.map((v) => v / size);
        const side = abs(axis[0]) < 0.7 ? [0, -axis[2], axis[1]] : [axis[2], 0, -axis[0]];
        const long = sqrt(sq(side[0]) + sq(side[1]) + sq(side[2]));
        const across = side.map((v) => v / long);
        pin.xa = turnBack(l.a, axis, A);
        pin.xb = turnBack(l.b, axis, B);
        pin.sa = turnBack(l.a, across, A);
        pin.sb = turnBack(l.b, across, B);
      }
      const qa = A ? A.$facing : [0, 0, 0, 1];
      const qb = B ? B.$facing : [0, 0, 0, 1];
      pin.rest = mulInverse(qa, qb); // rotation of b as seen from a
      return pin;
    });
  }
  const mulInverse = (a, b) => {
    const [x, y, z, w] = [-a[0], -a[1], -a[2], a[3]];
    return [
      w * b[0] + x * b[3] + y * b[2] - z * b[1],
      w * b[1] - x * b[2] + y * b[3] + z * b[0],
      w * b[2] + x * b[1] - y * b[0] + z * b[3],
      w * b[3] - x * b[0] - y * b[1] - z * b[2],
    ];
  };
  const joined = new Set(links.filter((l) => l.b >= 0).map((l) => min(l.a, l.b) * N + max(l.a, l.b)));

  // --- small vector helpers on the working arrays -------------------------------------

  const spinUp = (i, x, y, z, sign) => {
    const m = i * 9;
    wl[i * 3] += sign * (ii[m] * x + ii[m + 1] * y + ii[m + 2] * z);
    wl[i * 3 + 1] += sign * (ii[m + 3] * x + ii[m + 4] * y + ii[m + 5] * z);
    wl[i * 3 + 2] += sign * (ii[m + 6] * x + ii[m + 7] * y + ii[m + 8] * z);
  };
  const shove = (i, r, x, y, z, sign) => {
    if (i < 0 || im[i] === 0) return;
    const k = im[i] * sign;
    vl[i * 3] += k * x;
    vl[i * 3 + 1] += k * y;
    vl[i * 3 + 2] += k * z;
    spinUp(i, r[1] * z - r[2] * y, r[2] * x - r[0] * z, r[0] * y - r[1] * x, sign);
  };
  const bendiness = (i, rx, ry, rz, nx, ny, nz) => {
    // n . (r x n) turned by the inverse inertia
    if (i < 0) return 0;
    const m = i * 9;
    const x = ry * nz - rz * ny;
    const y = rz * nx - rx * nz;
    const z = rx * ny - ry * nx;
    return im[i] + x * (ii[m] * x + ii[m + 1] * y + ii[m + 2] * z) + y * (ii[m + 3] * x + ii[m + 4] * y + ii[m + 5] * z) + z * (ii[m + 6] * x + ii[m + 7] * y + ii[m + 8] * z);
  };
  const twistiness = (i, x, y, z) => {
    if (i < 0) return 0;
    const m = i * 9;
    return x * (ii[m] * x + ii[m + 1] * y + ii[m + 2] * z) + y * (ii[m + 3] * x + ii[m + 4] * y + ii[m + 5] * z) + z * (ii[m + 6] * x + ii[m + 7] * y + ii[m + 8] * z);
  };
  const speedAt = (i, r, out) => {
    if (i < 0) return out.fill(0);
    const [x, y, z] = [wl[i * 3], wl[i * 3 + 1], wl[i * 3 + 2]];
    out[0] = vl[i * 3] + y * r[2] - z * r[1];
    out[1] = vl[i * 3 + 1] + z * r[0] - x * r[2];
    out[2] = vl[i * 3 + 2] + x * r[1] - y * r[0];
    return out;
  };
  const turned = (i, v) => {
    if (i < 0) return [v[0], v[1], v[2]];
    const m = i * 9;
    return [rm[m] * v[0] + rm[m + 1] * v[1] + rm[m + 2] * v[2], rm[m + 3] * v[0] + rm[m + 4] * v[1] + rm[m + 5] * v[2], rm[m + 6] * v[0] + rm[m + 7] * v[1] + rm[m + 8] * v[2]];
  };

  /** A fresh memory for a game that is about to start. */
  function start(list) {
    if (!pins) measure(list);
    return {
      still: new Float64Array(N), // seconds each body has been calm
      group: new Int32Array(N).fill(-1), // who a sleeping body fell asleep with
      hit: new Float64Array(N), // fastest knock this tick, m/s
      down: new Uint8Array(N), // 1 when something underneath holds it up
      force: new Float64Array(N * 6),
      joints: new Float64Array(links.length * SLOT),
      memory: new Map(), // contact points from the last tick
      touches: new Map(),
      last: list.map((b) => [b.$position, b.$velocity, b.$facing, b.$spin]),
      knocks: [], // for sound and sparks only
      rubs: [],
    };
  }

  const copy = (s) => ({ ...s, still: s.still.slice(), group: s.group.slice(), hit: s.hit.slice(), down: s.down.slice(), force: s.force.slice(), joints: s.joints.slice(), last: s.last.slice() });

  // --- one tick -----------------------------------------------------------------------

  function load(state, list, env) {
    for (let i = 0; i < N; i++) {
      const b = list[i];
      if (!b.$active && idle[i]) continue;
      const { solid: s, mass } = bodies[i];
      present[i] = b.$active ? 1 : 0;
      const still = s.endless || b.$fixed;
      frozen[i] = b.$upright ? 1 : 0;
      im[i] = present[i] && !still ? 1 / mass : 0;
      const before = state.last[i];
      const touched = before[0] !== b.$position || before[1] !== b.$velocity || before[2] !== b.$facing || before[3] !== b.$spin;
      px.set(b.$position, i * 3);
      vl.set(b.$velocity, i * 3);
      wl.set(b.$spin, i * 3);
      const q = b.$facing;
      const size = sqrt(q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3]) || 1;
      for (let a = 0; a < 4; a++) qt[i * 4 + a] = q[a] / size;
      if (frozen[i] && !still) wl.fill(0, i * 3, i * 3 + 3);
      if (!present[i]) awake[i] = 0;
      else if (still) awake[i] = 0;
      else {
        const f = state.force;
        const pushed = f[i * 6] !== 0 || f[i * 6 + 1] !== 0 || f[i * 6 + 2] !== 0 || f[i * 6 + 3] !== 0 || f[i * 6 + 4] !== 0 || f[i * 6 + 5] !== 0;
        if (touched || pushed) {
          state.still[i] = 0;
          if (state.group[i] >= 0) wake(state, state.group[i]);
        }
        awake[i] = state.group[i] >= 0 ? 2 : 1;
      }
    }
    // Waking one of a sleeping group wakes them all, so look again.
    for (let i = 0; i < N; i++) if (awake[i] === 2 && state.group[i] < 0) awake[i] = 1;
    for (let i = 0; i < N; i++) {
      const b = list[i];
      if (!b.$active && idle[i]) continue;
      idle[i] = b.$active ? 0 : 1;
      const moving = awake[i] === 1 || (im[i] === 0 && (vl[i * 3] !== 0 || vl[i * 3 + 1] !== 0 || vl[i * 3 + 2] !== 0 || wl[i * 3] !== 0 || wl[i * 3 + 1] !== 0 || wl[i * 3 + 2] !== 0));
      const was = placed[i];
      if (moving || !was || was[0] !== b.$position || was[1] !== b.$facing) {
        matrix(qt[i * 4], qt[i * 4 + 1], qt[i * 4 + 2], qt[i * 4 + 3], rm, i * 9);
        if (present[i]) place(i);
        placed[i] = [b.$position, b.$facing];
      }
      turnInertia(i);
      dp.fill(0, i * 3, i * 3 + 3);
      da.fill(0, i * 3, i * 3 + 3);
      free[i] = 1;
      wet[i] = env.water !== null && awake[i] === 1 && box[i * 6 + 1] < env.water + env.waveHeight * 1.2 ? 1 : 0;
    }
    state.hit.fill(0);
  }

  function wake(state, group) {
    for (let i = 0; i < N; i++) {
      if (state.group[i] !== group) continue;
      state.group[i] = -1;
      state.still[i] = 0;
      if (awake[i] === 2) awake[i] = 1;
    }
  }

  const order = [];
  /** Pairs of parts that are close enough to look at. */
  function pairs(dt, each) {
    order.length = 0;
    const lands = [];
    for (let i = 0; i < N; i++) {
      if (!present[i]) continue;
      for (const part of partsOf[i]) (part.box[0] === -Infinity ? lands : order).push(part);
    }
    const reach = (part) => {
      const i = part.body * 3;
      return awake[part.body] === 1 || im[part.body] === 0 ? 0.01 + dt * (abs(vl[i]) + abs(vl[i + 1]) + abs(vl[i + 2])) : 0.01;
    };
    for (const p of order) p.reach = reach(p);
    order.sort((a, b) => a.box[0] - a.reach - (b.box[0] - b.reach) || a.id - b.id);
    for (let i = 0; i < order.length; i++) {
      const A = order[i];
      const end = A.box[3] + A.reach;
      const calm = awake[A.body] !== 1;
      for (const L of lands) if (!calm && A.box[1] - A.reach <= L.box[4]) each(A, L);
      for (let j = i + 1; j < order.length; j++) {
        const B = order[j];
        if (B.box[0] - B.reach > end) break;
        if (calm && awake[B.body] !== 1) continue;
        if (A.body === B.body) continue;
        const r = A.reach + B.reach;
        if (A.box[1] - r > B.box[4] || B.box[1] - r > A.box[4] || A.box[2] - r > B.box[5] || B.box[2] - r > A.box[5]) continue;
        each(A, B);
      }
    }
  }

  let weathered = 1; // how much grip the weather leaves
  const slippery = (env) => (1 - 0.35 * env.rain) * (1 - 0.65 * env.snow);

  /** The hits that are about to land on things that can break. */
  function blowsIn(live, reach) {
    const blows = [];
    for (const c of live) {
      if (!fragile[c.a] && !fragile[c.b]) continue;
      let hit = null;
      let mass = 0;
      for (const p of c.points) {
        if (p.gap + p.closing * reach > 0) continue;
        mass += p.mass;
        if (!hit || p.closing < hit.closing) hit = p;
      }
      if (!hit || hit.closing > -BREAK_FROM) continue;
      mass = min(mass, 1 / (im[c.a] + im[c.b]));
      blows.push({ a: c.a, b: c.b, at: [hit.x, hit.y, hit.z], n: [hit.nx, hit.ny, hit.nz], speed: -hit.closing, mass, energy: 0.5 * mass * hit.closing * hit.closing });
    }
    return blows;
  }

  function step(state, list, env, dt, breaker) {
    load(state, list, env);
    let substeps = min(16, max(2, Math.ceil(dt * SMALL_STEP - 1e-6)));
    let h = dt / substeps;
    const contacts = [];
    const touches = new Map();
    const memory = new Map();
    const woken = new Set();
    weathered = slippery(env);
    state.knocks = [];
    state.rubs = [];

    pairs(dt, (A0, B0) => {
      let A = A0;
      let B = B0;
      const ghost = list[A.body].$ghost || list[B.body].$ghost;
      if (joined.has(min(A.body, B.body) * N + max(A.body, B.body))) return;
      if (!im[A.body] && !im[B.body] && !ghost) return;
      // Land comes last, then flat-faced solids, then round ones; ties go by number.
      const rank = (p) => (p.type === ROUND ? 0 : p.type === HULL ? 1 : 2);
      if (rank(A) > rank(B) || (rank(A) === rank(B) && A.id > B.id)) [A, B] = [B, A];
      const a = A.body;
      const b = B.body;
      const margin = ghost ? 0 : min(0.5, 0.01 + dt * sqrt(sq(vl[a * 3] - vl[b * 3]) + sq(vl[a * 3 + 1] - vl[b * 3 + 1]) + sq(vl[a * 3 + 2] - vl[b * 3 + 2])) + dt * (sqrt(sq(wl[a * 3]) + sq(wl[a * 3 + 1]) + sq(wl[a * 3 + 2])) * min(10, bodies[a].solid.radius) + (B.type === ROUND || B.type === HULL ? sqrt(sq(wl[b * 3]) + sq(wl[b * 3 + 1]) + sq(wl[b * 3 + 2])) * bodies[b].solid.radius : 0)));
      const points = [];
      const out = (nx, ny, nz, x, y, z, gap, id) => points.push({ nx, ny, nz, x, y, z, gap, id });
      if (B.type === ROUND) roundRound(A, B, margin, out);
      else if (B.type === HULL) (A.type === ROUND ? roundHull : hullHull)(A, B, margin, out);
      else if (A.type === ROUND || A.type === HULL) anyLand(A, B, margin, out);
      if (!points.length && !ghost) sweep(A, B, dt, out);
      if (!points.length) return;
      const pair = min(a, b) * N + max(a, b);
      if (points.some((p) => p.gap < 0.003)) touches.set(pair, touches.get(pair) ?? 0);
      if (ghost) return;
      const land = B.land?.route ? onRoad(B.land, points[0]?.x ?? 0, points[0]?.z ?? 0) : 0;
      const mix = meet(bodies[a].material, land ? ROAD[land] : bodies[b].material);
      if (B.land) mix.friction *= weathered; // only land is sure to lie in the open
      const key = A.id * parts.length + B.id;
      const old = state.memory.get(key);
      const live = { a, b, pair, key, friction: mix.friction, bounce: mix.bounce, roll: mix.roll * min(A.r || A.turns || Infinity, B.r || B.turns || Infinity, bodies[a].solid.radius, bodies[b].solid.radius), old, points: [], spin: [0, 0, 0], stiff: im[a] === 0 || im[b] === 0 };
      if (live.roll === Infinity || (A.type !== ROUND && B.type !== ROUND && !A.turns && !B.turns)) live.roll = 0;
      for (const p of points) live.points.push(makePoint(live, p, old));
      contacts.push(live);
      if (im[a] && im[b]) {
        if (awake[a] === 2 && moves(b)) woken.add(state.group[a]);
        if (awake[b] === 2 && moves(a)) woken.add(state.group[b]);
      } else if (awake[a] === 2 || awake[b] === 2) {
        // A fixed thing that moves, such as a lift, wakes what stands on it.
        woken.add(state.group[awake[a] === 2 ? a : b]);
      }
    });
    for (const g of woken) if (g >= 0) wake(state, g);
    // Contacts among sleepers are kept as they were, so piles stay calm when woken.
    for (const [key, m] of state.memory) {
      const calm = (i) => im[i] === 0 || awake[i] === 2;
      if (calm(m.a) && calm(m.b) && (im[m.a] || im[m.b]) && present[m.a] && present[m.b]) {
        memory.set(key, m);
        if (state.touches.has(m.pair)) touches.set(m.pair, state.touches.get(m.pair));
      }
    }

    contacts.sort((x, y) => x.key - y.key);
    const live = contacts.filter((c) => awake[c.a] === 1 || awake[c.b] === 1);
    if (breaker) {
      const blows = blowsIn(live, dt + h); // the last substep already braces for the next one
      if (blows.length && breaker(blows)) return true; // the world has changed, so begin the tick again
    }
    // A great heap is shaken half as finely, which nobody can see and every phone can feel.
    if (live.length > MANY && substeps >= 8) [substeps, h] = [substeps / 2, h * 2];
    for (const c of live) for (const i of [c.a, c.b]) free[i] = 0;
    currentH = h;
    fastestTurn = TURN_MOST / dt;
    prepareJoints(state);
    const contactSoft = soft(min(CONTACT_HERTZ, 0.25 / h), CONTACT_DAMPING, h);
    const hard = soft(min(CONTACT_HERTZ, 0.25 / h) * 2, CONTACT_DAMPING, h);
    const jointSoft = soft(min(JOINT_HERTZ, 0.25 / h), JOINT_DAMPING, h);

    for (let s = 0; s < substeps; s++) {
      forces(state, env, h);
      for (const c of live) if (c.bounce > 0) approachOf(c);
      warmJoints();
      for (const c of live) warm(c);
      solveJoints(h, jointSoft, true);
      for (const c of live) solve(c, h, c.stiff ? hard : contactSoft, true);
      move(h);
      solveJoints(h, jointSoft, false);
      for (const c of live) solve(c, h, c.stiff ? hard : contactSoft, false);
      // Bounce at the moment of the hit, not at the end of the tick, so that timing is right too.
      for (const c of live) if (c.bounce > 0) bounce(c);
    }

    const down = new Uint8Array(N);
    const pull = sqrt(sq(env.gravity[0]) + sq(env.gravity[1]) + sq(env.gravity[2])) || 1;
    for (let i = 0; i < N; i++) if (awake[i] === 2) down[i] = state.down[i];
    for (const c of live) {
      let total = 0;
      let deepest = c.points[0];
      for (const p of c.points) {
        total += p.most;
        if (p.most > deepest.most) deepest = p;
      }
      memory.set(c.key, { a: c.a, b: c.b, pair: c.pair, spin: c.spin, points: c.points.map((p) => [p.id, p.push, p.tx * p.t1 + p.sx * p.t2, p.ty * p.t1 + p.sy * p.t2, p.tz * p.t1 + p.sz * p.t2]) });
      if (total <= 0) continue;
      touches.set(c.pair, (touches.get(c.pair) ?? 0) + total);
      const up = deepest.nx * env.gravity[0] + deepest.ny * env.gravity[1] + deepest.nz * env.gravity[2];
      if (up > 0.5 * pull) down[c.a] = 1;
      if (up < -0.5 * pull) down[c.b] = 1;
      const speed = -deepest.closing;
      if (speed > 0.05) {
        state.hit[c.a] = max(state.hit[c.a], speed);
        state.hit[c.b] = max(state.hit[c.b], speed);
      }
      if (speed > 0.12 && (!c.old || speed > 0.5)) state.knocks.push({ a: c.a, b: c.b, at: [deepest.x, deepest.y, deepest.z], speed, push: total });
      else if (c.old) {
        const [vx, vy, vz] = slide(c, deepest);
        const slip = sqrt(vx * vx + vy * vy + vz * vz);
        const turn = sqrt(sq(wl[c.a * 3] - wl[c.b * 3]) + sq(wl[c.a * 3 + 1] - wl[c.b * 3 + 1]) + sq(wl[c.a * 3 + 2] - wl[c.b * 3 + 2]));
        if (slip > 0.05 || (c.roll > 0 && turn > 0.5)) state.rubs.push({ a: c.a, b: c.b, at: [deepest.x, deepest.y, deepest.z], slip, turn, push: total / dt });
      }
    }
    storeJoints();
    state.memory = memory;
    state.touches = touches;
    state.down = down;
    settle(state, live, dt);
    state.force.fill(0);
    for (let i = 0; i < N; i++) {
      const b = list[i];
      if (idle[i]) continue;
      if (awake[i] === 1) {
        b.$position = [px[i * 3], px[i * 3 + 1], px[i * 3 + 2]];
        b.$velocity = [vl[i * 3], vl[i * 3 + 1], vl[i * 3 + 2]];
        b.$facing = [qt[i * 4], qt[i * 4 + 1], qt[i * 4 + 2], qt[i * 4 + 3]];
        b.$spin = [wl[i * 3], wl[i * 3 + 1], wl[i * 3 + 2]];
      } else if (present[i] && im[i] === 0 && !bodies[i].solid.endless) {
        const moves = vl[i * 3] !== 0 || vl[i * 3 + 1] !== 0 || vl[i * 3 + 2] !== 0;
        if (moves) b.$position = [px[i * 3], px[i * 3 + 1], px[i * 3 + 2]];
        if (wl[i * 3] !== 0 || wl[i * 3 + 1] !== 0 || wl[i * 3 + 2] !== 0) b.$facing = [qt[i * 4], qt[i * 4 + 1], qt[i * 4 + 2], qt[i * 4 + 3]];
      }
      state.last[i] = [b.$position, b.$velocity, b.$facing, b.$spin];
    }
    return false;
  }

  const moves = (i) => awake[i] === 1 && sq(vl[i * 3]) + sq(vl[i * 3 + 1]) + sq(vl[i * 3 + 2]) + (sq(wl[i * 3]) + sq(wl[i * 3 + 1]) + sq(wl[i * 3 + 2])) * sq(min(1, bodies[i].solid.radius)) > sq(calmBelow[i]);

  // --- contacts -------------------------------------------------------------------------

  /** Something small that moves further than its own size in one tick could jump over a wall, so look along its path. */
  function sweep(A, B, dt, out) {
    const [a, b] = [A.body * 3, B.body * 3];
    const way = [vl[a] - vl[b], vl[a + 1] - vl[b + 1], vl[a + 2] - vl[b + 2]];
    const far = dt * sqrt(sq(way[0]) + sq(way[1]) + sq(way[2]));
    if (far < 0.5) return;
    const flip = B.type === ROUND || (B.type === HULL && bodies[B.body].solid.radius < bodies[A.body].solid.radius);
    const [small, big] = flip ? [B, A] : [A, B];
    const dir = way.map((v) => ((flip ? -v : v) * dt) / far);
    const t = rayPart(big, small.c, dir, far + bodies[small.body].solid.radius);
    if (t === Infinity) return;
    const n = [struck[0], struck[1], struck[2]];
    const size = small.type === ROUND ? small.r : bodies[small.body].solid.radius * 0.6;
    const gap = -(dir[0] * n[0] + dir[1] * n[1] + dir[2] * n[2]) * t - size;
    const at = small.c.map((v, k) => v - n[k] * size);
    const k = flip ? 1 : -1;
    out(k * n[0], k * n[1], k * n[2], at[0], at[1], at[2], gap, 7777);
  }

  function makePoint(c, { nx, ny, nz, x, y, z, gap, id }, old) {
    const { a, b } = c;
    const [ax, ay, az] = [x - px[a * 3], y - px[a * 3 + 1], z - px[a * 3 + 2]];
    const [bx, by, bz] = im[b] === 0 && bodies[b].solid.endless ? [0, 0, 0] : [x - px[b * 3], y - px[b * 3 + 1], z - px[b * 3 + 2]];
    // Any two directions across the normal will do, as long as they are always the same two.
    let [tx, ty, tz] = abs(nx) < 0.6 ? [0, -nz, ny] : [nz, 0, -nx];
    const l = sqrt(tx * tx + ty * ty + tz * tz);
    [tx, ty, tz] = [tx / l, ty / l, tz / l];
    const [sx, sy, sz] = [ny * tz - nz * ty, nz * tx - nx * tz, nx * ty - ny * tx];
    const k = bendiness(a, ax, ay, az, nx, ny, nz) + bendiness(b, bx, by, bz, nx, ny, nz);
    const k1 = bendiness(a, ax, ay, az, tx, ty, tz) + bendiness(b, bx, by, bz, tx, ty, tz);
    const k2 = bendiness(a, ax, ay, az, sx, sy, sz) + bendiness(b, bx, by, bz, sx, sy, sz);
    const p = { id, nx, ny, nz, x, y, z, gap, ax, ay, az, bx, by, bz, tx, ty, tz, sx, sy, sz, mass: k > 0 ? 1 / k : 0, m1: k1 > 0 ? 1 / k1 : 0, m2: k2 > 0 ? 1 / k2 : 0, push: 0, t1: 0, t2: 0, most: 0, closing: 0 };
    const vx = vl[b * 3] + wl[b * 3 + 1] * bz - wl[b * 3 + 2] * by - vl[a * 3] - wl[a * 3 + 1] * az + wl[a * 3 + 2] * ay;
    const vy = vl[b * 3 + 1] + wl[b * 3 + 2] * bx - wl[b * 3] * bz - vl[a * 3 + 1] - wl[a * 3 + 2] * ax + wl[a * 3] * az;
    const vz = vl[b * 3 + 2] + wl[b * 3] * by - wl[b * 3 + 1] * bx - vl[a * 3 + 2] - wl[a * 3] * ay + wl[a * 3 + 1] * ax;
    p.closing = vx * nx + vy * ny + vz * nz;
    const was = old?.points.find((o) => o[0] === id);
    if (was) {
      // Turn last tick's friction into this tick's directions.
      const [, push, ox, oy, oz] = was;
      p.push = push;
      p.t1 = ox * tx + oy * ty + oz * tz;
      p.t2 = ox * sx + oy * sy + oz * sz;
    }
    if (old && c.spin[0] === 0 && c.spin[1] === 0 && c.spin[2] === 0) c.spin = old.spin.slice();
    return p;
  }

  function impulse(c, p, x, y, z) {
    const { a, b } = c;
    if (im[a]) {
      vl[a * 3] -= im[a] * x;
      vl[a * 3 + 1] -= im[a] * y;
      vl[a * 3 + 2] -= im[a] * z;
      spinUp(a, p.ay * z - p.az * y, p.az * x - p.ax * z, p.ax * y - p.ay * x, -1);
    }
    if (im[b]) {
      vl[b * 3] += im[b] * x;
      vl[b * 3 + 1] += im[b] * y;
      vl[b * 3 + 2] += im[b] * z;
      spinUp(b, p.by * z - p.bz * y, p.bz * x - p.bx * z, p.bx * y - p.by * x, 1);
    }
  }

  function warm(c) {
    for (const p of c.points) {
      impulse(c, p, p.nx * p.push + p.tx * p.t1 + p.sx * p.t2, p.ny * p.push + p.ty * p.t1 + p.sy * p.t2, p.nz * p.push + p.tz * p.t1 + p.sz * p.t2);
    }
    if (c.roll > 0) {
      if (im[c.a]) spinUp(c.a, c.spin[0], c.spin[1], c.spin[2], -1);
      if (im[c.b]) spinUp(c.b, c.spin[0], c.spin[1], c.spin[2], 1);
    }
  }

  const rel = [0, 0, 0];
  function between(c, p) {
    const a = c.a * 3;
    const b = c.b * 3;
    rel[0] = vl[b] + wl[b + 1] * p.bz - wl[b + 2] * p.by - vl[a] - wl[a + 1] * p.az + wl[a + 2] * p.ay;
    rel[1] = vl[b + 1] + wl[b + 2] * p.bx - wl[b] * p.bz - vl[a + 1] - wl[a + 2] * p.ax + wl[a] * p.az;
    rel[2] = vl[b + 2] + wl[b] * p.by - wl[b + 1] * p.bx - vl[a + 2] - wl[a] * p.ay + wl[a + 1] * p.ax;
    return rel;
  }
  const slide = (c, p) => {
    const [x, y, z] = between(c, p);
    const n = x * p.nx + y * p.ny + z * p.nz;
    return [x - n * p.nx, y - n * p.ny, z - n * p.nz];
  };

  function solve(c, h, softness, push) {
    const a = c.a * 3;
    const b = c.b * 3;
    let load = 0;
    for (const p of c.points) {
      // How the gap has changed since the start of the tick.
      const mx = dp[b] + da[b + 1] * p.bz - da[b + 2] * p.by - dp[a] - da[a + 1] * p.az + da[a + 2] * p.ay;
      const my = dp[b + 1] + da[b + 2] * p.bx - da[b] * p.bz - dp[a + 1] - da[a + 2] * p.ax + da[a] * p.az;
      const mz = dp[b + 2] + da[b] * p.by - da[b + 1] * p.bx - dp[a + 2] - da[a] * p.ay + da[a + 1] * p.ax;
      const gap = p.gap + mx * p.nx + my * p.ny + mz * p.nz;
      let bias = 0;
      let mass = 1;
      let keep = 0;
      if (gap > 0) bias = gap / h;
      else if (push) {
        bias = max(softness.rate * gap, -FASTEST_PUSH);
        mass = softness.mass;
        keep = softness.keep;
      }
      const v = between(c, p);
      const vn = v[0] * p.nx + v[1] * p.ny + v[2] * p.nz;
      const want = max(0, p.push - p.mass * mass * (vn + bias) - keep * p.push);
      const change = want - p.push;
      p.push = want;
      if (want > p.most) p.most = want;
      load += want;
      if (change !== 0) impulse(c, p, p.nx * change, p.ny * change, p.nz * change);
    }
    for (const p of c.points) {
      const v = between(c, p);
      let t1 = p.t1 - p.m1 * (v[0] * p.tx + v[1] * p.ty + v[2] * p.tz);
      let t2 = p.t2 - p.m2 * (v[0] * p.sx + v[1] * p.sy + v[2] * p.sz);
      const limit = c.friction * p.push;
      const size = sqrt(t1 * t1 + t2 * t2);
      if (size > limit) {
        const k = size > 0 ? limit / size : 0;
        t1 *= k;
        t2 *= k;
      }
      const [d1, d2] = [t1 - p.t1, t2 - p.t2];
      p.t1 = t1;
      p.t2 = t2;
      if (d1 !== 0 || d2 !== 0) impulse(c, p, p.tx * d1 + p.sx * d2, p.ty * d1 + p.sy * d2, p.tz * d1 + p.sz * d2);
    }
    if (c.roll > 0) {
      const [x, y, z] = [wl[b] - wl[a], wl[b + 1] - wl[a + 1], wl[b + 2] - wl[a + 2]];
      const k = max(twistiness(c.a, 1, 0, 0), twistiness(c.a, 0, 1, 0), twistiness(c.a, 0, 0, 1)) + max(twistiness(c.b, 1, 0, 0), twistiness(c.b, 0, 1, 0), twistiness(c.b, 0, 0, 1));
      if (k > 0) {
        let s = [c.spin[0] - x / k, c.spin[1] - y / k, c.spin[2] - z / k];
        const limit = c.roll * load;
        const size = sqrt(s[0] * s[0] + s[1] * s[1] + s[2] * s[2]);
        if (size > limit) s = s.map((q) => (size > 0 ? (q * limit) / size : 0));
        const d = [s[0] - c.spin[0], s[1] - c.spin[1], s[2] - c.spin[2]];
        c.spin = s;
        if (im[c.a]) spinUp(c.a, d[0], d[1], d[2], -1);
        if (im[c.b]) spinUp(c.b, d[0], d[1], d[2], 1);
      }
    }
  }

  /** Notes how fast points come together, until they meet. */
  function approachOf(c) {
    for (const p of c.points) {
      if (p.most > 0) continue;
      const v = between(c, p);
      p.closing = v[0] * p.nx + v[1] * p.ny + v[2] * p.nz;
    }
  }
  function bounce(c) {
    for (const p of c.points) {
      if (p.done || p.closing > -BOUNCE_FROM || p.most === 0) continue;
      p.done = true;
      const v = between(c, p);
      const vn = v[0] * p.nx + v[1] * p.ny + v[2] * p.nz;
      const want = max(0, p.push - p.mass * (vn + c.bounce * p.closing));
      const change = want - p.push;
      p.push = want;
      p.most = max(p.most, want);
      impulse(c, p, p.nx * change, p.ny * change, p.nz * change);
    }
  }

  // --- forces and motion -------------------------------------------------------------------

  const accel = new Float64Array(N * 3);
  function forces(state, env, h) {
    const [gx, gy, gz] = env.gravity;
    for (let i = 0; i < N; i++) {
      if (awake[i] !== 1) continue;
      const v = i * 3;
      const f = i * 6;
      const before = [vl[v], vl[v + 1], vl[v + 2]];
      const { solid: s, mass } = bodies[i];
      vl[v] += h * (gx + state.force[f] / mass);
      vl[v + 1] += h * (gy + state.force[f + 1] / mass);
      vl[v + 2] += h * (gz + state.force[f + 2] / mass);
      spinUp(i, h * state.force[f + 3], h * state.force[f + 4], h * state.force[f + 5], 1);
      if (env.air > 0) {
        const ball = s.parts.length === 1 && s.parts[0].type === ROUND && s.parts[0].half === 0;
        const [wx, wy, wz] = [vl[v] - env.wind[0], vl[v + 1] - env.wind[1], vl[v + 2] - env.wind[2]];
        const speed = sqrt(wx * wx + wy * wy + wz * wz);
        if (speed > 1e-6) {
          const cd = ball ? ballDrag(speed, s.radius) : s.drag;
          const k = (0.5 * env.air * cd * s.face * speed) / mass;
          const slow = 1 / (1 + h * k) - 1;
          vl[v] += wx * slow;
          vl[v + 1] += wy * slow;
          vl[v + 2] += wz * slow;
          const [sx, sy, sz] = [wl[v], wl[v + 1], wl[v + 2]];
          const turn = sqrt(sx * sx + sy * sy + sz * sz);
          if (ball && turn > 1e-6) {
            // A spinning ball curves (the Magnus effect).
            const lift = (h * 0.5 * env.air * s.face * speed) / (mass * (2 * turn + speed / s.radius));
            vl[v] += lift * (sy * wz - sz * wy);
            vl[v + 1] += lift * (sz * wx - sx * wz);
            vl[v + 2] += lift * (sx * wy - sy * wx);
          }
          if (turn > 1e-6 && !frozen[i]) {
            const kr = 1 / (1 + (h * 0.05 * env.air * s.face * (s.radius * sq(s.radius)) * turn) / (bodies[i].I[0] + 1e-12));
            wl[v] *= kr;
            wl[v + 1] *= kr;
            wl[v + 2] *= kr;
          }
        }
      }
      if (wet[i]) float(i, env, h);
      accel[v] = vl[v] - before[0];
      accel[v + 1] = vl[v + 1] - before[1];
      accel[v + 2] = vl[v + 2] - before[2];
    }
  }

  function float(i, env, h) {
    const { solid: s, mass } = bodies[i];
    const cells = s.fluid;
    const each = s.volume / cells.length;
    const m = i * 9;
    const v = i * 3;
    const upright = abs(rm[m + 4]);
    const [cw, ch, cd] = cells.size;
    const tall = max(1e-3, upright * ch + abs(rm[m + 3]) * cw + abs(rm[m + 5]) * cd);
    let under = 0;
    const g = -env.gravity[1];
    for (const c of cells) {
      const r = [rm[m] * c[0] + rm[m + 1] * c[1] + rm[m + 2] * c[2], rm[m + 3] * c[0] + rm[m + 4] * c[1] + rm[m + 5] * c[2], rm[m + 6] * c[0] + rm[m + 7] * c[1] + rm[m + 8] * c[2]];
      const x = px[v] + r[0];
      const z = px[v + 2] + r[2];
      const top = env.water + (env.waves.length ? waveAt(env.waves, x, z, env.time) : 0);
      const part = min(1, max(0, (top - (px[v + 1] + r[1]) + tall / 2) / tall));
      if (part === 0) continue;
      under += part / cells.length;
      shove(i, r, 0, h * WATER * each * part * g, 0, 1);
    }
    if (under === 0) return;
    // Water drag, solved so that it can only ever slow things down.
    const speed = sqrt(sq(vl[v]) + sq(vl[v + 1]) + sq(vl[v + 2]));
    const resist = (calm) => 1 / (1 + (h * under * WATER * s.face * (0.5 * s.drag * speed + calm)) / mass);
    const [along, bob] = [resist(0.05), resist(0.9)]; // bobbing also spends energy making waves
    vl[v] *= along;
    vl[v + 1] *= bob;
    vl[v + 2] *= along;
    const turn = sqrt(sq(wl[v]) + sq(wl[v + 1]) + sq(wl[v + 2]));
    const spinK = 1 / (1 + (h * under * WATER * s.face * s.radius * s.radius * (0.15 * turn * s.radius + 0.1)) / (bodies[i].I[0] + bodies[i].I[8]));
    wl[v] *= spinK;
    wl[v + 1] *= spinK;
    wl[v + 2] *= spinK;
  }

  const turnBy = (i, x, y, z) => {
    const q = i * 4;
    const [a, b, c, d] = [qt[q], qt[q + 1], qt[q + 2], qt[q + 3]];
    const nx = a + 0.5 * (x * d + y * c - z * b);
    const ny = b + 0.5 * (y * d + z * a - x * c);
    const nz = c + 0.5 * (z * d + x * b - y * a);
    const nw = d - 0.5 * (x * a + y * b + z * c);
    const l = 1 / sqrt(nx * nx + ny * ny + nz * nz + nw * nw);
    qt[q] = nx * l;
    qt[q + 1] = ny * l;
    qt[q + 2] = nz * l;
    qt[q + 3] = nw * l;
  };

  function move(h) {
    for (let i = 0; i < N; i++) {
      const v = i * 3;
      if (awake[i] !== 1) {
        if (im[i] !== 0 || !present[i]) continue;
        for (let a = 0; a < 3; a++) {
          px[v + a] += h * vl[v + a];
          dp[v + a] += h * vl[v + a];
          da[v + a] += h * wl[v + a];
        }
        if (wl[v] !== 0 || wl[v + 1] !== 0 || wl[v + 2] !== 0) turnBy(i, h * wl[v], h * wl[v + 1], h * wl[v + 2]);
        continue;
      }
      const rush = sqrt(sq(vl[v]) + sq(vl[v + 1]) + sq(vl[v + 2])) / SPEED_MOST;
      if (rush > 1) for (let a = 0; a < 3; a++) vl[v + a] /= rush;
      // With nothing touching it, a body follows its exact curve, not a staircase.
      const back = free[i] ? 0.5 * h : 0;
      for (let a = 0; a < 3; a++) {
        const d = h * vl[v + a] - back * accel[v + a];
        px[v + a] += d;
        dp[v + a] += d;
        da[v + a] += h * wl[v + a];
      }
      if (frozen[i]) continue;
      const I = bodies[i].I;
      const even = abs(I[0] - I[4]) + abs(I[4] - I[8]) + abs(I[1]) + abs(I[2]) + abs(I[5]) < 1e-9 * I[0];
      if (even) {
        turnBy(i, h * wl[v], h * wl[v + 1], h * wl[v + 2]);
        continue;
      }
      // Contacts are found once a tick, so a thing that touches another can't be followed round more than about
      // half a turn in that time. In the air it is a fifth of a turn for each substep.
      const quick = sqrt(sq(wl[v]) + sq(wl[v + 1]) + sq(wl[v + 2])) / (free[i] ? 1.3 / h : fastestTurn);
      if (quick > 1) for (let a = 0; a < 3; a++) wl[v + a] /= quick;
      // Keep angular momentum fixed while the body turns, which gives real wobble and tumbling.
      const w = [wl[v], wl[v + 1], wl[v + 2]];
      const m = i * 9;
      matrix(qt[i * 4], qt[i * 4 + 1], qt[i * 4 + 2], qt[i * 4 + 3], rm, m);
      const back3 = (x, y, z) => [rm[m] * x + rm[m + 3] * y + rm[m + 6] * z, rm[m + 1] * x + rm[m + 4] * y + rm[m + 7] * z, rm[m + 2] * x + rm[m + 5] * y + rm[m + 8] * z];
      const times = (M, u) => [M[0] * u[0] + M[1] * u[1] + M[2] * u[2], M[3] * u[0] + M[4] * u[1] + M[5] * u[2], M[6] * u[0] + M[7] * u[1] + M[8] * u[2]];
      const L = turned(i, times(I, back3(...w)));
      const q = [qt[i * 4], qt[i * 4 + 1], qt[i * 4 + 2], qt[i * 4 + 3]];
      turnBy(i, 0.5 * h * w[0], 0.5 * h * w[1], 0.5 * h * w[2]);
      matrix(qt[i * 4], qt[i * 4 + 1], qt[i * 4 + 2], qt[i * 4 + 3], rm, m);
      const half = turned(i, times(bodies[i].invI, back3(...L)));
      qt.set(q, i * 4);
      turnBy(i, h * half[0], h * half[1], h * half[2]);
      matrix(qt[i * 4], qt[i * 4 + 1], qt[i * 4 + 2], qt[i * 4 + 3], rm, m);
      const next = turned(i, times(bodies[i].invI, back3(...L)));
      // Tumbling moves spin from one axis to another but never makes any. A long splinter that turns a
      // good part of a circle in one substep would seem to, so what it gained is taken off again.
      const [had, has] = [w[0] * L[0] + w[1] * L[1] + w[2] * L[2], next[0] * L[0] + next[1] * L[1] + next[2] * L[2]];
      const k = has > had && has > 0 ? sqrt(had / has) : 1;
      wl.set(next.map((u) => u * k), v);
      if (free[i]) turnInertia(i);
    }
  }

  function settle(state, live, dt) {
    for (let i = 0; i < N; i++) parent[i] = i;
    for (const c of live) if (im[c.a] && im[c.b]) unite(c.a, c.b);
    for (const j of work) if (j.a >= 0 && j.b >= 0 && im[j.a] && im[j.b]) unite(j.a, j.b);
    const calm = new Float64Array(N).fill(Infinity);
    const crowd = new Int32Array(N); // pieces of rubble in each heap, and how many of them still twitch
    const twitchy = new Int32Array(N);
    for (let i = 0; i < N; i++) {
      if (awake[i] !== 1) continue;
      const r = min(1, bodies[i].solid.radius);
      const speed = max(sqrt(sq(vl[i * 3]) + sq(vl[i * 3 + 1]) + sq(vl[i * 3 + 2])), r * sqrt(sq(wl[i * 3]) + sq(wl[i * 3 + 1]) + sq(wl[i * 3 + 2])));
      state.still[i] = speed < calmBelow[i] && !free[i] ? state.still[i] + dt : 0;
      const g = find(i);
      if (calmBelow[i] > SLEEP_BELOW) {
        crowd[g]++;
        if (state.still[i] < SLEEP_AFTER) {
          twitchy[g]++;
          if (speed < 0.4 && !free[i]) continue;
        }
      }
      calm[g] = min(calm[g], state.still[i]);
    }
    for (let i = 0; i < N; i++) {
      if (awake[i] !== 1) continue;
      const g = find(i);
      // One stone that rocks must not keep a whole heap awake.
      if (calm[g] < SLEEP_AFTER || twitchy[g] > crowd[g] / 25) continue;
      state.group[i] = find(i);
      vl.fill(0, i * 3, i * 3 + 3);
      wl.fill(0, i * 3, i * 3 + 3);
    }
  }

  // --- solving joints -------------------------------------------------------------------------

  let work = [];
  let currentH = 0;
  let fastestTurn = 0;

  function prepareJoints(state) {
    work = [];
    pins?.forEach((pin, n) => {
      const mem = state.joints.subarray(n * SLOT, n * SLOT + SLOT);
      const { a, b } = pin;
      if (mem[9] !== 0) return; // cut
      if ((a >= 0 && !present[a]) || (b >= 0 && !present[b])) return;
      const on = (i) => i >= 0 && im[i] > 0;
      if (!on(a) && !on(b)) return;
      if (on(a) && awake[a] === 2 && on(b) && awake[b] === 1) wake(state, state.group[a]);
      if (on(b) && awake[b] === 2 && on(a) && awake[a] === 1) wake(state, state.group[b]);
      if (!((on(a) && awake[a] === 1) || (on(b) && awake[b] === 1))) return;
      if (a >= 0) free[a] = 0;
      if (b >= 0) free[b] = 0;
      const ra = turned(a, pin.la);
      const j = { pin, mem, a, b, ra, lin: [mem[0], mem[1], mem[2]], ang: [mem[3], mem[4], mem[5]], motor: mem[6], stop: mem[10] };
      if (pin.kind === 'wheel') prepareWheel(j);
      else {
        j.rb = turned(b, pin.lb);
        j.gap = [0, 1, 2].map((k) => (b < 0 ? 0 : px[b * 3 + k]) + j.rb[k] - (a < 0 ? 0 : px[a * 3 + k]) - ra[k]);
        if (pin.kind === 'rope' || pin.kind === 'spring') {
          const long = sqrt(sq(j.gap[0]) + sq(j.gap[1]) + sq(j.gap[2]));
          j.n = long > 1e-9 ? j.gap.map((v) => v / long) : [0, 1, 0];
          j.long = long;
          const k = bendiness(a, ...ra, ...j.n) + bendiness(b, ...j.rb, ...j.n);
          j.mass = k > 0 ? 1 / k : 0;
        } else {
          j.K = pointMass(j, a, b);
          j.qa = a < 0 ? [0, 0, 0, 1] : [...qt.subarray(a * 4, a * 4 + 4)];
          j.qb = b < 0 ? [0, 0, 0, 1] : [...qt.subarray(b * 4, b * 4 + 4)];
          if (pin.axis) {
            j.x = turned(a, pin.xa);
            const side = abs(j.x[0]) < 0.7 ? [0, -j.x[2], j.x[1]] : [j.x[2], 0, -j.x[0]];
            const l = sqrt(sq(side[0]) + sq(side[1]) + sq(side[2]));
            j.y = side.map((v) => v / l);
            j.z = [j.x[1] * j.y[2] - j.x[2] * j.y[1], j.x[2] * j.y[0] - j.x[0] * j.y[2], j.x[0] * j.y[1] - j.x[1] * j.y[0]];
            j.angle = hingeAngle(j);
          }
        }
      }
      work.push(j);
    });
  }

  /** How far a hinge has turned from where it started. */
  function hingeAngle(j) {
    const sa = turned(j.a, j.pin.sa);
    const sb = turned(j.b, j.pin.sb);
    const c = sa[0] * sb[0] + sa[1] * sb[1] + sa[2] * sb[2];
    const s = (sa[1] * sb[2] - sa[2] * sb[1]) * j.x[0] + (sa[2] * sb[0] - sa[0] * sb[2]) * j.x[1] + (sa[0] * sb[1] - sa[1] * sb[0]) * j.x[2];
    return atan2(s, c);
  }

  function pointMass(j, a, b) {
    const K = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (const [i, r] of [[a, j.ra], [b, j.rb]]) {
      if (i < 0 || im[i] === 0) continue;
      const m = i * 9;
      const S = [0, r[2], -r[1], -r[2], 0, r[0], r[1], -r[0], 0]; // rows: e_k x r ... sign cancels
      for (let x = 0; x < 3; x++) {
        for (let y = 0; y < 3; y++) {
          let sum = x === y ? im[i] : 0;
          for (let p = 0; p < 3; p++) for (let q = 0; q < 3; q++) sum += S[x * 3 + p] * ii[m + p * 3 + q] * S[y * 3 + q];
          K[x * 3 + y] += sum;
        }
      }
    }
    return invert(K);
  }

  const angularMass = (j, n) => {
    const k = twistiness(j.a, ...n) + twistiness(j.b, ...n);
    return k > 0 ? 1 / k : 0;
  };
  const twistBoth = (j, n, k) => {
    if (j.a >= 0) spinUp(j.a, n[0] * k, n[1] * k, n[2] * k, -1);
    if (j.b >= 0) spinUp(j.b, n[0] * k, n[1] * k, n[2] * k, 1);
  };
  const relSpin = (j, n) => {
    let s = 0;
    for (let k = 0; k < 3; k++) s += n[k] * ((j.b < 0 ? 0 : wl[j.b * 3 + k]) - (j.a < 0 ? 0 : wl[j.a * 3 + k]));
    return s;
  };
  const relTurn = (j, n) => {
    let s = 0;
    for (let k = 0; k < 3; k++) s += n[k] * ((j.b < 0 ? 0 : da[j.b * 3 + k]) - (j.a < 0 ? 0 : da[j.a * 3 + k]));
    return s;
  };

  function warmJoints() {
    for (const j of work) {
      const { kind } = j.pin;
      if (kind === 'wheel') continue;
      if (kind === 'rope' || kind === 'spring') {
        const k = j.lin[0];
        shove(j.a, j.ra, j.n[0] * k, j.n[1] * k, j.n[2] * k, -1);
        shove(j.b, j.rb, j.n[0] * k, j.n[1] * k, j.n[2] * k, 1);
        continue;
      }
      shove(j.a, j.ra, ...j.lin, -1);
      shove(j.b, j.rb, ...j.lin, 1);
      if (kind === 'hinge') {
        twistBoth(j, j.y, j.ang[0]);
        twistBoth(j, j.z, j.ang[1]);
        twistBoth(j, j.x, j.motor + j.stop);
      } else if (kind !== 'ball') {
        [[1, 0, 0], [0, 1, 0], [0, 0, 1]].forEach((n, k) => twistBoth(j, n, j.ang[k]));
      }
    }
  }

  const va = [0, 0, 0];
  const vb = [0, 0, 0];
  function solveJoints(h, softness, push) {
    for (const j of work) {
      const { kind } = j.pin;
      if (kind === 'wheel') {
        if (push) solveWheel(j, h);
        continue;
      }
      const drift = [0, 1, 2].map((k) => {
        const [p, q] = [(k + 1) % 3, (k + 2) % 3];
        const mb = j.b < 0 ? 0 : dp[j.b * 3 + k] + da[j.b * 3 + p] * j.rb[q] - da[j.b * 3 + q] * j.rb[p];
        const ma = j.a < 0 ? 0 : dp[j.a * 3 + k] + da[j.a * 3 + p] * j.ra[q] - da[j.a * 3 + q] * j.ra[p];
        return j.gap[k] + mb - ma;
      });
      if (kind === 'rope' || kind === 'spring') solveLine(j, h, softness, push, drift);
      else {
        solveAngles(j, h, softness, push);
        solvePoint(j, softness, push, drift);
      }
    }
  }

  function solveLine(j, h, softness, push, drift) {
    const { n, pin } = j;
    speedAt(j.a, j.ra, va);
    speedAt(j.b, j.rb, vb);
    const v = (vb[0] - va[0]) * n[0] + (vb[1] - va[1]) * n[1] + (vb[2] - va[2]) * n[2];
    const long = drift[0] * n[0] + drift[1] * n[1] + drift[2] * n[2];
    const stretch = long - pin.length;
    let want;
    if (pin.kind === 'spring') {
      if (!push) return;
      const k = pin.stiffness;
      const c = pin.damping;
      const gamma = h * (c + h * k) > 0 ? 1 / (h * (c + h * k)) : 0;
      const bias = stretch * h * k * gamma;
      const m = j.mass > 0 ? 1 / (1 / j.mass + gamma) : 0;
      want = j.lin[0] - m * (v + bias + gamma * j.lin[0]);
    } else {
      let bias = 0;
      let mass = 1;
      let keep = 0;
      if (stretch < 0) bias = stretch / h;
      else if (push) {
        bias = softness.rate * stretch;
        mass = softness.mass;
        keep = softness.keep;
      }
      want = min(0, j.lin[0] - j.mass * mass * (v + bias) - keep * j.lin[0]);
    }
    const d = want - j.lin[0];
    j.lin[0] = want;
    shove(j.a, j.ra, n[0] * d, n[1] * d, n[2] * d, -1);
    shove(j.b, j.rb, n[0] * d, n[1] * d, n[2] * d, 1);
  }

  function solvePoint(j, softness, push, drift) {
    speedAt(j.a, j.ra, va);
    speedAt(j.b, j.rb, vb);
    const { pin } = j;
    const rate = push ? softness.rate : 0;
    const mass = push ? softness.mass : 1;
    const keep = push ? softness.keep : 0;
    if (pin.kind === 'slider') {
      // Hold it on the rail, and drive it along the rail.
      const one = (n, slot, target, most) => {
        const k = bendiness(j.a, ...j.ra, ...n) + bendiness(j.b, ...j.rb, ...n);
        if (k <= 0) return;
        speedAt(j.a, j.ra, va);
        speedAt(j.b, j.rb, vb);
        const v = (vb[0] - va[0]) * n[0] + (vb[1] - va[1]) * n[1] + (vb[2] - va[2]) * n[2];
        let d;
        if (slot < 3) {
          const off = drift[0] * n[0] + drift[1] * n[1] + drift[2] * n[2];
          const was = j.lin[0] * n[0] + j.lin[1] * n[1] + j.lin[2] * n[2];
          d = (-mass * (v + rate * off)) / k - keep * was;
        } else {
          const want = min(most, max(-most, j.motor - (v - target) / k));
          d = want - j.motor;
          j.motor = want;
        }
        for (let a = 0; a < 3; a++) j.lin[a] += slot < 3 ? n[a] * d : 0;
        shove(j.a, j.ra, n[0] * d, n[1] * d, n[2] * d, -1);
        shove(j.b, j.rb, n[0] * d, n[1] * d, n[2] * d, 1);
      };
      one(j.y, 0);
      one(j.z, 1);
      if (j.mem[8] > 0) one(j.x, 3, j.mem[7], j.mem[8] * currentH);
      return;
    }
    const v = [vb[0] - va[0] + rate * drift[0], vb[1] - va[1] + rate * drift[1], vb[2] - va[2] + rate * drift[2]];
    const { K } = j;
    const d = [0, 3, 6].map((r, k) => -mass * (K[r] * v[0] + K[r + 1] * v[1] + K[r + 2] * v[2]) - keep * j.lin[k]);
    for (let k = 0; k < 3; k++) j.lin[k] += d[k];
    shove(j.a, j.ra, ...d, -1);
    shove(j.b, j.rb, ...d, 1);
  }

  function solveAngles(j, h, softness, push) {
    const { pin } = j;
    if (pin.kind === 'ball') return;
    const rate = push ? softness.rate : 0;
    const mass = push ? softness.mass : 1;
    const keep = push ? softness.keep : 0;
    if (pin.kind === 'hinge') {
      const [target, most] = [j.mem[7], j.mem[8]];
      const mx = angularMass(j, j.x);
      if (most > 0) {
        const want = min(most * h, max(-most * h, j.motor - mx * (relSpin(j, j.x) - target)));
        twistBoth(j, j.x, want - j.motor);
        j.motor = want;
      }
      if (pin.low !== undefined) {
        const angle = j.angle + relTurn(j, j.x);
        const limit = (off, sign) => {
          const bias = off > 0 ? off / h : rate * off;
          const was = max(0, sign * j.stop);
          const want = max(0, was - mx * (sign * relSpin(j, j.x) + bias));
          twistBoth(j, j.x, sign * (want - was));
          j.stop = sign * want;
        };
        if (angle - pin.low < pin.high - angle) {
          if (j.stop <= 0 && angle - pin.low > 0.2) j.stop = 0;
          else limit(angle - pin.low, 1);
        } else if (j.stop >= 0 && pin.high - angle > 0.2) j.stop = 0;
        else limit(pin.high - angle, -1);
      }
      const xb = turned(j.b, pin.xb);
      const lean = [j.x[1] * xb[2] - j.x[2] * xb[1], j.x[2] * xb[0] - j.x[0] * xb[2], j.x[0] * xb[1] - j.x[1] * xb[0]];
      [j.y, j.z].forEach((n, k) => {
        const off = lean[0] * n[0] + lean[1] * n[1] + lean[2] * n[2] + relTurn(j, n);
        const m = angularMass(j, n);
        const d = -m * mass * (relSpin(j, n) + rate * off) - keep * j.ang[k];
        j.ang[k] += d;
        twistBoth(j, n, d);
      });
      return;
    }
    // Weld and slider: no turning at all.
    const now = mulInverse(j.qa, j.qb);
    const r = pin.rest;
    const e = mulBack(now, r);
    const s = e[3] < 0 ? -2 : 2;
    const off = rotate(j.qa, [e[0] * s, e[1] * s, e[2] * s]);
    [[1, 0, 0], [0, 1, 0], [0, 0, 1]].forEach((n, k) => {
      const d = -angularMass(j, n) * mass * (relSpin(j, n) + rate * (off[k] + relTurn(j, n))) - keep * j.ang[k];
      j.ang[k] += d;
      twistBoth(j, n, d);
    });
  }
  const mulBack = (a, b) => {
    // a * inverse(b)
    const [x, y, z, w] = [-b[0], -b[1], -b[2], b[3]];
    return [
      a[3] * x + a[0] * w + a[1] * z - a[2] * y,
      a[3] * y - a[0] * z + a[1] * w + a[2] * x,
      a[3] * z + a[0] * y - a[1] * x + a[2] * w,
      a[3] * w - a[0] * x - a[1] * y - a[2] * z,
    ];
  };

  function storeJoints() {
    for (const j of work) {
      const { mem } = j;
      for (let k = 0; k < 3; k++) {
        mem[k] = j.lin[k];
        mem[3 + k] = j.ang[k];
      }
      mem[6] = j.motor;
      mem[10] = j.stop;
      if (j.pin.kind === 'hinge') mem[11] = j.angle + relTurn(j, j.x);
      if (j.pin.kind === 'rope' || j.pin.kind === 'spring') mem[11] = j.long;
    }
  }

  // --- wheels -----------------------------------------------------------------------------------
  // A wheel is a ray with a spring, a damper and a tyre. The tyre follows the "magic formula"
  // (Pacejka): grip grows with slip, peaks, then falls away as the tyre slides.
  // Slots: 12 how fast it spins, 13 steering, 14 drive torque, 15 brake torque, 16 squash,
  // 17 load, 18 slip, 19 angle turned.

  function prepareWheel(j) {
    const { pin, mem, a } = j;
    const m = a * 9;
    const up = [rm[m + 1], rm[m + 4], rm[m + 7]];
    const hub = j.ra;
    const from = [0, 1, 2].map((k) => px[a * 3 + k] + hub[k]);
    const down = up.map((v) => -v);
    const reach = pin.travel + pin.radius;
    const hit = cast(from, down, reach, a);
    j.up = up;
    j.hit = hit.distance < reach ? hit : null;
    j.squash = j.hit ? reach - hit.distance : 0;
    const steer = mem[13];
    // Turn the car's own axes by the steering angle.
    const s = sinSmall(steer);
    const c = sqrt(max(0, 1 - s * s));
    j.roll = turned(a, [s, 0, -c]); // positive steering is to the right
    if (!j.hit) return;
    const n = hit.normal;
    const d = j.roll[0] * n[0] + j.roll[1] * n[1] + j.roll[2] * n[2];
    const f = j.roll.map((v, k) => v - n[k] * d);
    const l = sqrt(sq(f[0]) + sq(f[1]) + sq(f[2])) || 1;
    j.f = f.map((v) => v / l);
    j.s = [j.f[1] * n[2] - j.f[2] * n[1], j.f[2] * n[0] - j.f[0] * n[2], j.f[0] * n[1] - j.f[1] * n[0]];
    j.n = n;
    // Forces act at the ground, seen from the car's centre.
    j.at = [0, 1, 2].map((k) => from[k] + down[k] * hit.distance - px[a * 3 + k]);
    const under = hit.body < 0 ? null : bodies[hit.body];
    const shape = under?.solid.parts[0].land;
    const road = shape?.route ? onRoad(shape, px[a * 3] + j.at[0], px[a * 3 + 2] + j.at[2]) : 0;
    j.grip = sqrt(1.1 * (road ? ROAD[road].friction : under ? under.material.friction : 0.8)) * 1.05 * (shape ? weathered : 1);
  }
  const sinSmall = (x) => {
    const t = min(1.2, max(-1.2, x));
    const u = t * t;
    return t * (1 - (u / 6) * (1 - (u / 20) * (1 - u / 42)));
  };

  const tyre = (slip) => {
    // D sin(C atan(Bx - E(Bx - atan Bx))) with ordinary road tyre values, peak of 1.
    const bx = 10 * slip;
    const inner = bx - 0.97 * (bx - atan2(bx, 1));
    const angle = 1.5 * atan2(inner, 1);
    return sinTurn(angle);
  };
  const sinTurn = (x) => {
    const u = x * x;
    return x * (1 - (u / 6) * (1 - (u / 20) * (1 - (u / 42) * (1 - (u / 72) * (1 - u / 110)))));
  };

  function solveWheel(j, h) {
    const { pin, mem, a } = j;
    const inertia = 0.5 * pin.weight * pin.radius * pin.radius;
    let spin = mem[12] + (h * mem[14]) / inertia;
    const brake = (h * mem[15]) / inertia;
    mem[17] = 0;
    mem[18] = 0;
    mem[16] = j.squash;
    if (j.hit) {
      const at = speedAt(a, j.at, va);
      const vUp = at[0] * j.n[0] + at[1] * j.n[1] + at[2] * j.n[2];
      const moved = dp[a * 3] * j.n[0] + dp[a * 3 + 1] * j.n[1] + dp[a * 3 + 2] * j.n[2];
      const squash = max(0, j.squash - moved);
      let load = pin.stiffness * squash - pin.damping * vUp;
      if (squash > pin.travel) load += 8 * pin.stiffness * (squash - pin.travel);
      load = max(0, load);
      const vf = at[0] * j.f[0] + at[1] * j.f[1] + at[2] * j.f[2];
      const vs = at[0] * j.s[0] + at[1] * j.s[1] + at[2] * j.s[2];
      const rim = spin * pin.radius;
      const pace = max(abs(vf), 1.5);
      const slipLong = (rim - vf) / pace;
      const slipSide = -vs / pace;
      const slip = sqrt(slipLong * slipLong + slipSide * slipSide);
      const force = slip > 1e-9 ? (j.grip * load * tyre(slip)) / slip : 0;
      const kf = bendiness(a, ...j.at, ...j.f);
      const ks = bendiness(a, ...j.at, ...j.s);
      // Never push past the point where the slipping would stop.
      const share = pin.share;
      const mostF = abs(rim - vf) / (kf * share + (pin.radius * pin.radius) / inertia);
      const mostS = abs(vs) / (ks * share);
      const pushF = min(mostF, max(-mostF, h * force * slipLong));
      const pushS = min(mostS, max(-mostS, h * force * slipSide));
      const lift = h * load;
      shove(a, j.at, j.n[0] * lift + j.f[0] * pushF + j.s[0] * pushS, j.n[1] * lift + j.f[1] * pushF + j.s[1] * pushS, j.n[2] * lift + j.f[2] * pushF + j.s[2] * pushS, 1);
      spin -= (pushF * pin.radius) / inertia;
      mem[17] = load;
      mem[18] = slip;
    }
    // Brakes hold the wheel still; they never spin it backwards.
    spin = abs(spin) <= brake ? 0 : spin - (spin > 0 ? brake : -brake);
    spin *= 1 - h * 0.02;
    mem[12] = spin;
    mem[19] += h * spin;
  }

  // --- questions a game can ask -----------------------------------------------------------------

  /** First thing a ray meets. Uses the parts as placed at the start of the last tick. */
  function cast(from, dir, most, skip = -1) {
    let distance = most;
    let body = -1;
    let normal = [0, 1, 0];
    for (const part of parts) {
      if (part.body === skip || !present[part.body]) continue;
      const b = part.box;
      if (b[0] !== -Infinity) {
        const mx = (b[0] + b[3]) / 2 - from[0];
        const my = (b[1] + b[4]) / 2 - from[1];
        const mz = (b[2] + b[5]) / 2 - from[2];
        const r = sqrt(sq(b[3] - b[0]) + sq(b[4] - b[1]) + sq(b[5] - b[2])) / 2;
        const t = mx * dir[0] + my * dir[1] + mz * dir[2];
        if (t < -r || t - r > distance || mx * mx + my * my + mz * mz - t * t > r * r) continue;
      }
      if (ghosts[part.body]) continue;
      const t = rayPart(part, from, dir, distance);
      if (t < distance) {
        distance = t;
        body = part.body;
        normal = [struck[0], struck[1], struck[2]];
      }
    }
    return { distance, body, normal };
  }
  const ghosts = new Uint8Array(N);

  /** Puts every part where its body is now, so that rays see the present. */
  function sync(list) {
    if (fragile.length && list.length === N) muster(list);
    for (let i = 0; i < N; i++) {
      const b = list[i];
      present[i] = b.$active ? 1 : 0;
      if (!present[i] && idle[i]) continue;
      ghosts[i] = b.$ghost ? 1 : 0;
      const was = placed[i];
      if (was && was[0] === b.$position && was[1] === b.$facing) continue;
      px.set(b.$position, i * 3);
      matrix(...b.$facing, rm, i * 9);
      place(i);
      placed[i] = [b.$position, b.$facing];
    }
  }

  return {
    bodies,
    size: N,
    links,
    /** Where a joint is held, in the space of its first body. */
    anchor: (n) => pins[n].la,
    start,
    copy,
    /**
     * Moves everything on by one tick. `breaker` is told about hits on things that can break
     * before they land. When it says that something broke, the tick begins again with the pieces.
     */
    step(state, list, env, dt, breaker = null) {
      for (let pass = 0; pass < 4; pass++) {
        sync(list);
        if (!step(state, list, env, dt, pass < 3 ? breaker : null)) return;
      }
    },
    what,
    /** Forgets what bodies touched, and wakes everything that rested on them. */
    disturb(state, list) {
      const changed = new Set(list);
      const woken = new Set();
      state.memory = new Map([...state.memory].filter(([, m]) => {
        const hit = changed.has(m.a) || changed.has(m.b);
        if (hit) for (const i of [m.a, m.b]) if (state.group[i] >= 0) woken.add(state.group[i]);
        return !hit;
      }));
      for (const i of list) {
        if (state.group[i] >= 0) woken.add(state.group[i]);
        state.still[i] = 0;
      }
      for (let i = 0; i < N; i++) if (woken.has(state.group[i])) [state.group[i], state.still[i]] = [-1, 0];
    },
    /** Every pair of bodies within `gap` metres of each other that `ask` is interested in. */
    neighbours(list, ask, gap) {
      sync(list);
      const near = new Map();
      const some = parts.filter((p) => present[p.body]);
      const rank = (p) => (p.type === ROUND ? 0 : p.type === HULL ? 1 : 2);
      for (let i = 0; i < some.length; i++) {
        for (let j = i + 1; j < some.length; j++) {
          let [A, B] = [some[i], some[j]];
          if (A.body === B.body || !ask(A.body, B.body)) continue;
          const [p, q] = [A.box, B.box];
          if (p[0] > q[3] + gap || q[0] > p[3] + gap || p[1] > q[4] + gap || q[1] > p[4] + gap || p[2] > q[5] + gap || q[2] > p[5] + gap) continue;
          if (rank(A) > rank(B)) [A, B] = [B, A];
          let hit = false;
          const out = () => {
            hit = true;
          };
          if (B.type === ROUND) roundRound(A, B, gap, out);
          else if (B.type === HULL) (A.type === ROUND ? roundHull : hullHull)(A, B, gap, out);
          else if (A.type === ROUND || A.type === HULL) anyLand(A, B, gap, out);
          if (hit) near.set(min(A.body, B.body) * N + max(A.body, B.body), [min(A.body, B.body), max(A.body, B.body)]);
        }
      }
      return [...near.entries()].sort((a, b) => a[0] - b[0]).map((e) => e[1]);
    },
    ray(list, from, dir, most, skip) {
      sync(list);
      const size = sqrt(sq(dir[0]) + sq(dir[1]) + sq(dir[2]));
      if (size === 0) return { distance: most, body: -1, normal: [0, 1, 0] };
      return cast(from, dir.map((v) => v / size), most, skip);
    },
    touching: (state, a, b) => state.touches.has(min(a, b) * N + max(a, b)),
    /** How hard two bodies pressed on each other in the last tick, N*s. */
    pressing: (state, a, b) => state.touches.get(min(a, b) * N + max(a, b)) ?? 0,
    /** Is something under this body holding it up? */
    grounded: (state, i) => state.down[i] === 1,
    /** Turns an impulse at a point into a change of speed and spin. */
    kick(body, i, push, at) {
      const { mass, invI } = what(body, i);
      if (mass === Infinity || body.$fixed) return;
      body.$velocity = body.$velocity.map((v, k) => v + push[k] / mass);
      if (!at || body.$upright) return;
      const r = at.map((v, k) => v - body.$position[k]);
      const t = [r[1] * push[2] - r[2] * push[1], r[2] * push[0] - r[0] * push[2], r[0] * push[1] - r[1] * push[0]];
      const q = body.$facing;
      const l = rotate([-q[0], -q[1], -q[2], q[3]], t);
      const w = rotate(q, [0, 3, 6].map((k) => invI[k] * l[0] + invI[k + 1] * l[1] + invI[k + 2] * l[2]));
      body.$spin = body.$spin.map((v, k) => v + w[k]);
    },
    /** Sets one of a joint's controls (see SLOTS) and wakes what it moves. */
    control(state, n, slot, value) {
      const at = n * SLOT + slot;
      if (state.joints[at] === value) return;
      state.joints[at] = value;
      for (const i of [links[n].a, links[n].b]) {
        if (i < 0) continue;
        state.still[i] = 0;
        const g = state.group[i];
        if (g >= 0) for (let k = 0; k < N; k++) if (state.group[k] === g) [state.group[k], state.still[k]] = [-1, 0];
      }
    },
    joint: (state, n, slot) => state.joints[n * SLOT + slot],
  };
}

/** The surroundings for one tick, worked out from what the game's world block says. */
export function surroundings({ gravity = 9.81, air = 1.2, wind = [0, 0, 0], water = null, waves = 0, rain = 0, snow = 0 } = {}, time = 0) {
  const g = Array.isArray(gravity) ? gravity : [0, -gravity, 0];
  return { gravity: g, air, wind, water, waveHeight: waves, waves: water === null ? [] : wavesFor(waves, -g[1]), time, rain: min(1, max(0, rain)), snow: min(1, max(0, snow)) };
}
const known = new Map();
function wavesFor(height, g) {
  const key = `${height},${g}`;
  if (!known.has(key)) {
    if (known.size > 200) known.clear();
    known.set(key, makeWaves(height, g));
  }
  return known.get(key);
}
