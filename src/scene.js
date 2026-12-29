// Reads a game's picture as plain data. The 3D renderer, the photo mode and AI agents all
// start from the same scene, so what an agent is told is what a player sees.

import { join, rotate } from './maths.js';
import { SLOTS } from './physics.js';
import { cylinder, isLand } from './shapes.js';
import { gather } from './shatter.js';
import { jointPose } from './world.js';

const HUB = 0.62; // share of a wheel that is rim

/** Everything there is to draw, as plain objects in metres. y is up and north is -z. */
export function readScene(program, state, held, before, me = 0) {
  const scene = {
    camera: null, bank: 0, lens: 0.035, tall: null, aperture: 8, focus: null, exposure: 0,
    sun: { height: 0.75, bearing: 2.4 }, haze: 1.5, clouds: 0.25, fog: null,
    lamps: [], pieces: [], poses: [], tags: [], smoke: [], fire: [], sparks: [], spray: [], hear: [], bodies: [], cloths: [], scatter: [], water: null, wind: [0, 0, 0], rain: 0, snow: 0,
    time: state.t / program.rate,
  };
  const { world } = state;
  if (world) {
    for (const o of world.bodies) {
      if (!o.$active || !o.$visible) continue;
      if (o.$shape.kind === 'shard') {
        const { centre } = world.physics.what(o, o.b).solid;
        scene.bodies.push({ id: o.b, from: world.breaks.groups[world.breaks.of[o.b]].b, name: `${o.group}[${o.i}]`, shape: heap(world, o), material: o.$material, color: o.$color, position: o.$position, facing: o.$facing, centre });
        continue;
      }
      scene.bodies.push({ id: o.b, name: `${o.group}[${o.i}]`, shape: o.$shape, material: o.$material, color: o.$color, position: o.$position, facing: o.$facing, centre: world.physics.bodies[o.b].solid.centre, ...(o.$shape.kind === 'landscape' ? { extra: { steep: o.$steep, high: o.$high, snowline: o.$snowline } } : {}) });
    }
    const { env } = world;
    [scene.wind, scene.rain, scene.snow] = [env.wind, env.rain, env.snow];
    if (env.water !== null) scene.water = { level: env.water, waves: env.waves, height: env.waveHeight, time: env.time };
    world.cloth.sheets.forEach((s, i) => scene.cloths.push({ name: s.name, nx: s.nx, ny: s.ny, width: s.width, height: s.height, material: s.material.name, color: s.color, points: world.threads[i].p }));
    drawLinks(world, scene);
  }
  if (program.view) {
    const put = (key) => (...args) => {
      scene[key] = args.length > 1 ? args : args[0];
    };
    const list = (key, make) => (...args) => {
      if (scene[key].length < 4000) scene[key].push(make(...args));
    };
    program.view(state, held, before, {
      camera: (eye, target) => { scene.camera = { kind: 'look', eye, target }; },
      chase: (o, behind, above) => { scene.camera = { kind: 'chase', body: o.b, position: o.$position, facing: o.$facing, velocity: o.$velocity, behind, above }; },
      orbit: (centre, distance) => { scene.camera = { kind: 'orbit', centre, distance }; },
      lens: (wide, tall = null) => Object.assign(scene, { lens: wide, tall }),
      bank: put('bank'), aperture: put('aperture'), focus: put('focus'), exposure: put('exposure'),
      haze: put('haze'), clouds: put('clouds'), fog: put('fog'),
      sun: (height, bearing) => { scene.sun = { height, bearing }; },
      lamp: list('lamps', (at, power, warmth = 2700) => ({ at, power, warmth })),
      spot: list('lamps', (at, direction, spread, power, warmth = 4000) => ({ at, direction, spread, power, warmth })),
      place: list('pieces', (shape, material, at, facing = [0, 0, 0, 1], color = null) => ({ shape, material, position: at, facing, color, centre: middle(shape) })),
      animate: list('poses', (o, clip, at) => ({ body: o.b, clip, at })),
      scatter: list('scatter', (kind, spacing, where = null, color = null) => ({ kind, spacing, where, color })),
      tag: (at, ...words) => { scene.tags.push({ at, text: words.map(show).join(' ') }); },
      smoke: list('smoke', (at, amount) => ({ at, amount })),
      fire: list('fire', (at, size) => ({ at, size })),
      sparks: list('sparks', (at, amount) => ({ at, amount })),
      spray: list('spray', (at, amount) => ({ at, amount })),
      hear: list('hear', (sound, at, pitch = 1, volume = 1) => ({ sound, at, pitch, volume })),
    }, me);
  }
  // Rain and snow need clouds to fall from.
  scene.clouds = Math.max(scene.clouds, Math.min(1, Math.max(scene.rain, scene.snow) * 1.5) * 0.92);
  if (!scene.camera) scene.camera = lookAround(scene);
  return scene;
}

/**
 * Where to draw a thing. Positions are centres of mass, but combined shapes and models are
 * drawn around their own origin.
 */
export function originOf({ shape, centre, position, facing }) {
  if (!centre || (shape.kind !== 'compound' && shape.kind !== 'model' && shape.kind !== 'shard')) return position;
  const away = rotate(facing, centre);
  return position.map((v, i) => v - away[i]);
}

/** What to draw for pieces that move as one. */
const heaps = new WeakMap();
function heap(world, o) {
  if (!o.$held) return o.$shape;
  if (!heaps.has(o.$held)) {
    const { first } = world.breaks.groups[world.breaks.of[o.b]];
    heaps.set(o.$held, gather(o.$held.map((k) => world.bodies[k].$shape), o.$held.map((k) => k - first)));
  }
  return heaps.get(o.$held);
}

