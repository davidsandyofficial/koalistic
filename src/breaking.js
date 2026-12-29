// Decides when things break, which pieces come loose, and what then falls.
//
// Pieces are held together by links. A link gives way when a hit has put enough energy into it:
// the toughness of the material times the area of the crack. A hit cracks the nearest links
// first and spends its energy as it goes, and what isn't enough to crack a link is remembered.
// Pieces that still hold together move as one body. Fixed things stand on other fixed things,
// so whatever loses its last hold on them falls, whole or in pieces.

import { add, inverse, rotate, sub } from './maths.js';
import { cut } from './shatter.js';
import { isLand, shapeKey } from './shapes.js';

const { min, max, sqrt } = Math;
const USED = 0.1; // share of a hit's energy that ends up in cracks; most becomes heat and noise
const FIBRES = 8; // how much harder wood is to break across the grain than along it
const TOUCH = 0.02; // m, fixed things this close hold each other
const MOST = 200; // pieces in one thing
const cube = (x) => {
  let y = x > 1 ? x / 2 : 1;
  for (let i = 0; i < 40; i++) y = (2 * y + x / (y * y)) / 3;
  return y;
};

/** Works out every piece that could come loose. Gives null when nothing in the game can break. */
export function planBreaks(bodies, find, models) {
  const groups = [];
  const pieces = [];
  const known = new Map();
  bodies.forEach((o, b) => {
    const material = find(o.$material);
    if (!(o.$pieces >= 2) || isLand(o.$shape) || !(material.tough < 1e6)) return;
    const count = min(MOST, Math.round(o.$pieces));
    // Things of the same kind share a few ways of breaking, so a hundred crates cost little.
    const seed = 1 + (b % 3);
    const key = `${shapeKey(o.$shape)}|${count}|${material.name}|${seed}`;
    if (!known.has(key)) known.set(key, cut(o.$shape, count, material, seed, models));
    const { pieces: made, links, middle, style } = known.get(key);
    if (made.length < 2) return;
    const total = made.reduce((s, p) => s + p.volume, 0);
    const grain = style === 'wood' ? longWay(made) : -1;
    const g = { b, n: groups.length, first: bodies.length + pieces.length, count: made.length, links, middle, grain, total, volumes: made.map((p) => p.volume), centres: made.map((p) => p.centre), size: cube(total / made.length), linksOf: made.map(() => []), fixed: o.$fixed };
    links.forEach((l, i) => {
      g.linksOf[l.a].push(i);
      g.linksOf[l.b].push(i);
    });
    g.cost = links.map((l) => {
      if (grain < 0) return material.tough * l.area;
      const way = sub(made[l.b].centre, made[l.a].centre);
      const along = (way[grain] * way[grain]) / (way[0] * way[0] + way[1] * way[1] + way[2] * way[2]);
      return material.tough * l.area * (1 + (FIBRES - 1) * along);
    });
    g.usual = (2 * g.cost.reduce((a, c) => a + c, 0)) / made.length; // what it takes to free one piece
    Object.assign(o, { '$ broken': 0, '$ split': false, '$ cracks': null });
    groups.push(g);
    made.forEach((p, k) => {
      pieces.push({ g, k, shape: p.shape, material, centre: p.centre, mass: o.$mass === null ? material.density * p.volume : (max(1e-6, o.$mass) * p.volume) / total });
    });
  });
  if (!groups.length) return null;
  const of = new Int32Array(bodies.length + pieces.length).fill(-1);
  groups.forEach((g, n) => {
    of[g.b] = n;
    of.fill(n, g.first, g.first + g.count);
  });
  return { groups, pieces, of, base: bodies.length, cross: [], roots: [], props: [] };
}

