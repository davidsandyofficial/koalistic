// The 3D world a game plays in: ties its entities to the physics, and answers its questions.

import { bodiesOf, breakActions, findHolds, planBreaks, takeBlows, tend, waitingPieces } from './breaking.js';
import { landAt } from './collide.js';
import { waveAt } from './water.js';
import { MATERIALS, makeMaterial } from './materials.js';
import { createCloths } from './cloth.js';
import { createPaths } from './paths.js';
import { add, join, pitch, rotate, yaw } from './maths.js';
import { SLOTS, createPhysics, surroundings } from './physics.js';
import * as solids from './shapes.js';

/** Something the running game did that can't work, such as Crate[12] when there are only ten. */
export class Trouble extends Error {
  constructor(label) {
    super(label);
    this.label = label;
  }
}

const id = (o) => (o ? o.b : -1);
const own = (a, b) => ({ a: id(a), b: id(b) });

/** What the language's shape and joint functions build. */
export const makers = {
  ...solids,
  joints: {
    ball: (a, b, at) => ({ kind: 'ball', ...own(a, b), at }),
    hinge: (a, b, at, axis, from, to) => ({ kind: 'hinge', ...own(a, b), at, axis, ...(from === undefined ? {} : { low: Math.min(from, to ?? Math.PI), high: Math.max(from, to ?? Math.PI) }) }),
    weld: (a, b, at) => ({ kind: 'weld', ...own(a, b), at }),
    slider: (a, b, axis) => ({ kind: 'slider', ...own(a, b), axis }),
    rope: (a, b, length) => ({ kind: 'rope', ...line(a, b), length }),
    spring: (a, b, length, stiffness, damping) => ({ kind: 'spring', ...line(a, b), length, stiffness, damping }),
    wheel: (a, at, radius, travel, stiffness, damping) => ({ kind: 'wheel', a: id(a), b: -1, at, radius, travel, stiffness, damping, weight: 20, share: 4 }),
  },
};
const line = (a, b) => (Array.isArray(b) ? { a: id(a), b: -1, point: b } : own(a, b));

/** Bodies made of land. While a game is being set up, only the ones declared so far. */
const landsIn = (S) => Object.keys(S).flatMap((k) => (k[0] === '$' && Array.isArray(S[k]) ? S[k].filter((o) => o?.$shape && solids.isLand(o.$shape)) : []));

/** Finds a material by name, the game's own ones first. */
export function materialFinder(program) {
  const made = new Map();
  const find = (name) => {
    if (made.has(name)) return made.get(name);
    if (!Object.hasOwn(program.materials, name)) return MATERIALS.get(name) ?? MATERIALS.get('plastic');
    made.set(name, MATERIALS.get('plastic')); // in case two materials are like each other
    const m = makeMaterial(name, program.materials[name], find);
    made.set(name, m);
    return m;
  };
  return find;
}

/** Gives a new game its bodies. Games without any get nothing, and stay as light as before. */
export function setUp(state, program, models) {
  if (!program.bodyGroups.length && !program.cloths(state).length) return;
  const bodies = program.bodyGroups.flatMap((g) => state[`$${g}`]);
  const find = materialFinder(program);
  bodies.forEach((o, i) => {
    o.b = i;
  });
  const lists = program.joints(state);
  let n = 0;
  const links = [];
  program.jointGroups.forEach((g, k) => {
    state[`$${g.name}`] = lists[k].map((link, i) => {
      links.push(link);
      return Object.assign(Object.create(null), { i, j: n++, group: g.name });
    });
  });
  const wheels = new Map();
  for (const l of links) if (l.kind === 'wheel') wheels.set(l.a, (wheels.get(l.a) ?? 0) + 1);
  for (const l of links) if (l.kind === 'wheel') l.share = wheels.get(l.a);
  const defs = bodies.map((o) => ({ shape: o.$shape, material: find(o.$material), ...(o.$mass === null ? {} : { mass: Math.max(1e-6, o.$mass) }) }));
  const breaks = planBreaks(bodies, find, models);
  if (breaks) {
    for (const g of breaks.groups) defs[g.b].breaks = true;
    for (const p of breaks.pieces) defs.push({ shape: p.shape, material: p.material, mass: p.mass, breaks: true });
    bodies.push(...(state['$ pieces'] = waitingPieces(breaks, bodies)));
  }
  const physics = createPhysics(defs, links, models);
  if (breaks) {
    findHolds(breaks, physics, bodies);
    breaks.ready = true;
  }
  const cloth = createCloths(program.cloths(state), find);
  const lands = bodies.flatMap((o, i) => (solids.isLand(o.$shape) ? [i] : []));
  state.world = { physics, bodies, breaks, lands, memory: physics.start(bodies), cloth, threads: cloth.start(), paths: createPaths(), env: surroundings(program.world(state), 0) };
}

