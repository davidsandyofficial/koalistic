// Runs a compiled game one tick at a time. Same program + seed + inputs = same bits.

import { readScene, readWords } from './scene.js';
import { Trouble, copyWorld, moveWorld, setUp } from './world.js';

/** Seeded random numbers (sfc32). The whole state is four integers, so it can be copied. */
export function randomizer(seed, copy) {
  let [a, b, c, d] = copy ?? [seed | 0, 0x9e3779b9 | 0, 0x243f6a88 | 0, 1];
  const next = () => {
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  };
  if (!copy) for (let i = 0; i < 12; i++) next();
  next.copy = () => randomizer(0, [a, b, c, d]);
  next.numbers = () => [a, b, c, d];
  return next;
}

// --- inputs -----------------------------------------------------------------------------
//
// One tick of input is a frame: whole numbers, the same count for every player. The first
// holds the buttons as bits; sticks and turns add two each. Whole numbers are quick to send
// to other players and always unpack to the same values.

const AWAY = 1 << 30; // set for a player who isn't connected
const STICK = 127;
const TURN = 4096; // steps in a radian
const FASTEST_TURN = 2048; // half a radian in one tick

export const frameWidth = (program) => 1 + 2 * program.controls.filter((c) => c.kind !== 'button').length;
export const emptyFrame = (program) => Array(frameWidth(program) * program.players).fill(0);
const whole = (v, most) => Math.max(-most, Math.min(most, Math.round(v) || 0)) + 0;

/** Packs inputs given by name, such as { jump: true, move: [0, 1] }, for one player. */
export function packPlayer(program, inputs, here = true) {
  const out = [here ? 0 : AWAY];
  program.controls.forEach(({ name, kind }, i) => {
    const value = inputs && Object.hasOwn(inputs, name) ? inputs[name] : null;
    if (kind === 'button') {
      if (value) out[0] |= 1 << i;
      return;
    }
    const k = kind === 'stick' ? STICK : TURN;
    const most = kind === 'stick' ? STICK : FASTEST_TURN;
    out.push(whole((value?.[0] ?? 0) * k, most), whole((value?.[1] ?? 0) * k, most));
  });
  return out;
}

/** Packs a whole tick. Give one object, or a list with one for each player. */
export const packFrame = (program, inputs) => Array.from({ length: program.players }, (_, p) => packPlayer(program, Array.isArray(inputs) ? inputs[p] : p === 0 ? inputs : null)).flat();

function unpack(program, frame) {
  const width = frameWidth(program);
  return Array.from({ length: program.players }, (_, p) => {
    const mask = frame[p * width] ?? 0;
    let at = p * width + 1;
    const held = program.controls.map(({ kind }, i) => {
      if (kind === 'button') return (mask & (1 << i)) !== 0;
      const pair = [frame[at] ?? 0, frame[at + 1] ?? 0];
      at += 2;
      if (kind === 'turn') return [pair[0] / TURN, pair[1] / TURN];
      const far = Math.sqrt(pair[0] * pair[0] + pair[1] * pair[1]);
      const k = far > STICK ? 1 / far : 1 / STICK;
      return [pair[0] * k, pair[1] * k];
    });
    held.here = (mask & AWAY) === 0;
    return held;
  });
}

/** Copies a state. Vectors are never changed in place, so they can be shared. */
function copyState(state, program) {
  const copy = Object.assign(Object.create(null), state);
  for (const key in copy) {
    if (key[0] === '$' && Array.isArray(copy[key]) && typeof copy[key][0] === 'object') {
      copy[key] = copy[key].map((entity) => Object.assign(Object.create(null), entity));
    }
  }
  copy.events = [];
  if (state.world) copy.world = copyWorld(state.world, copy, program);
  return copy;
}

const bytes = new DataView(new ArrayBuffer(8));

/**
 * Starts a game.
 * @param {object} program a program from compile()
 * @param {{ seed?: number, kept?: object, models?: Map }} [options] `kept` brings back values the
 *   game asked to keep; `models` holds loaded 3D models by file name
 */
export function createSim(program, { seed = 1, kept = null, models } = {}) {
  const next = randomizer(seed);
  const held = unpack(program, []);
  // What was kept is put back before bodies are made, so that they can depend on it.
  const state = program.init((lo, hi) => lo + (hi - lo) * next(), (s) => {
    for (const name of program.keep) {
      const [now, was] = [s[`$${name}`], kept?.[name]];
      if (typeof was === typeof now && (typeof was !== 'number' || Number.isFinite(was)) && (!Array.isArray(now) || (Array.isArray(was) && was.length === now.length))) s[`$${name}`] = was;
    }
  });
  setUp(state, program, models);
  return makeSim(program, next, state, held, held, seed);
}