const longWay = (made) => {
  const low = [Infinity, Infinity, Infinity];
  const high = [-Infinity, -Infinity, -Infinity];
  for (const { shape } of made) for (const p of shape.points) for (let k = 0; k < 3; k++) [low[k], high[k]] = [min(low[k], p[k]), max(high[k], p[k])];
  const size = sub(high, low);
  return size[0] >= size[1] && size[0] >= size[2] ? 0 : size[1] >= size[2] ? 1 : 2;
};

/** The pieces as bodies that are waiting, switched off. */
export function waitingPieces(breaks, bodies) {
  return breaks.pieces.map((p, i) => {
    const o = Object.create(null);
    const parent = bodies[p.g.b];
    return Object.assign(o, {
      i: parent.i, b: breaks.base + i, group: parent.group, $shape: p.shape, $material: parent.$material, $mass: p.mass, $color: parent.$color, $position: parent.$position, $velocity: [0, 0, 0], $facing: [0, 0, 0, 1], $spin: [0, 0, 0],
      $active: false, $fixed: false, $upright: false, $ghost: false, $visible: true, $held: null,
    });
  });
}

/** Finds out, before the game starts, which fixed things hold each other up. */
export function findHolds(breaks, physics, list) {
  const { groups, of, base } = breaks;
  const standing = groups.filter((g) => g.fixed && list[g.b].$active);
  if (!standing.length) return;
  for (const g of standing) for (let k = 0; k < g.count; k++) pose(breaks, physics, list[g.b], g.middle, list[g.first + k], [k], g, true);
  const owner = (i) => (i < base ? -1 : of[i]);
  const usable = (i) => i >= base || (list[i].$fixed && !list[i].$ghost && of[i] < 0);
  for (const [a, b] of physics.neighbours(list, (a, b) => usable(a) && usable(b) && owner(a) !== owner(b), TOUCH)) {
    if (a >= base && b >= base) breaks.cross.push([a, b]);
    else breaks.roots.push([max(a, b), min(a, b)]);
  }
  // A thing in mid-air has to hang on something, so it holds on by its lowest pieces.
  const reached = flood(breaks, list, () => true, (g) => g.cost);
  const lost = new Set();
  const start = breaks.pieces.map((p, i) => (p.g.fixed && !reached[i] ? i : -1)).filter((i) => i >= 0);
  const near = neighboursOf(breaks);
  for (const i of start) {
    if (lost.has(i)) continue;
    const together = [i];
    lost.add(i);
    for (let k = 0; k < together.length; k++) for (const j of near(together[k])) if (!lost.has(j)) together.push(j) && lost.add(j);
    const heights = together.map((j) => {
      const o = list[breaks.groups[of[base + j]].b];
      const ys = breaks.pieces[j].shape.points.map((p) => rotate(o.$facing, sub(p, breaks.pieces[j].g.middle))[1] + o.$position[1]);
      return [ys.reduce((a, y) => min(a, y), Infinity), ys.reduce((a, y) => max(a, y), -Infinity)];
    });
    const [low, high] = [heights.reduce((a, h) => min(a, h[0]), Infinity), heights.reduce((a, h) => max(a, h[1]), -Infinity)];
    together.forEach((j, k) => {
      if (heights[k][0] <= low + 0.02 * (high - low)) breaks.roots.push([base + j, -1]);
    });
  }
  for (const g of standing) for (let k = 0; k < g.count; k++) list[g.first + k].$active = false;
  breaks.roots.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  breaks.props = [...new Set([...breaks.roots.map((r) => r[1]).filter((i) => i >= 0), ...standing.map((g) => g.b)])].sort((a, b) => a - b);
}

function neighboursOf({ groups, pieces, cross, base }) {
  const over = new Map();
  for (const [a, b] of cross) {
    for (const [x, y] of [[a, b], [b, a]]) (over.get(x - base) ?? over.set(x - base, []).get(x - base)).push(y - base);
  }
  void groups;
  return (i) => {
    const { g, k } = pieces[i];
    const from = g.first - base;
    return [...g.linksOf[k].map((l) => from + (g.links[l].a === k ? g.links[l].b : g.links[l].a)), ...(over.get(i) ?? [])];
  };
}

