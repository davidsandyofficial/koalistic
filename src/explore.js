// Bots that play the game, and replays of the bugs they find.

import { createSim, randomizer } from './runtime.js';

const SHRINK_BUDGET = 2_000_000; // ticks to spend making one replay shorter
const LONGEST_REPLAY = 10_000_000; // ticks a replay file may ask for

/** Returns a function giving the inputs for each tick. Each bot has its own habits. */
function makeBot(program, seed) {
  const next = randomizer(seed ^ 0x5f3759df);
  const all = program.inputs.length;
  const style = seed % 5;
  let mask = 0;
  let wait = 0;
  const pick = (chance) => program.inputs.reduce((m, _, i) => (next() < chance ? m | (1 << i) : m), 0);
  const favourite = all ? 1 << Math.floor(next() * all) : 0;
  return () => {
    if (style === 0) return 0; // does nothing at all
    if (wait-- > 0) return mask;
    if (style === 1) [mask, wait] = [pick(0.5), 0]; // mashes every tick
    else if (style === 2) [mask, wait] = [favourite | pick(0.25), Math.floor(next() * 60)]; // leans on one input
    else [mask, wait] = [pick(0.45), Math.floor(next() * (style === 3 ? 20 : 120))]; // quick or patient
    return mask;
  };
}

/**
 * Remembers one saved moment for each kind of situation, so bots can carry on from places
 * that are hard to reach (the idea behind Go-Explore). A situation is the changing state
 * values, rounded to a coarse grid that is sized from what the first bots saw.
 */
function makeMap() {
  const AXES = 8;
  const STEPS = 10;
  const MOST = 4000;
  const low = [];
  const high = [];
  let axes = null;
  let cells = new Map();
  const values = (sim) => {
    const out = [];
    sim.program.visit(sim.state, (v) => out.push(v));
    return out;
  };
  const keyOf = (list) => {
    const use = axes ?? [...list.keys()].slice(0, AXES);
    return use.map((i) => {
      const range = high[i] - low[i];
      return range > 0 ? Math.floor(((list[i] - low[i]) / range) * STEPS) : 0;
    }).join();
  };
  return {
    get size() {
      return cells.size;
    },
    visit(sim, seed, masks) {
      const list = values(sim);
      if (!axes) {
        list.forEach((v, i) => {
          low[i] = Math.min(low[i] ?? v, v);
          high[i] = Math.max(high[i] ?? v, v);
        });
      }
      const key = keyOf(list);
      const cell = cells.get(key);
      if (cell && cell.length <= masks.length) cell.seen++;
      else if (cell || cells.size < MOST) {
        cells.set(key, { sim: sim.fork(), seed, masks, length: masks.length, seen: (cell?.seen ?? 0) + 1, used: cell?.used ?? 0 });
      }
    },
    /** Fixes the grid once the scouts are back, and files their moments again. */
    settle() {
      axes = low.map((_, i) => i).filter((i) => high[i] > low[i]).slice(0, AXES);
      const old = cells;
      cells = new Map();
      for (const cell of old.values()) {
        const key = keyOf(values(cell.sim));
        const known = cells.get(key);
        if (!known || cell.length < known.length) cells.set(key, { ...cell, seen: cell.seen + (known?.seen ?? 0) });
      }
    },
    /** Starts from the situation that has been seen and used the least. */
    rarest() {
      let best = null;
      let score = Infinity;
      for (const cell of cells.values()) {
        const s = cell.used * 4 + Math.sqrt(cell.seen);
        if (s <= score) [best, score] = [cell, s];
      }
      best.used++;
      return { sim: best.sim.fork(), seed: best.seed, masks: best.masks.slice(0, best.length) };
    },
  };
}

const sameBug = (a, b) => a !== null && a.kind === b.kind && a.label === b.label;