function makeSim(program, next, state, heldNow, heldBefore, seed) {
  const random = (lo, hi) => lo + (hi - lo) * next();
  let held = heldNow;
  let before = heldBefore;

  return {
    program,
    seed,
    get tick() {
      return state.t;
    },
    get seconds() {
      return state.t / program.rate;
    },
    state,

    /** Advances one tick. Inputs go by name, such as { jump: true, move: [0, 1] }, or a list with one for each player. */
    step(inputs = {}) {
      this.stepFrame(packFrame(program, inputs));
    },

    /** Advances one tick with the first player's buttons packed into bits. */
    stepMask(mask) {
      this.stepFrame([mask]);
    },

    /** Advances one tick with a packed frame of whole numbers. */
    stepFrame(frame) {
      if (state.trouble) return;
      before = held;
      held = unpack(program, frame);
      state.events = [];
      try {
        program.tick(state, held, before, random);
        if (state.world) moveWorld(state, program);
      } catch (e) {
        if (!(e instanceof Trouble)) throw e;
        state.trouble = e.label;
      }
      state.t++;
    },

    /** Sounds the game asked for in the last tick. They don't affect the game. */
    get events() {
      return state.events;
    },

    /** A separate copy of the game that carries on from this moment. */
    fork() {
      return makeSim(program, next.copy(), copyState(state, program), held, before, seed);
    },

    /** The values the game wants back next time. */
    kept() {
      return Object.fromEntries(program.keep.map((name) => [name, state[`$${name}`]]));
    },

    /** Everything needed to carry on from here later, as plain JSON. */
    save() {
      return saveState(program, state, seed, next.numbers(), held, before);
    },

    /** Reads a state value by its Koalistic name, such as "y", "Crate[2].x" or "Car.position.y". */
    read(path) {
      const m = /^(\w+)(?:\[(\d+)\])?(?:\.(\w+))?(?:\.([xyzw]))?$/.exec(path);
      if (!m) return undefined;
      let value = state[`$${m[1]}`];
      const group = Array.isArray(value) && typeof value[0] === 'object';
      const parts = [m[3], m[4]].filter(Boolean);
      if (group) {
        const o = value[Number(m[2] ?? 0)];
        const field = parts.shift();
        value = field === 'index' ? o?.i : field === 'mass' && state.world && o ? state.world.physics.bodies[o.b]?.mass : o?.[`$${field}`];
      } else if (m[2] !== undefined) return undefined;
      for (const part of parts) value = value?.['xyzw'.indexOf(part)];
      return value;
    },

    /** The 3D picture as plain data: camera, light, bodies and so on. */
    scene(me = 0) {
      return readScene(program, state, held, before, me);
    },

    /** The words on the screen as plain data. */
    words(me = 0) {
      return readWords(program, state, held, before, me);
    },

    /** Draws the current state using an object with circle, box, line, label and so on. */
    draw(surface, me = 0) {
      program.draw?.(state, held, before, surface, me);
    },

    /** The first thing wrong with the current state, or null. */
    problem() {
      if (state.trouble) return { kind: 'trouble', label: state.trouble };
      let bad = null;
      program.visit(state, (value, name) => {
        if (bad === null && !Number.isFinite(value)) bad = { kind: 'number', label: name };
      });
      if (bad) return bad;
      try {
        const rule = program.rules.find((r) => !r.test(state));
        return rule ? { kind: 'rule', label: rule.label } : null;
      } catch (e) {
        if (!(e instanceof Trouble)) throw e;
        return { kind: 'trouble', label: e.label };
      }
    },

    /** A 64-bit fingerprint of the exact state. */
    hash() {
      let a = 0x811c9dc5 ^ state.t;
      let b = 0x1b873593;
      const mix = (value) => {
        bytes.setFloat64(0, Number.isNaN(value) ? NaN : value + 0);
        a = Math.imul(a ^ bytes.getUint32(0), 0x01000193);
        a = Math.imul(a ^ bytes.getUint32(4), 0x01000193);
        b = Math.imul(b ^ bytes.getUint32(4), 0x5bd1e995);
        b = Math.imul((b ^ (b >>> 13)) ^ bytes.getUint32(0), 0x5bd1e995);
      };
      program.visit(state, mix);
      for (const p of state['$ pieces'] ?? []) {
        if (!p.$active) continue;
        mix(p.b);
        for (const v of [p.$position, p.$velocity, p.$facing, p.$spin]) v.forEach(mix);
      }
      return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
    },
  };
}

// --- saving -----------------------------------------------------------------------------

// JSON can't write these, and they would not come back as the same bits.
const ODD = new Map([['-0', -0], ['NaN', NaN], ['Infinity', Infinity], ['-Infinity', -Infinity]]);
const plain = (v) => {
  if (typeof v === 'number') return Object.is(v, -0) ? '-0' : Number.isFinite(v) ? v : String(v);
  if (Array.isArray(v) || ArrayBuffer.isView(v)) return Array.from(v, plain);
  return v;
};
const back = (v) => {
  if (Array.isArray(v)) return v.map(back);
  return typeof v === 'string' && ODD.has(v) ? ODD.get(v) : v;
};
const FIXED = new Set(['$shape', '$material', '$mass']);

