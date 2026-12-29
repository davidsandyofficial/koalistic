// Plants the same bug in the same game written two ways, and records who notices.
//
//   JavaScript          runs the game with random input and notices if it throws
//   JavaScript + rules  the same, plus the map rule and a finite-number check written by hand
//   Koalistic           `check`, then `explore`, with nothing extra
//
// The bugs, the game and the language all have the same author, so treat this as a
// demonstration and not as independent evidence. Run it with: npm run bench

import { readFileSync } from 'node:fs';
import { compile, explore } from '../../src/index.js';
import { randomizer } from '../../src/runtime.js';

const read = (name) => readFileSync(new URL(name, import.meta.url), 'utf8');
const KOALA = read('game.koala');
const JS = read('game.js');

const BUGS = [
  ['Gravity forgets to use dt', ['vy -= GRAVITY * dt', 'vy -= GRAVITY'], ['state.vy -= GRAVITY * dt', 'state.vy -= GRAVITY']],
  ['Adds a position to a speed', ['vy -= GRAVITY * dt', 'vy -= GRAVITY * dt + y'], ['state.vy -= GRAVITY * dt', 'state.vy -= GRAVITY * dt + state.y']],
  ['Compares metres with screen pixels', ['if x > 10 m {', 'if x > 800 px {'], ['if (state.x > 10) {', 'if (state.x > 800) {']],
  ['Uses degrees where radians belong', ['sin(time * 1 rad/s)', 'sin(45)'], ['Math.sin(state.t * dt)', 'Math.sin(45)']],
  ['Drawing changes the game', ['  circle(x, y,', '  x = x * 0.99\n  circle(x, y,'], ['  screen.circle(', '  state.x *= 0.99;\n  screen.circle(']],
  ['A misspelled variable', ['x += way * RUN', 'x += wya * RUN'], ['state.x += way * RUN', 'state.x += wya * RUN']],
  ['A function that calls itself forever', ['return n + 1 }', 'return steps(n) }', 'score += 1;', 'score = steps(score);'], ['return n + 1; }', 'return steps(n); }', 'state.score += 1;', 'state.score = steps(state.score);']],
  ['Moving fast skips through the wall', ['if x > 10 m {', 'if x > 10 m and x < 10.05 m {'], ['if (state.x > 10) {', 'if (state.x > 10 && state.x < 10.05) {']],
  ['Jumping works in mid-air', ['if jump.pressed and grounded', 'if jump.pressed'], [' && state.grounded) { state.vy', ') { state.vy']],
  ['Divides by zero when touching the wall', ['(abs(x - 10 m) + 0.5 m)', 'abs(x - 10 m)'], ['(Math.abs(state.x - 10) + 0.5)', 'Math.abs(state.x - 10)']],
  ['The platform is too high to reach', ['JUMP = 11 m/s', 'JUMP = 9 m/s'], ['JUMP = 11', 'JUMP = 9']],
  ['Gravity is 19 when it should be 24', ['GRAVITY = 24 m/s^2', 'GRAVITY = 19 m/s^2'], ['GRAVITY = 24', 'GRAVITY = 19']],
  ['A coin counts twice', ['score += 1;', 'score += 2;'], ['score += 1;', 'score += 2;']],
  ['Left and right are swapped', ['(if right then 1 else 0) - (if left then 1 else 0)', '(if left then 1 else 0) - (if right then 1 else 0)'], ['(input.right ? 1 : 0) - (input.left ? 1 : 0)', '(input.left ? 1 : 0) - (input.right ? 1 : 0)']],
];

function plant(source, edits) {
  let out = source;
  for (let i = 0; i < edits.length; i += 2) {
    if (out.split(edits[i]).length !== 2) throw new Error(`expected exactly one "${edits[i]}"`);
    out = out.replace(edits[i], () => edits[i + 1]);
  }
  return out;
}

function playJavaScript(source, withRules) {
  const screen = { circle() {} };
  for (let run = 1; run <= 100; run++) {
    const next = randomizer(run);
    let game;
    let input = {};
    let wait = 0;
    try {
      game = new Function(source)();
      for (let t = 0; t < 20 * 60; t++) {
        if (wait-- <= 0) {
          input = { left: next() < 0.45, right: next() < 0.45, jump: next() < 0.45 };
          wait = Math.floor(next() * (run % 2 ? 20 : 120));
        }
        game.tick(input);
        game.draw(screen);
        if (!withRules) continue;
        const { state } = game;
        const bad = Object.entries(state).find(([, v]) => typeof v === 'number' && !Number.isFinite(v));
        if (bad) return `${bad[0]} is not a real number`;
        if (!(Math.abs(state.x) <= 10 && state.y >= 0 && state.y < 6)) return 'left the map';
      }
    } catch (e) {
      return `crashed: ${e.name}`;
    }
  }
  return null;
}

function tryKoalistic(source) {
  const { ok, diagnostics, program } = compile(source);
  if (!ok) return { how: `before running (${diagnostics[0].code})` };
  const { bugs, goals } = explore(program);
  if (bugs.length) return { how: `bots, ${(bugs[0].replay.ticks / program.rate).toFixed(2)} s replay` };
  const missed = goals.find((g) => g.reached === 0);
  return missed ? { how: 'bots: goal never reached' } : null;
}

for (const [name, source] of [['JavaScript', () => playJavaScript(JS, true)], ['Koalistic', () => tryKoalistic(KOALA)]]) {
  if (source() !== null) throw new Error(`the ${name} game should be clean before any bug is planted`);
}

const rows = BUGS.map(([name, koala, js]) => {
  const buggy = plant(JS, js);
  return [name, playJavaScript(buggy, false), playJavaScript(buggy, true), tryKoalistic(plant(KOALA, koala))?.how ?? null];
});
const cell = (v) => (v === null ? 'missed' : `caught, ${v}`);
process.stdout.write('| Planted bug | JavaScript | JavaScript + hand-written rules | Koalistic |\n|---|---|---|---|\n');
for (const [name, ...found] of rows) process.stdout.write(`| ${name} | ${found.map(cell).join(' | ')} |\n`);
const total = [1, 2, 3].map((i) => `**${rows.filter((r) => r[i] !== null).length} of ${rows.length}**`);
process.stdout.write(`| **Caught** | ${total.join(' | ')} |\n`);