/** Which pieces can still reach the ground through whole links and other standing pieces. */
function flood(breaks, list, stands, cracksOf) {
  const { pieces, roots, base } = breaks;
  const over = (breaks.over ??= overlaps(breaks));
  const reached = new Uint8Array(pieces.length);
  const todo = [];
  const go = (i) => {
    if (reached[i] || !stands(i)) return;
    reached[i] = 1;
    todo.push(i);
  };
  for (const [r, on] of roots) if (on < 0 || holdsUp(list[on])) go(r - base);
  while (todo.length) {
    const i = todo.pop();
    const { g, k } = pieces[i];
    const cracks = cracksOf(g);
    const from = g.first - base;
    for (const l of g.linksOf[k]) if (cracks[l] > 0) go(from + (g.links[l].a === k ? g.links[l].b : g.links[l].a));
    for (const j of over[i] ?? []) go(j);
  }
  if (!breaks.ready) breaks.over = null; // the holds aren't all known yet
  return reached;
}
const holdsUp = (o) => o.$active && o.$fixed;
const overlaps = ({ cross, base }) => {
  const over = {};
  for (const [a, b] of cross) {
    (over[a - base] ??= []).push(b - base);
    (over[b - base] ??= []).push(a - base);
  }
  return over;
};

/** Puts the pieces k of a group into the world as one body, where the thing they come from is. */
function pose(breaks, physics, from, middle, o, held, g, fixed) {
  o.$held = held.length > 1 ? held.map((k) => g.first + k) : null;
  const { centre } = physics.what(o, o.b).solid;
  const away = rotate(from.$facing, sub(centre, middle));
  o.$position = add(from.$position, away);
  o.$facing = from.$facing;
  o.$spin = from.$spin;
  const w = from.$spin;
  o.$velocity = [from.$velocity[0] + w[1] * away[2] - w[2] * away[1], from.$velocity[1] + w[2] * away[0] - w[0] * away[2], from.$velocity[2] + w[0] * away[1] - w[1] * away[0]];
  o.$fixed = fixed;
  o.$ghost = from.$ghost;
  o.$visible = from.$visible;
  o.$color = from.$color;
  o.$active = true;
}

const groupAt = (world, i) => (world.breaks && world.breaks.of[i] >= 0 ? world.breaks.groups[world.breaks.of[i]] : null);
const cracksOf = (world) => (g) => world.bodies[g.b]['$ cracks'] ?? g.cost;

/** The pieces a body is made of right now. */
const membersOf = (world, i, g) => (i === g.b ? g.centres.map((_, k) => k) : (world.bodies[i].$held ?? [i]).map((b) => b - g.first));

/** Splits a list of pieces into the lots that still hold together. */
function lots(g, members, cracks) {
  const left = new Set(members);
  const out = [];
  for (const m of members) {
    if (!left.delete(m)) continue;
    const lot = [m];
    for (let i = 0; i < lot.length; i++) {
      for (const l of g.linksOf[lot[i]]) {
        const j = g.links[l].a === lot[i] ? g.links[l].b : g.links[l].a;
        if (cracks[l] > 0 && left.delete(j)) lot.push(j);
      }
    }
    out.push(lot.sort((a, b) => a - b));
  }
  return out;
}

/**
 * One hit on one body. `energy` is in joules, `size` how big the thing that hits is.
 * Gives the joules it took to break something loose, or 0 when nothing came loose.
 */