/** Moves the world on by one tick. */
export function moveWorld(state, program) {
  const { world } = state;
  const dt = 1 / program.rate;
  world.env = surroundings(program.world(state), state.t * dt);
  if (world.breaks) tend(state);
  world.physics.step(world.memory, world.bodies, world.env, dt, world.breaks && ((blows) => takeBlows(state, blows)));
  world.cloth.step(world.threads, world, dt);
}

/** Copies the world for a fork of the game, whose entities have already been copied. */
export function copyWorld(world, state, program) {
  return { ...world, bodies: [...program.bodyGroups.flatMap((g) => state[`$${g}`]), ...(state['$ pieces'] ?? [])], memory: world.physics.copy(world.memory), threads: world.cloth.copy(world.threads) };
}

const plus = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const size = (v) => Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);

/** Where a joint is and how it is turned. A wheel's axle points to the side, and it rolls towards -z. */
export function jointPose({ physics, memory, bodies }, n) {
  const link = physics.links[n];
  const a = bodies[link.a];
  if (link.kind !== 'wheel') return { at: add(a.$position, rotate(a.$facing, physics.anchor(n))), facing: a.$facing };
  const down = Math.max(0, link.travel - physics.joint(memory, n, SLOTS.squash));
  return {
    at: add(a.$position, rotate(a.$facing, [link.at[0], link.at[1] - down, link.at[2]])),
    facing: join(join(a.$facing, yaw(-physics.joint(memory, n, SLOTS.steer))), pitch(-physics.joint(memory, n, SLOTS.turned))),
  };
}

