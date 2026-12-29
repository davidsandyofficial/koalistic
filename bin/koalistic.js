#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { compile, explain, explore, formatDiagnostic, replay, runPlaytests } from '../src/index.js';

const HELP = `Koalistic: a game language that checks your units and playtests your game.

Usage
  koalistic new <file.koala>              make a starter game
  koalistic check <file.koala>            find mistakes without running the game
  koalistic test <file.koala>             check, then run the playtests
  koalistic explore <file.koala>          let bots hunt for bugs
  koalistic replay <file.koala> <replay>  play a saved bug again

Options
  --ship         treat unit mistakes as errors, even in a sketch
  --json         print the result as JSON, for editors and coding agents
  --bots <n>     how many bots to use       (explore)
  --time <s>     seconds each bot plays     (explore)
  --seed <n>     start from another seed    (test, explore)
  --save <dir>   save a replay of each bug  (explore)

Exit codes: 0 all good, 1 a problem in the game, 2 a problem with the command.

Docs: https://davidsandyofficial.github.io/koalistic/
`;

const STARTER = `game "My Game" sketch

input { left, right }

state {
  x = 0 m
}

tick {
  if right { x += 5 m/s * dt }
  if left { x -= 5 m/s * dt }
  x = clamp(x, -9 m, 9 m)
}

draw {
  camera(0 m, 3 m, 20 m)
  background("#dcefe3")
  box(0 m, -0.5 m, 40 m, 1 m, "#6b8f71")
  circle(x, 0.5 m, 0.5 m, "#6c757d")
}

always "stays on the map" { abs(x) <= 9 m }

playtest "right means right" {
  hold right for 1 s
  expect x > 4 m
}
`;

class UsageError extends Error {}

const colour = process.stderr.isTTY && !process.env.NO_COLOR;
const paint = (kind, text) => (colour ? `\u001b[${{ error: 31, warning: 33, good: 32, bold: 1 }[kind]}m${text}\u001b[0m` : text);
const say = (text) => process.stdout.write(`${text}\n`);

function readArgs(argv) {
  const files = [];
  const options = {};
  const numeric = { '--bots': 'bots', '--time': 'seconds', '--seed': 'seed' };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--ship' || arg === '--json') options[arg.slice(2)] = true;
    else if (numeric[arg]) {
      const value = Number(argv[++i]);
      if (argv[i] === undefined || Number.isNaN(value)) throw new UsageError(`${arg} needs a number`);
      options[numeric[arg]] = value;
    } else if (arg === '--save') {
      if (!argv[++i]) throw new UsageError('--save needs a folder');
      options.save = argv[i];
    } else if (arg.startsWith('--')) throw new UsageError(`I don't know the option ${arg}`);
    else files.push(arg);
  }
  return { files, options };
}

function readText(file) {
  if (!file) throw new UsageError('which file? For example: koalistic check game.koala');
  try {
    return readFileSync(file, 'utf8');
  } catch (e) {
    throw new UsageError(e.code === 'ENOENT' ? `there is no file called ${file}` : `I can't read ${file} (${e.code})`);
  }
}

/** Compiles a file and prints its diagnostics. Returns null when it has errors. */
function load(file, options) {
  const source = readText(file);
  const result = compile(source, options.ship ? { mode: 'ship' } : {});
  if (!options.json) {
    for (const d of result.diagnostics) process.stderr.write(`${formatDiagnostic(d, source, basename(file), paint)}\n\n`);
  }
  return result;
}

const report = (value) => say(JSON.stringify(value, null, 2));