export function strike(S, i, { at, energy, size = 0.05 }, before) {
  const { world } = S;
  const g = groupAt(world, i);
  const o = world.bodies[i];
  if (!g || !o.$active || !(energy > 0)) return 0;
  const members = membersOf(world, i, g);
  if (members.length < 2) return 0;
  const middle = i === g.b ? g.middle : world.physics.what(o, i).solid.centre;
  const spot = add(rotate(inverse(o.$facing), sub(at, o.$position)), middle);
  const parent = world.bodies[g.b];
  const cracks = (parent['$ cracks'] ?? g.cost).slice();
  const inside = new Uint8Array(g.count);
  for (const k of members) inside[k] = 1;
  let budget = energy * USED;
  const reach = size + g.size * (0.8 + 0.7 * cube(1 + budget / g.usual)); // fast hits punch holes
  // Whatever is hit feels it, however big its pieces are.
  let first = members[0];
  const gap = (k) => {
    const d = sub(g.centres[k], spot);
    return d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
  };
  for (const k of members) if (gap(k) < gap(first)) first = k;
  const near = [];
  g.links.forEach((l, n) => {
    if (cracks[n] <= 0 || !inside[l.a] || !inside[l.b]) return;
    const d = sub(l.at, spot);
    if (g.grain >= 0) d[g.grain] *= 0.35; // wood splits a long way along its grain
    const far = sqrt(d[0] * d[0] + d[1] * d[1] + d[2] * d[2]);
    if (far <= reach || l.a === first || l.b === first) near.push([far * (0.85 + 0.3 * ((n * 0.6180339887) % 1)), n]);
  });
  near.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let spent = 0;
  let area = 0;
  for (const [, n] of near) {
    const cost = cracks[n];
    if (cost > budget) {
      cracks[n] = cost - budget;
      break;
    }
    budget -= cost;
    spent += cost;
    area += g.links[n].area;
    cracks[n] = 0;
  }
  parent['$ cracks'] = cracks;
  const parts = lots(g, members, cracks);
  const joules = spent / USED;
  if (o.$fixed) {
    const fallen = settleHolds(S, joules, before, i);
    if (fallen) tell(S, g, at, energy, area, parts.length);
    return fallen ? joules : 0;
  }
  if (parts.length < 2) return 0;
  before?.(joules);
  split(S, i, g, parts.map((held) => ({ held, fixed: false })));
  tell(S, g, at, energy, area, parts.length);
  return joules;
}

const tell = (S, g, at, energy, area, count) => S.events.push({ do: 'break', at, material: S.world.bodies[g.b].$material, color: S.world.bodies[g.b].$color, energy, area, count, size: g.size });

/** Lets go of everything fixed that no longer stands on anything. */
function settleHolds(S, joules, before) {
  const { world } = S;
  const { breaks } = world;
  const where = new Int32Array(breaks.pieces.length).fill(-1); // the fixed body each piece is in
  const bodies = [];
  for (const g of breaks.groups) {
    const parent = world.bodies[g.b];
    if (parent.$active) {
      if (parent.$fixed && g.fixed) bodies.push([g.b, g]);
    } else if (parent['$ split']) for (let k = 0; k < g.count; k++) if (world.bodies[g.first + k].$active && world.bodies[g.first + k].$fixed) bodies.push([g.first + k, g]);
  }
  for (const [b, g] of bodies) {
    const cracks = cracksOf(world)(g);
    // A piece with nothing left to hold on to is rubble, even where it stands on the ground.
    for (const k of membersOf(world, b, g)) if (g.linksOf[k].some((l) => cracks[l] > 0)) where[g.first + k - breaks.base] = b;
  }
  const reached = flood(breaks, world.bodies, (i) => where[i] >= 0, cracksOf(world));
  let any = false;
  for (const [b, g] of bodies) {
    const members = membersOf(world, b, g);
    const hold = members.filter((k) => reached[g.first + k - breaks.base]);
    if (hold.length === members.length) continue;
    if (!any) before?.(joules);
    any = true;
    const loose = lots(g, members.filter((k) => !reached[g.first + k - breaks.base]), cracksOf(world)(g));
    if (!hold.length && loose.length === 1) {
      world.bodies[b].$fixed = false; // it falls in one piece
      world.physics.disturb(world.memory, [b]);
      if (b !== g.b) measure(world, g);
      continue;
    }
    split(S, b, g, [...(hold.length ? [{ held: hold, fixed: true }] : []), ...loose.map((held) => ({ held, fixed: false }))]);
  }
  return any;
}