/** The functions games call. S is always the state of the game that is running. */
export const actions = {
  at(list, i, name) {
    const found = Number.isInteger(i) ? list[i] : undefined;
    if (!found) throw new Trouble(`${name}[${Number.isFinite(i) ? Number(i.toFixed(3)) : i}] was used, but there are only ${list.length}, counted from 0`);
    return found;
  },
  mass: (S, o) => S.world.physics.bodies[o.b].mass,
  jointValue(S, o, field) {
    const { physics, memory } = S.world;
    const get = (slot) => physics.joint(memory, o.j, slot);
    const wheel = physics.links[o.j].kind === 'wheel';
    if (field === 'angle') return get(wheel ? SLOTS.turned : SLOTS.angle);
    if (field === 'spin') return get(SLOTS.wheelSpin);
    if (field === 'position') return jointPose(S.world, o.j).at;
    if (field === 'facing') return jointPose(S.world, o.j).facing;
    if (field === 'broken') return get(SLOTS.cut) !== 0;
    return get(SLOTS[field]);
  },

  // --- asking
  touching(S, a, b) {
    const { physics, memory } = S.world;
    // A broken thing touches with any of its pieces.
    const from = bodiesOf(S.world, a);
    const meets = (o) => o !== a && bodiesOf(S.world, o).some((q) => from.some((p) => physics.touching(memory, p.b, q.b)));
    return Array.isArray(b) ? b.some(meets) : meets(b);
  },
  grounded: (S, o) => bodiesOf(S.world, o).some((p) => S.world.physics.grounded(S.world.memory, p.b)),
  impact: (S, o) => bodiesOf(S.world, o).reduce((most, p) => Math.max(most, S.world.memory.hit[p.b]), 0),
  speed: (S, o) => size(o.$velocity),
  ray: (S, from, dir, most, skip) => S.world.physics.ray(S.world.bodies, from, dir, most, id(skip)).distance,
  sees(S, from, o, skip) {
    const gap = plus(o.$position, from, -1);
    const far = size(gap);
    if (far < 1e-6) return true;
    const hit = S.world.physics.ray(S.world.bodies, from, gap, far, id(skip));
    return hit.body === -1 || bodiesOf(S.world, o).some((p) => p.b === hit.body);
  },
  land_height(S, x, z) {
    let best = -Infinity;
    for (const o of S.world ? S.world.lands.map((i) => S.world.bodies[i]) : landsIn(S)) {
      const at = o.$shape.kind === 'ground' ? o.$position[1] : landAt(o.$shape, x - o.$position[0], z - o.$position[2])[0] + o.$position[1];
      if (at > best && o.$active) best = at;
    }
    return best === -Infinity ? 0 : best;
  },
  way: (S, from, to, clearance = 0.4) => S.world.paths.way(S.world, from, to, clearance),
  water_height(S, at) {
    const { env } = S.world;
    if (env.water === null) return -1e6;
    return env.water + (env.waves.length ? waveAt(env.waves, at[0], at[2], env.time) : 0);
  },

  // --- acting
  ...breakActions,
  push(S, o, f, at) {
    const { force } = S.world.memory;
    const i = o.b * 6;
    for (let k = 0; k < 3; k++) force[i + k] += f[k];
    if (!at) return;
    const r = plus(at, o.$position, -1);
    force[i + 3] += r[1] * f[2] - r[2] * f[1];
    force[i + 4] += r[2] * f[0] - r[0] * f[2];
    force[i + 5] += r[0] * f[1] - r[1] * f[0];
  },
  kick: (S, o, push, at) => S.world.physics.kick(o, o.b, push, at),
  twist(S, o, t) {
    for (let k = 0; k < 3; k++) S.world.memory.force[o.b * 6 + 3 + k] += t[k];
  },
  walk(S, o, want, grip = 40) {
    const v = o.$velocity;
    const gap = [want[0] - v[0], want[2] - v[2]];
    const far = Math.sqrt(gap[0] * gap[0] + gap[1] * gap[1]);
    const most = grip * S.dt;
    if (far < 1e-9) return;
    const k = far <= most ? 1 : most / far;
    o.$velocity = [v[0] + gap[0] * k, v[1], v[2] + gap[1] * k];
  },
  motor(S, o, speed, torque) {
    const { physics, memory } = S.world;
    physics.control(memory, o.j, SLOTS.speed, speed);
    physics.control(memory, o.j, SLOTS.power, Math.max(0, torque));
  },
  slide: (S, o, speed, force) => actions.motor(S, o, speed, force),
  steer: (S, o, angle) => S.world.physics.control(S.world.memory, o.j, SLOTS.steer, angle),
  drive: (S, o, torque) => S.world.physics.control(S.world.memory, o.j, SLOTS.drive, torque),
  brake: (S, o, torque) => S.world.physics.control(S.world.memory, o.j, SLOTS.brake, Math.max(0, torque)),
  cut: (S, o) => S.world.physics.control(S.world.memory, o.j, SLOTS.cut, 1),
  lightning: (S, at) => S.events.push({ do: 'lightning', at }),
  play: (S, sound, volume = 1, pitch = 1) => S.events.push({ do: 'play', sound, volume, pitch }),
  play_at: (S, sound, at, volume = 1, pitch = 1) => S.events.push({ do: 'play', sound, at, volume, pitch }),
  stop: (S, sound) => S.events.push({ do: 'stop', sound }),
};
