// Online play. Every player runs the whole game, and only inputs travel between them. Nobody
// waits for the network: the game guesses that others keep doing what they were doing, and when
// a guess turns out wrong it goes back, puts the real input in, and catches up, all within one
// frame. This is called rollback. It works because a Koalistic game with the same inputs gives
// the same bits on every computer.

import { emptyFrame, frameWidth, packPlayer } from './runtime.js';

const DELAY = 2; // ticks between pressing and acting, which hides most of the network
const MOST_BACK = 24; // ticks the game may guess ahead before it waits
const CHECK = 60; // ticks between comparing notes with the others

/**
 * One player's side of an online game.
 * @param {object} sim a fresh game; everyone has to start from the same program and seed
 * @param {{ me: number, send: (message: object) => void, present?: boolean[], delay?: number }} options
 *   `send` gives a message to every other player; they can arrive late, twice, or in any order
 */
export function createMatch(sim, { me, send, present, delay = DELAY }) {
  const { program } = sim;
  const { players } = program;
  const width = frameWidth(program);
  const idle = packPlayer(program, {});
  const away = packPlayer(program, {}, false);
  const lists = Array.from({ length: players }, () => new Map()); // confirmed inputs by tick
  const latest = Array(players).fill(-1); // the last tick for which we know everything before it
  const here = Array.from({ length: players }, (_, p) => present?.[p] ?? true);
  const leaves = Array(players).fill(Infinity); // the tick from which someone is gone
  const guesses = new Map(); // what we assumed, by tick
  const saves = new Map(); // copies of the game, by tick
  const notes = new Map(); // fingerprints others sent, by tick
  const mine = new Map();
  let game = sim;
  const from = sim.tick;
  let wrong = Infinity; // the earliest tick known to be wrong
  let told = from;
  const stats = { rollbacks: 0, resimulated: 0, deepest: 0, waited: 0, apart: false };

  for (let p = 0; p < players; p++) {
    latest[p] = from + delay - 1;
    for (let t = from; t < from + delay; t++) lists[p].set(t, here[p] ? idle : away);
    if (!here[p]) leaves[p] = from;
  }

  const known = (p, t) => (t >= leaves[p] ? away : lists[p].get(t));
  function inputFor(p, t) {
    const real = known(p, t);
    if (real) return real;
    // Guess that they are still doing the last thing we saw.
    for (let k = t - 1; k >= t - 2 * MOST_BACK; k--) {
      const before = known(p, k);
      if (before) return before;
    }
    return idle;
  }
  const settled = () => Math.min(...latest.map((t, p) => (leaves[p] <= t + 1 ? Infinity : t)));
  const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

  function advance() {
    const t = game.tick;
    const frame = emptyFrame(program);
    for (let p = 0; p < players; p++) {
      const f = inputFor(p, t);
      for (let i = 0; i < width; i++) frame[p * width + i] = f[i];
    }
    saves.set(t, game.fork());
    guesses.set(t, frame);
    game.stepFrame(frame);
  }

  function correct() {
    if (wrong >= game.tick) {
      wrong = Infinity;
      return;
    }
    const goal = game.tick;
    game = saves.get(wrong);
    stats.rollbacks++;
    stats.deepest = Math.max(stats.deepest, goal - wrong);
    stats.resimulated += goal - wrong;
    wrong = Infinity;
    while (game.tick < goal) advance();
  }

  function tidy() {
    const safe = Math.min(settled() + 1, game.tick);
    // Everything before `safe` can never change again, so compare fingerprints there.
    for (let t = told + CHECK; t <= safe; t += CHECK) {
      const at = t === game.tick ? game : saves.get(t);
      if (!at) break;
      told = t;
      const hash = at.hash();
      mine.set(t, hash);
      send({ kind: 'note', from: me, tick: t, hash });
      if (notes.has(t) && notes.get(t) !== hash) stats.apart = true;
    }
    for (const t of saves.keys()) if (t < safe - 1) saves.delete(t);
    for (const t of guesses.keys()) if (t < safe - 1) guesses.delete(t);
    for (const list of lists) for (const t of list.keys()) if (t < safe - 3 * MOST_BACK) list.delete(t);
    for (const m of [notes, mine]) for (const t of m.keys()) if (t < safe - CHECK * 20) m.delete(t);
  }

  return {
    get sim() {
      return game;
    },
    me,
    stats,
    here,

    /** Moves on by one tick with this player's inputs. Returns false when it has to wait for others. */
    tick(inputs) {
      correct();
      const t = game.tick;
      if (t - settled() > MOST_BACK) {
        stats.waited++;
        this.resend();
        return false;
      }
      const at = t + delay;
      if (at > latest[me] && leaves[me] > at) {
        lists[me].set(at, packPlayer(program, inputs));
        latest[me] = at;
        this.resend();
      }
      advance();
      tidy();
      return true;
    },

    /** Sends this player's recent inputs again, so that a lost message does no harm. */
    resend() {
      const start = Math.max(from + delay, latest[me] - 11);
      const list = [];
      for (let t = start; t <= latest[me]; t++) list.push(lists[me].get(t) ?? idle);
      if (list.length) send({ kind: 'in', from: me, tick: start, list });
    },

    /** Takes in a message from another player. Anything malformed is ignored. */
    receive(m) {
      if (!m || typeof m !== 'object' || !Number.isInteger(m.from) || m.from < 0 || m.from >= players || m.from === me) return;
      if (m.kind === 'note' && Number.isInteger(m.tick) && typeof m.hash === 'string') {
        if (mine.has(m.tick) && mine.get(m.tick) !== m.hash) stats.apart = true;
        notes.set(m.tick, m.hash);
        return;
      }
      if (m.kind !== 'in' || !Number.isInteger(m.tick) || !Array.isArray(m.list) || m.list.length > 64) return;
      const p = m.from;
      m.list.forEach((frame, i) => {
        const t = m.tick + i;
        if (!Array.isArray(frame) || frame.length !== width || !frame.every(Number.isInteger)) return;
        if (t <= latest[p] || lists[p].has(t) || t > game.tick + 600) return;
        lists[p].set(t, frame);
        const guess = guesses.get(t);
        if (t < game.tick && guess && !same(guess.slice(p * width, (p + 1) * width), frame)) wrong = Math.min(wrong, t);
      });
      while (lists[p].has(latest[p] + 1)) latest[p]++;
    },

    /** Someone has left. Everyone has to be told the same tick, by whoever runs the room. */
    leave(p, tick) {
      if (leaves[p] <= tick) return;
      leaves[p] = tick;
      here[p] = false;
      for (let t = Math.max(tick, from); t < game.tick; t++) {
        const guess = guesses.get(t);
        if (guess && !same(guess.slice(p * width, (p + 1) * width), away)) {
          wrong = Math.min(wrong, t);
          break;
        }
      }
    },
    /** The last tick heard from a player, which a room needs to decide when they left. */
    heard: (p) => latest[p],
  };
}