function saveState(program, state, seed, numbers, held, before) {
  const values = {};
  for (const key in state) {
    if (key[0] !== '$') continue;
    const v = state[key];
    if (Array.isArray(v) && typeof v[0] === 'object') values[key] = v.map((o) => Object.fromEntries(Object.entries(o).filter(([k]) => k[0] === '$' && !FIXED.has(k)).map(([k, x]) => [k, plain(x)])));
    else values[key] = plain(v);
  }
  const { world } = state;
  const m = world?.memory;
  return {
    koalistic: 2,
    fingerprint: program.fingerprint,
    seed,
    tick: state.t,
    numbers,
    held: [held, before].map((h) => h.map((p) => ({ values: plain(p), here: p.here }))),
    values,
    trouble: state.trouble ?? null,
    world: world && {
      still: plain(m.still), group: plain(m.group), down: plain(m.down), hit: plain(m.hit), joints: plain(m.joints),
      memory: [...m.memory].map(([key, c]) => [key, { ...c, spin: plain(c.spin), points: plain(c.points) }]),
      touches: [...m.touches],
      cloth: world.threads.map((t) => ({ p: plain(t.p), v: plain(t.v) })),
    },
  };
}

/** Carries on from a save made by sim.save(). It has to be the same game. */
export function loadSim(program, saved, { models } = {}) {
  if (saved?.koalistic !== 2 || saved.fingerprint !== program.fingerprint) throw new Error('this save belongs to a different game, or an older version of it');
  const { state } = createSim(program, { seed: saved.seed, models });
  state.t = saved.tick;
  if (saved.trouble) state.trouble = saved.trouble;
  for (const [key, v] of Object.entries(saved.values)) {
    if (Array.isArray(v) && typeof v[0] === 'object' && !Array.isArray(v[0])) v.forEach((o, i) => Object.assign(state[key][i], Object.fromEntries(Object.entries(o).map(([k, x]) => [k, back(x)]))));
    else state[key] = back(v);
  }
  if (saved.world) {
    const m = state.world.memory;
    for (const key of ['still', 'group', 'down', 'hit', 'joints']) m[key].set(back(saved.world[key]));
    m.memory = new Map(saved.world.memory.map(([key, c]) => [key, { ...c, spin: back(c.spin), points: back(c.points) }]));
    m.touches = new Map(saved.world.touches);
    m.last = state.world.bodies.map((b) => [b.$position, b.$velocity, b.$facing, b.$spin]);
    state.world.threads = saved.world.cloth.map((t) => ({ p: Float64Array.from(back(t.p)), v: Float64Array.from(back(t.v)) }));
  }
  const [held, before] = saved.held.map((h) => h.map((p) => Object.assign(back(p.values), { here: p.here })));
  return makeSim(program, randomizer(0, saved.numbers), state, held, before, saved.seed);
}

const LONGEST_TEST = 3600; // seconds of game time

/** Runs every playtest in the program. */
export function runPlaytests(program, { seed = 1, models } = {}) {
  const idle = emptyFrame(program);
  return program.playtests.map((playtest) => {
    const sim = createSim(program, { seed, models });
    const fail = (message, line = null) => ({ label: playtest.label, ok: false, message, line, seconds: sim.seconds });
    const advance = (seconds, frame, done = () => false) => {
      if (!(seconds >= 0 && seconds <= LONGEST_TEST)) return `a step has to last from 0 to ${LONGEST_TEST} seconds`;
      const ticks = Math.round(seconds * program.rate);
      for (let i = 0; i < ticks && !done(); i++) {
        sim.stepFrame(frame);
        const problem = sim.problem();
        if (problem) return explain(problem, sim.seconds);
      }
      return null;
    };
    for (const step of playtest.steps) {
      let trouble = null;
      if (step.op === 'run') trouble = advance(step.seconds, idle);
      else if (step.op === 'hold') {
        const inputs = Array.from({ length: program.players }, () => ({}));
        for (const h of step.held) inputs[h.player][program.controls[h.input].name] = h.value;
        trouble = advance(step.seconds, packFrame(program, inputs));
      }
      else if (step.op === 'set') step.apply(sim.state);
      else {
        const pass = () => step.test(sim.state);
        if (step.within) trouble = advance(step.within, idle, pass);
        if (!trouble && !pass()) {
          return fail(`expected ${step.text}${step.within ? ` within ${step.within} s` : ''}`, step.line);
        }
      }
      if (trouble) return fail(trouble);
    }
    return { label: playtest.label, ok: true, message: null, line: null, seconds: sim.seconds };
  });
}

/** Says what went wrong in a sentence. */
export function explain(problem, seconds) {
  const when = seconds === undefined ? '' : ` after ${Number(seconds.toFixed(2))} s`;
  if (problem.kind === 'trouble') return `${problem.label}${when}`;
  if (problem.kind === 'rule') return `the rule "${problem.label}" was broken${when}`;
  return `${problem.label} stopped being a real number${when} (often a division by zero)`;
}