/** Swaps a body for the lots of pieces it has come apart into. */
function split(S, i, g, parts) {
  const { world } = S;
  const o = world.bodies[i];
  const middle = i === g.b ? g.middle : world.physics.what(o, i).solid.centre;
  const from = { ...o };
  o.$active = false;
  o.$held = null;
  const changed = [i];
  for (const { held, fixed } of parts) {
    const piece = world.bodies[g.first + held[0]];
    pose(world.breaks, world.physics, from, middle, piece, held, g, fixed);
    changed.push(piece.b);
  }
  world.bodies[g.b]['$ split'] = true;
  world.physics.disturb(world.memory, changed);
  measure(world, g);
}

/** Notes how much of a thing has come away, from 0 to 1. */
function measure(world, g) {
  const parent = world.bodies[g.b];
  let still = 0;
  let most = 0;
  for (let k = 0; k < g.count; k++) {
    const o = world.bodies[g.first + k];
    if (!o.$active) continue;
    const volume = membersOf(world, o.b, g).reduce((s, m) => s + g.volumes[m], 0);
    if (o.$fixed) still += volume;
    most = max(most, volume);
  }
  parent['$ broken'] = min(1, max(0, 1 - (parent.$fixed ? still : most) / g.total));
}

/**
 * Looks after things before a tick: what was switched on again is whole again, and what a
 * fixed thing stood on may have been taken away by the game.
 */
export function tend(S) {
  const { world } = S;
  mend(world);
  if (!world.breaks.props.length) return;
  const now = world.breaks.props.map((i) => (holdsUp(world.bodies[i]) ? 1 : 0)).join('');
  if (S['$ props'] !== now && S['$ props'] !== undefined) settleHolds(S, 0);
  S['$ props'] = now;
}

function mend(world) {
  for (const g of world.breaks.groups) {
    const parent = world.bodies[g.b];
    if (!parent.$active || !parent['$ split']) continue;
    clearPieces(world, g);
    parent['$ split'] = false;
    parent['$ cracks'] = null;
    parent['$ broken'] = 0;
    world.physics.disturb(world.memory, [g.b]);
  }
}

function clearPieces(world, g) {
  const gone = [];
  for (let k = 0; k < g.count; k++) {
    const o = world.bodies[g.first + k];
    if (o.$active) gone.push(o.b);
    o.$active = false;
    o.$held = null;
  }
  world.physics.disturb(world.memory, gone);
}

/** The bodies that stand for an entity: itself, or its pieces once it is broken. */
export function bodiesOf(world, o) {
  const g = groupAt(world, o.b);
  if (!g || o.$active || !o['$ split']) return [o];
  return world.bodies.slice(g.first, g.first + g.count).filter((p) => p.$active);
}

/** The body whose piece lies nearest to a point. */
function nearest(world, o, at) {
  let best = null;
  let far = Infinity;
  for (const p of bodiesOf(world, o)) {
    if (p === o) return o;
    const { centre } = world.physics.what(p, p.b).solid;
    const g = groupAt(world, p.b);
    for (const k of membersOf(world, p.b, g)) {
      const d = sub(add(p.$position, rotate(p.$facing, sub(g.centres[k], centre))), at);
      const s = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
      if (s < far) [far, best] = [s, p];
    }
  }
  return best;
}