/** Plays the inputs and returns the tick where the bug shows up, or -1. */
function findsBug(program, seed, masks, bug) {
  const sim = createSim(program, { seed });
  for (let i = 0; i < masks.length; i++) {
    sim.stepMask(masks[i]);
    const problem = sim.problem();
    if (problem) return sameBug(problem, bug) ? i + 1 : -1;
  }
  return -1;
}

/** Makes a failing run shorter and simpler while it still shows the same bug. */
function shrinkRun(program, seed, masks, bug) {
  let best = masks;
  let budget = SHRINK_BUDGET;
  const attempt = (candidate) => {
    if (budget <= 0) return false;
    budget -= candidate.length + 50;
    const tick = findsBug(program, seed, candidate, bug);
    if (tick < 0) return false;
    best = candidate.slice(0, tick);
    return true;
  };
  // Drop whole inputs first, since that gives the clearest replay.
  program.inputs.forEach((_, i) => attempt(best.map((m) => m & ~(1 << i))));
  let before;
  do {
    before = best;
    // Then cut out stretches of time, and let go of the inputs in what is left.
    for (let size = best.length >> 1; size >= 1; size >>= 1) {
      for (let at = 0; at < best.length;) {
        if (!attempt([...best.slice(0, at), ...best.slice(at + size)])) at += size;
      }
    }
    for (let size = best.length >> 1; size >= 1; size >>= 1) {
      for (let at = 0; at < best.length; at += size) {
        const slice = best.slice(at, at + size);
        if (slice.some((m) => m !== 0)) attempt([...best.slice(0, at), ...slice.map(() => 0), ...best.slice(at + size)]);
      }
    }
  } while (best.length < before.length && budget > 0);
  return best;
}

function makeReplay(program, seed, masks, bug) {
  const sim = createSim(program, { seed });
  const tape = [];
  for (const mask of masks) {
    sim.stepMask(mask);
    const held = program.inputs.filter((_, i) => mask & (1 << i)).join('+');
    if (tape.at(-1)?.[0] === held) tape.at(-1)[1]++;
    else tape.push([held, 1]);
  }
  return {
    koalistic: 1,
    game: program.name,
    fingerprint: program.fingerprint,
    seed,
    rate: program.rate,
    ticks: masks.length,
    tape,
    bug: { kind: bug.kind, label: bug.label, tick: masks.length },
    state: sim.hash(),
  };
}

const wholeNumber = (value, name, most) => {
  if (!Number.isInteger(value) || value < 1 || value > most) throw new RangeError(`${name} has to be a whole number from 1 to ${most}`);
  return value;
};

/**
 * Lets bots play the game, and reports each different bug once with its shortest replay.
 * @param {object} program
 * @param {{ bots?: number, seconds?: number, seed?: number }} [options]
 */