/** Movements the game asks for that its models don't have, as sentences that name the ones they do have. */
export function missingMoves(scene, models) {
  const notes = new Set();
  for (const p of scene.poses) {
    const { file } = scene.bodies.find((b) => b.id === p.body)?.shape ?? {};
    const found = file && models?.get(file);
    if (!found || Object.hasOwn(found.clips, p.clip)) continue;
    const names = Object.keys(found.clips);
    notes.add(`${file} has no movement called "${p.clip}". ${names.length ? `It has ${names.map((n) => `"${n}"`).join(', ')}` : 'It has none at all'}`);
  }
  return [...notes];
}

/** The focal length to use for a picture of this shape: some games have a second one for upright phones. */
export const lensFor = (scene, aspect) => (aspect < 1 && scene.tall ? scene.tall : scene.lens);

/** Where a camera should stand for a scene, before any smoothing by the player. */
export function cameraOf(scene, orbit = { turn: 0.6, tilt: 0.35 }) {
  const c = scene.camera;
  if (c.kind === 'look') return { eye: c.eye, target: c.target };
  if (c.kind === 'chase') {
    const f = rotate(c.facing, [0, 0, -1]);
    const l = Math.hypot(f[0], f[2]) || 1;
    const back = [-f[0] / l, -f[2] / l];
    const [x, y, z] = c.position;
    return { eye: [x + back[0] * c.behind, y + c.above, z + back[1] * c.behind], target: [x - back[0] * c.behind * 0.4, y + c.above * 0.3, z - back[1] * c.behind * 0.4] };
  }
  const [x, y, z] = c.centre;
  const flat = Math.cos(orbit.tilt) * c.distance;
  return { eye: [x + Math.sin(orbit.turn) * flat, y + Math.sin(orbit.tilt) * c.distance, z + Math.cos(orbit.turn) * flat], target: c.centre };
}

/** A game with no view still gets a sensible camera, so there is something to see from the first line. */
function lookAround(scene) {
  const things = scene.bodies.filter((b) => !isLand(b.shape)).slice(0, 400);
  if (!things.length) return { kind: 'orbit', centre: [0, 1, 0], distance: 12 };
  const middle = [0, 1, 2].map((k) => things.reduce((s, b) => s + b.position[k], 0) / things.length);
  const far = Math.max(1, ...things.map((b) => Math.hypot(...b.position.map((v, k) => v - middle[k]))));
  return { kind: 'orbit', centre: middle, distance: Math.min(80, far * 2.2 + 3) };
}

/** Cones hang from a centre of mass that is not their middle. */
const middle = (shape) => (shape.kind === 'cone' ? [0, -shape.h / 4, 0] : [0, 0, 0]);

const rubber = new Map();
function drawLinks(world, scene) {
  const { physics, bodies, memory } = world;
  physics.links.forEach((l, n) => {
    if (physics.joint(memory, n, SLOTS.cut) !== 0) return;
    const a = bodies[l.a];
    if (!a || !a.$active || !a.$visible) return;
        if (l.kind === 'wheel') {
      const wide = l.radius * 0.62;
      const key = `${l.radius}`;
      if (!rubber.has(key)) rubber.set(key, [cylinder(l.radius, wide), cylinder(l.radius * HUB, wide * 1.04)]);
      const [tyre, rim] = rubber.get(key);
      const { at, facing } = jointPose(world, n);
      const turn = join(facing, [0, 0, Math.SQRT1_2, Math.SQRT1_2]);
      scene.pieces.push({ shape: tyre, material: 'rubber', position: at, facing: turn, color: null, centre: [0, 0, 0], round: 0.18 });
      scene.pieces.push({ shape: rim, material: 'aluminium', position: at, facing: turn, color: null, centre: [0, 0, 0], spokes: 5 });
      return;
    }
    if (l.kind !== 'rope' && l.kind !== 'spring') return;
    const b = l.b < 0 ? null : bodies[l.b];
    const p = a.$position;
    const q = b ? b.$position : l.point;
    const gap = q.map((v, k) => v - p[k]);
    const long = Math.hypot(...gap);
    if (long < 1e-4) return;
    scene.pieces.push({ shape: { kind: 'cylinder', r: 0.012, h: 1 }, stretch: long, material: l.kind === 'spring' ? 'steel' : 'cloth', position: p.map((v, k) => v + gap[k] / 2), facing: upTo(gap.map((v) => v / long)), color: null, centre: [0, 0, 0] });
  });
}

/** The rotation that takes straight up to a direction. */
const upTo = ([x, y, z]) => {
  if (y < -0.99999) return [1, 0, 0, 0];
  const l = Math.hypot(z, x, 1 + y);
  return [z / l, 0, -x / l, (1 + y) / l];
};

export const show = (p) => {
  if (typeof p === 'number') return String(Number(p.toFixed(2)));
  if (Array.isArray(p)) return p.map((v) => v.toFixed(2)).join(', ');
  return p === true ? 'yes' : p === false ? 'no' : String(p);
};

/** The words on the screen: { stats, message, hint, bars, crosshair }. */
export function readWords(program, state, held, before, me = 0) {
  const words = { stats: [], message: null, hint: null, bars: [], crosshair: false };
  program.hud?.(state, held, before, {
    stat: (name, ...values) => words.stats.push({ name, value: values.map(show).join(' ') }),
    message: (...values) => { words.message = values.map(show).join(' '); },
    hint: (...values) => { words.hint = values.map(show).join(' '); },
    bar: (name, amount, color = null) => words.bars.push({ name, amount: Math.min(1, Math.max(0, amount || 0)), color }),
    crosshair: () => { words.crosshair = true; },
  }, me);
  return words;
}