export const breakActions = {
  broken: (S, o) => o['$ broken'] ?? 0,
  smash(S, o, at, energy) {
    if (!S.world?.breaks) return;
    const hit = nearest(S.world, o, at);
    if (hit) strike(S, hit.b, { at, energy });
  },
  clear(S, o) {
    const g = S.world && groupAt(S.world, o.b);
    if (!g || !o['$ split']) return;
    clearPieces(S.world, g);
    if (g.fixed) settleHolds(S, 0);
  },
  blast(S, at, energy) {
    const { world } = S;
    S.events.push({ do: 'blast', at, energy });
    if (!world) return;
    /** The share of the energy that a body stops, from how much of the sky it takes up from there. */
    const share = (o) => {
      const { solid } = world.physics.what(o, o.b);
      const d = sub(o.$position, at);
      const far = max(sqrt(d[0] * d[0] + d[1] * d[1] + d[2] * d[2]) - solid.radius * 0.5, 0.15);
      return min(0.4, solid.face / (4 * Math.PI * far * far)) * energy;
    };
    const there = (o) => o.$active && !o.$ghost && !isLand(o.$shape);
    if (world.breaks) {
      for (const o of world.bodies.slice()) {
        if (!there(o) || world.breaks.of[o.b] < 0) continue;
        const { solid } = world.physics.what(o, o.b);
        const d = sub(at, o.$position);
        const l = sqrt(d[0] * d[0] + d[1] * d[1] + d[2] * d[2]);
        const k = l > solid.radius * 0.6 ? (solid.radius * 0.6) / l : 1;
        strike(S, o.b, { at: [o.$position[0] + d[0] * k, o.$position[1] + d[1] * k, o.$position[2] + d[2] * k], energy: share(o), size: solid.radius });
      }
    }
    for (const o of world.bodies) {
      if (!there(o) || o.$fixed) continue;
      const { mass, solid } = world.physics.what(o, o.b);
      const d = sub(o.$position, at);
      const l = sqrt(d[0] * d[0] + d[1] * d[1] + d[2] * d[2]) || 1;
      // The blast does work on the body: it leaves at the speed that takes, up to a limit.
      const speed = min(60, sqrt((2 * share(o) * 0.1) / mass));
      if (speed < 0.01) continue;
      const push = [(d[0] / l) * speed * mass, (d[1] / l) * speed * mass, (d[2] / l) * speed * mass];
      // Off-centre, as real blasts are, so that things tumble.
      const off = solid.radius * 0.15;
      const side = o.b % 2 ? off : -off;
      world.physics.kick(o, o.b, push, [o.$position[0] + side, o.$position[1] + off, o.$position[2] - side]);
    }
  },
};

/** Handles the hits the physics is about to have. Says whether anything broke. */
export function takeBlows(S, blows) {
  const { world } = S;
  let any = false;
  for (const { a, b, at, n, speed, energy, mass } of blows) {
    const [A, B] = [world.bodies[a], world.bodies[b]];
    if (!A.$active || !B.$active) continue; // it broke a moment ago
    const [ka, kb] = [world.physics.what(A, a), world.physics.what(B, b)];
    // The softer of the two takes most of the hit, but never quite all of it.
    const intoA = min(0.85, max(0.25, kb.material.stiff / (ka.material.stiff + kb.material.stiff)));
    for (const [i, part, other] of [[a, energy * intoA, kb], [b, energy * (1 - intoA), ka]]) {
      if (world.breaks.of[i] < 0 || !world.bodies[i].$active) continue;
      const size = min(1, other.solid.endless ? 0.05 : other.solid.radius);
      const took = strike(S, i, { at, energy: max(part, energy * 0.25), size }, (joules) => {
        // Cracks use up speed: slow the two down by what they cost.
        const left = speed * speed - (2 * joules) / mass;
        const push = mass * (speed - (left > 0 ? sqrt(left) : 0));
        world.physics.kick(A, a, [-n[0] * push, -n[1] * push, -n[2] * push], at);
        world.physics.kick(B, b, [n[0] * push, n[1] * push, n[2] * push], at);
      });
      if (took > 0) any = true;
    }
  }
  return any;
}