export function explore(program, options = {}) {
  const bots = wholeNumber(options.bots ?? program.explore.bots ?? 200, 'bots', 1_000_000);
  const seconds = options.seconds ?? program.explore.seconds ?? 30;
  if (!(seconds > 0 && seconds <= 86400)) throw new RangeError('seconds has to be more than 0 and at most 86400');
  const first = options.seed ?? 1;
  if (!Number.isInteger(first)) throw new RangeError('seed has to be a whole number');
  const ticks = Math.max(1, Math.round(seconds * program.rate));
  const goals = program.goals.map((g) => ({ label: g.label, reached: 0, fastest: null }));
  const found = new Map();
  const map = makeMap();
  const scouts = Math.ceil(bots * 0.4); // the rest carry on from interesting moments
  const leg = Math.max(1, Math.round(4 * program.rate));
  let played = 0;

  const record = (problem, seed, masks) => {
    const key = `${problem.kind}:${problem.label}`;
    const known = found.get(key);
    if (!known) found.set(key, { problem, seed, masks, bots: 1 });
    else {
      known.bots++;
      if (masks.length < known.masks.length) Object.assign(known, { seed, masks });
    }
  };

  /** Plays on from one moment. Returns true if a bug ended the run. */
  const play = (from, bot, length, waiting) => {
    const { sim, seed, masks } = from;
    for (let t = 0; t < length && masks.length < ticks; t++) {
      const mask = bot();
      masks.push(mask);
      sim.stepMask(mask);
      played++;
      const problem = sim.problem();
      if (problem) {
        record(problem, seed, masks);
        return true;
      }
      for (const g of waiting) {
        if (!program.goals[g].test(sim.state)) continue;
        waiting.delete(g);
        goals[g].reached++;
        if (goals[g].fastest === null || sim.seconds < goals[g].fastest) goals[g].fastest = sim.seconds;
      }
      if (masks.length % 8 === 0) map.visit(sim, seed, masks);
    }
    return false;
  };

  for (let i = 0; i < bots; i++) {
    const seed = first + i;
    const bot = makeBot(program, seed);
    const waiting = new Set(goals.keys());
    if (i < scouts || map.size === 0) {
      play({ sim: createSim(program, { seed }), seed, masks: [] }, bot, ticks, waiting);
      if (i === scouts - 1) map.settle();
      continue;
    }
    for (let left = ticks; left > 0; left -= leg) {
      if (play(map.rarest(), bot, Math.min(leg, left), waiting)) break;
    }
  }

  const bugs = [...found.values()].map(({ problem, seed, masks, bots: hit }) => ({
    ...problem,
    bots: hit,
    foundAt: masks.length,
    replay: makeReplay(program, seed, shrinkRun(program, seed, masks, problem), problem),
  }));
  return { bots, seconds, ticks: played, bugs, goals };
}

/** Checks a replay file and unpacks its inputs. Files can come from anyone, so nothing is assumed. */
export function readReplay(program, file) {
  const refuse = (why) => {
    throw new Error(`this replay file can't be used: ${why}`);
  };
  if (!file || typeof file !== 'object' || file.koalistic !== 1) refuse('it is not a Koalistic replay');
  if (!Number.isInteger(file.seed)) refuse('the seed is not a whole number');
  if (!Array.isArray(file.tape)) refuse('the inputs are missing');
  if (!file.bug || typeof file.bug.label !== 'string' || typeof file.bug.kind !== 'string' || !Number.isInteger(file.bug.tick)) refuse('the bug is missing');
  let total = 0;
  const parts = file.tape.map((entry) => {
    const [held, count] = Array.isArray(entry) ? entry : [];
    if (typeof held !== 'string' || !Number.isInteger(count) || count < 1) refuse('one of its steps is damaged');
    total += count;
    if (total > LONGEST_REPLAY) refuse('it is too long');
    const mask = held.split('+').filter(Boolean).reduce((m, name) => {
      const i = program.inputs.indexOf(name);
      if (i < 0) refuse(`the game has no input called "${name}"`);
      return m | (1 << i);
    }, 0);
    return [mask, count];
  });
  return parts.flatMap(([mask, count]) => Array(count).fill(mask));
}

/**
 * Plays a saved replay again.
 * status is "reproduced" (same bug, same tick, same state), "changed" (a bug shows up, but not
 * identically) or "fixed" (the whole replay runs cleanly).
 */
export function replay(program, file) {
  const masks = readReplay(program, file);
  const sim = createSim(program, { seed: file.seed });
  const sameGame = file.fingerprint === program.fingerprint;
  for (const mask of masks) {
    sim.stepMask(mask);
    const problem = sim.problem();
    if (!problem) continue;
    const exact = sameBug(problem, file.bug) && sim.tick === file.bug.tick && sim.hash() === file.state;
    return { status: exact ? 'reproduced' : 'changed', tick: sim.tick, seconds: sim.seconds, problem, sameGame };
  }
  return { status: 'fixed', tick: sim.tick, seconds: sim.seconds, problem: null, sameGame };
}
