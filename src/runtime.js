// Runs a compiled game one tick at a time. Same program + seed + inputs = same bits.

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
  return next;
}

/** Copies a state. Vectors are never changed in place, so they can be shared. */
function copyState(state) {
  const copy = Object.assign(Object.create(null), state);
  for (const key in copy) {
    if (Array.isArray(copy[key]) && typeof copy[key][0] === 'object') {
      copy[key] = copy[key].map((entity) => Object.assign(Object.create(null), entity));
    }
  }
  return copy;
}

const bytes = new DataView(new ArrayBuffer(8));

/**
 * Starts a game.
 * @param {object} program a program from compile()
 * @param {{ seed?: number }} [options]
 */
export function createSim(program, { seed = 1 } = {}) {
  const next = randomizer(seed);
  const held = program.inputs.map(() => false);
  return makeSim(program, next, null, held, held);
}

function makeSim(program, next, saved, heldNow, heldBefore) {
  const random = (lo, hi) => lo + (hi - lo) * next();
  const state = saved ?? program.init(random);
  let held = heldNow;
  let before = heldBefore;

  return {
    program,
    get tick() {
      return state.t;
    },
    get seconds() {
      return state.t / program.rate;
    },
    state,

    /** Advances one tick. Inputs are given by name, such as { jump: true }. */
    step(inputs = {}) {
      this.stepMask(program.inputs.reduce((mask, name, i) => (Object.hasOwn(inputs, name) && inputs[name] ? mask | (1 << i) : mask), 0));
    },

    /** Advances one tick with inputs packed into bits. */
    stepMask(mask) {
      before = held;
      held = program.inputs.map((_, i) => (mask & (1 << i)) !== 0);
      program.tick(state, held, before, random);
      state.t++;
    },

    /** A separate copy of the game that carries on from this moment. */
    fork() {
      return makeSim(program, next.copy(), copyState(state), held, before);
    },

    /** Reads a state value by its Koalistic name, such as "y" or "Crate[2].x". */
    read(path) {
      const m = /^(\w+)(?:\[(\d+)\]\.(\w+))?$/.exec(path);
      if (!m) return undefined;
      return m[3] ? state[`$${m[1]}`]?.[Number(m[2])]?.[`$${m[3]}`] : state[`$${m[1]}`];
    },

    /** Draws the current state using an object with circle, box, line, label and so on. */
    draw(surface) {
      program.draw(state, held, before, surface);
    },

    /** The first thing wrong with the current state, or null. */
    problem() {
      let bad = null;
      program.visit(state, (value, name) => {
        if (bad === null && !Number.isFinite(value)) bad = { kind: 'number', label: name };
      });
      if (bad) return bad;
      const rule = program.rules.find((r) => !r.test(state));
      return rule ? { kind: 'rule', label: rule.label } : null;
    },

    /** A 64-bit fingerprint of the exact state. */
    hash() {
      let a = 0x811c9dc5 ^ state.t;
      let b = 0x1b873593;
      program.visit(state, (value) => {
        bytes.setFloat64(0, Number.isNaN(value) ? NaN : value + 0);
        a = Math.imul(a ^ bytes.getUint32(0), 0x01000193);
        a = Math.imul(a ^ bytes.getUint32(4), 0x01000193);
        b = Math.imul(b ^ bytes.getUint32(4), 0x5bd1e995);
        b = Math.imul((b ^ (b >>> 13)) ^ bytes.getUint32(0), 0x5bd1e995);
      });
      return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
    },
  };
}

const LONGEST_TEST = 3600; // seconds of game time

/** Runs every playtest in the program. */
export function runPlaytests(program, { seed = 1 } = {}) {
  return program.playtests.map((playtest) => {
    const sim = createSim(program, { seed });
    const fail = (message, line = null) => ({ label: playtest.label, ok: false, message, line, seconds: sim.seconds });
    const advance = (seconds, mask, done = () => false) => {
      if (!(seconds >= 0 && seconds <= LONGEST_TEST)) return `a step has to last from 0 to ${LONGEST_TEST} seconds`;
      const ticks = Math.round(seconds * program.rate);
      for (let i = 0; i < ticks && !done(); i++) {
        sim.stepMask(mask);
        const problem = sim.problem();
        if (problem) return explain(problem, sim.seconds);
      }
      return null;
    };
    for (const step of playtest.steps) {
      let trouble = null;
      if (step.op === 'run') trouble = advance(step.seconds, 0);
      else if (step.op === 'hold') trouble = advance(step.seconds, step.inputs.reduce((mask, i) => mask | (1 << i), 0));
      else if (step.op === 'set') step.apply(sim.state);
      else {
        const pass = () => step.test(sim.state);
        if (step.within) trouble = advance(step.within, 0, pass);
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
  if (problem.kind === 'rule') return `the rule "${problem.label}" was broken${when}`;
  return `${problem.label} stopped being a real number${when} (often a division by zero)`;
}