const commands = {
  new([file]) {
    if (!file) throw new UsageError('what should it be called? For example: koalistic new game.koala');
    try {
      writeFileSync(file, STARTER, { flag: 'wx' });
    } catch (e) {
      throw new UsageError(e.code === 'EEXIST' ? `${file} already exists, so I left it alone` : `I can't write ${file} (${e.code})`);
    }
    say(`Made ${file}. Next: koalistic test ${file}`);
    return 0;
  },

  check([file], options) {
    const { ok, diagnostics, program } = load(file, options);
    if (options.json) report({ ok, diagnostics });
    else if (ok) say(`${paint('good', 'ok')}  ${program.name} has no errors`);
    return ok ? 0 : 1;
  },

  test([file], options) {
    const { ok, diagnostics, program } = load(file, options);
    if (!ok) {
      if (options.json) report({ ok, diagnostics, playtests: [] });
      return 1;
    }
    const playtests = runPlaytests(program, options);
    const passed = playtests.filter((t) => t.ok).length;
    if (options.json) report({ ok: passed === playtests.length, diagnostics, playtests });
    else {
      for (const t of playtests) say(t.ok ? `${paint('good', 'pass')}  ${t.label}` : `${paint('error', 'FAIL')}  ${t.label}: ${t.message}${t.line ? ` (line ${t.line})` : ''}`);
      say(playtests.length ? `${passed} of ${playtests.length} playtests passed` : `${program.name} compiles, but has no playtests yet`);
    }
    return passed === playtests.length ? 0 : 1;
  },

  explore([file], options) {
    const { ok, diagnostics, program } = load(file, options);
    if (!ok) {
      if (options.json) report({ ok, diagnostics });
      return 1;
    }
    const start = performance.now();
    const result = explore(program, options);
    const took = (performance.now() - start) / 1000;
    const saved = result.bugs.map((bug) => save(bug, options.save));
    if (options.json) {
      report({ ok: result.bugs.length === 0, ...result });
      return result.bugs.length ? 1 : 0;
    }
    const hours = result.ticks / program.rate / 3600;
    say(`${result.bots} bots played ${hours.toFixed(1)} hours of ${program.name} in ${took < 1 ? `${Math.max(1, Math.round(took * 1000))} ms` : `${took.toFixed(1)} s`}`);
    for (const g of result.goals) {
      if (g.reached) say(`${paint('good', 'goal')}  "${g.label}" reached by ${g.reached} of ${result.bots} bots, fastest ${g.fastest.toFixed(1)} s`);
      else say(`${paint('warning', 'goal')}  "${g.label}" was never reached. It may be impossible, or just hard for bots`);
    }
    result.bugs.forEach((bug, i) => {
      const { ticks, tape } = bug.replay;
      say(`${paint('error', 'BUG')}   ${explain(bug)}`);
      say(`      ${bug.bots} of ${result.bots} bots hit it. Shortest replay: ${(ticks / program.rate).toFixed(2)} s`);
      const steps = tape.slice(0, 8).map(([held, n]) => `${held ? `hold ${held.replaceAll('+', ' + ')}` : 'wait'} ${n} tick${n === 1 ? '' : 's'}`);
      say(`      ${steps.join(', then ')}${tape.length > 8 ? `, and ${tape.length - 8} more steps` : ''}`);
      if (saved[i]) say(`      Saved to ${saved[i]}`);
    });
    if (!result.bugs.length) say(`${paint('good', 'ok')}    no broken rules found`);
    return result.bugs.length ? 1 : 0;
  },

  replay([file, tapeFile], options) {
    const { ok, diagnostics, program } = load(file, options);
    if (!ok) {
      if (options.json) report({ ok, diagnostics });
      return 1;
    }
    if (!tapeFile) throw new UsageError('which replay? For example: koalistic replay game.koala bug.replay.json');
    let result;
    try {
      result = replay(program, JSON.parse(readText(tapeFile)));
    } catch (e) {
      if (e instanceof UsageError) throw e;
      throw new UsageError(e instanceof SyntaxError ? `${tapeFile} is not a replay file` : e.message);
    }
    if (options.json) report(result);
    else if (result.status === 'fixed') say(`${paint('good', 'fixed')}  the whole replay runs without a problem`);
    else {
      const word = result.status === 'reproduced' ? 'reproduced exactly' : 'still broken, but not in the same way';
      say(`${paint('error', word)}: ${explain(result.problem, result.seconds)} (tick ${result.tick})`);
      if (!result.sameGame) say('The game has changed since this replay was saved.');
    }
    return result.status === 'fixed' ? 0 : 1;
  },
};

function save(bug, folder) {
  if (!folder) return null;
  mkdirSync(folder, { recursive: true });
  const base = bug.label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'bug';
  const file = join(folder, `${base}.replay.json`);
  writeFileSync(file, `${JSON.stringify(bug.replay, null, 2)}\n`);
  return file;
}

function main(argv) {
  const [command, ...rest] = argv;
  if (!command || command === 'help' || command === '--help' || command === '-h') return process.stdout.write(HELP), 0;
  if (command === '--version' || command === '-v') {
    return say(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version), 0;
  }
  if (!Object.hasOwn(commands, command)) throw new UsageError(`I don't know the command "${command}". Try: koalistic help`);
  const { files, options } = readArgs(rest);
  return commands[command](files, options);
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (e) {
  if (!(e instanceof UsageError || e instanceof RangeError)) throw e;
  process.stderr.write(`koalistic: ${e.message}\n`);
  process.exitCode = 2;
}
