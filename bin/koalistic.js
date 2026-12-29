#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { compile, explain, formatDiagnostic, replay } from '../src/index.js';

const HELP = `Koalistic: a language and engine for 2D and 3D games, for people and AI agents.

Usage: koalistic <command> <file.koala> [options]

Make
  koalistic new <file.koala>              start a 3D game (--2d for a flat one)
  koalistic play <file.koala>             play it, on this computer or a phone nearby
  koalistic build <file.koala> [out.html] pack it into one web page
  koalistic film <file.koala> [out.mp4]   make a film of it, with sound, for a trailer

Check
  koalistic check <file.koala>            find mistakes without running the game
  koalistic fix <file.koala>              apply the suggested fixes
  koalistic test <file.koala>             check, then run the playtests
  koalistic explore <file.koala>          let bots hunt for bugs
  koalistic replay <file.koala> <replay>  play a saved bug again

See and hear, without a screen or speakers
  koalistic run <file.koala>              play a script and print values
  koalistic look <file.koala> [out.png]   take a photograph
  koalistic listen <file.koala> <sound> [out.wav]

Learn from the real world
  koalistic survey <heights.tif> [out.land] pack real land for survey() (--cell 10 --credit "who")
  koalistic fit <file.koala>              find the values that match a measurement (--write saves them)

For AI agents
  koalistic guide [topic]                 the whole language in one page
  koalistic mcp                           run as a tool server (Model Context Protocol)

Options
  --json            print the result as JSON
  --ship            treat unit mistakes as errors, even in a sketch
  --inputs <json>   what the player does: '[{"for":1,"move":[0,1]},{"for":0.1,"jump":true}]'
  --at <s>          when to take the photograph      (look), or start the film (film)
  --size <w>x<h>    how big, such as 1280x720        (look, film)
  --samples <n>     light paths per pixel            (look)
  --eye <x,y,z> --target <x,y,z>                     (look)
  --watch <a,b>     values to print                  (run)
  --time <s>        seconds to play                  (run, explore, film)
  --fps <n>         pictures a second. Default 30    (film)
  --title <text>    words over the first seconds     (film)
  --bots <n>        how many bots to use             (explore)
  --seed <n>        start from another seed
  --save <dir>      save a replay of each bug        (explore)
  --port <n>        default 8000                     (play)
  --relay <url>     where online games meet          (build)
  --cell <m>        metres between heights           (survey)
  --credit <text>   who measured the land            (survey)

Exit codes: 0 all good, 1 a problem in the game, 2 a problem with the command.

Docs: https://davidsandyofficial.github.io/koalistic/
`;

const STARTER_2D = `game "My Game" sketch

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
const STARTER = `game "My Game" ship
rate 60 Hz
input { jump, move: stick }

state { knocked = 0 }

body Floor { shape = ground(); material = grass; fixed = true }

body Ball {
  shape = sphere(0.4 m)
  material = rubber
  position = vec3(0 m, 0.4 m, 6 m)
}

body Pin[10] {
  shape = capsule(0.12 m, 0.9 m)
  material = oak
  position = vec3((mod(index, 5) - 2) * 0.7 m, 0.45 m, floor(index / 5) * -0.8 m)
}

tick {
  push(Ball, vec3(move.x, 0, -move.y) * Ball.mass * 14 m/s^2)
  if jump.pressed and grounded(Ball) { kick(Ball, vec3(0, 5, 0) * Ball.mass * 1 m/s) }
  knocked = count p in Pin: dot(upward(p.facing), vec3(0, 1, 0)) < 0.7
}

view {
  camera(Ball.position + vec3(0 m, 2.5 m, 6 m), Ball.position)
  sun(35 deg, 210 deg)
  clouds(0.4)
}

hud {
  stat("Down", knocked)
  if knocked == 10 { message("Strike!") }
}

always "the ball stays on the ground" { Ball.position.y > 0.2 m }
goal "knock one down" { knocked >= 1 }

playtest "rolling forward hits the pins" {
  hold move = vec2(0, 1) for 2 s
  expect knocked >= 1 within 2 s
}
`;

class UsageError extends Error {}

const colour = process.stderr.isTTY && !process.env.NO_COLOR;
const paint = (kind, text) => (colour ? `\u001b[${{ error: 31, warning: 33, good: 32, bold: 1 }[kind]}m${text}\u001b[0m` : text);
const say = (text) => process.stdout.write(`${text}\n`);
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

function readArgs(argv) {
  const files = [];
  const options = {};
  const numeric = { '--bots': 'bots', '--time': 'seconds', '--seed': 'seed', '--at': 'at', '--samples': 'samples', '--port': 'port', '--player': 'player', '--cell': 'cell', '--fps': 'fps' };
  const worded = { '--save': 'save', '--watch': 'watch', '--inputs': 'inputs', '--size': 'size', '--eye': 'eye', '--target': 'target', '--relay': 'relay', '--root': 'root', '--credit': 'credit', '--title': 'title', '--quality': 'quality' };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (['--ship', '--json', '--2d', '--write'].includes(arg)) options[arg.slice(2)] = true;
    else if (numeric[arg]) {
      const value = Number(argv[++i]);
      if (argv[i] === undefined || Number.isNaN(value)) throw new UsageError(`${arg} needs a number`);
      options[numeric[arg]] = value;
    } else if (worded[arg]) {
      if (argv[++i] === undefined) throw new UsageError(arg === '--save' ? '--save needs a folder' : `${arg} needs a value`);
      options[worded[arg]] = argv[i];
    } else if (arg.startsWith('--')) throw new UsageError(`I don't know the option ${arg}`);
    else files.push(arg);
  }
  if (options.inputs !== undefined) {
    try {
      options.inputs = JSON.parse(options.inputs);
    } catch {
      throw new UsageError('--inputs has to be JSON, such as \'[{"for": 1, "jump": true}]\'');
    }
  }
  if (options.watch !== undefined) options.watch = options.watch.split(',').map((s) => s.trim());
  for (const k of ['eye', 'target']) {
    if (options[k] === undefined) continue;
    options[k] = options[k].split(',').map(Number);
    if (options[k].length !== 3 || options[k].some((v) => !Number.isFinite(v))) throw new UsageError(`--${k} needs three numbers, such as 0,2,8`);
  }
  if (options.size !== undefined) {
    const m = /^(\d+)x(\d+)$/.exec(options.size);
    if (!m) throw new UsageError('--size needs a width and height, such as 1280x720');
    [options.width, options.height] = [Number(m[1]), Number(m[2])];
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

const agent = () => import('../src/agent.js');

/** Compiles a file, prints its diagnostics and loads its models. */
async function load(file, options) {
  const source = readText(file);
  const first = compile(source, options.ship ? { mode: 'ship' } : {});
  if (!options.json) {
    for (const d of first.diagnostics) process.stderr.write(`${formatDiagnostic(d, source, basename(file), paint)}\n\n`);
  }
  if (!first.program?.files.length) return { ...first, source, models: new Map() };
  const { open } = await agent();
  return { ...open(source, { folder: dirname(file), ship: options.ship }), source };
}

const report = (value) => say(JSON.stringify(value, null, 2));
const stop = ({ ok, diagnostics }, options) => {
  if (options.json) report({ ok, diagnostics });
  return 1;
};

const commands = {
  new([file], options) {
    if (!file) throw new UsageError('what should it be called? For example: koalistic new game.koala');
    try {
      writeFileSync(file, options['2d'] ? STARTER_2D : STARTER, { flag: 'wx' });
    } catch (e) {
      throw new UsageError(e.code === 'EEXIST' ? `${file} already exists, so I left it alone` : `I can't write ${file} (${e.code})`);
    }
    say(`Made ${file}. Next: koalistic play ${file}`);
    return 0;
  },

  async check([file], options) {
    const { ok, diagnostics, program } = await load(file, options);
    if (options.json) report({ ok, diagnostics });
    else if (ok) say(`${paint('good', 'ok')}  ${program.name} has no errors`);
    return ok ? 0 : 1;
  },

  async fix([file], options) {
    const source = readText(file);
    const { repair } = await agent();
    const fixed = repair(source);
    if (fixed.used) writeFileSync(file, fixed.source);
    const left = fixed.diagnostics.filter((d) => d.severity === 'error').length;
    if (options.json) report({ used: fixed.used, diagnostics: fixed.diagnostics });
    else {
      for (const d of fixed.diagnostics) process.stderr.write(`${formatDiagnostic(d, fixed.source, basename(file), paint)}\n\n`);
      say(`${fixed.used ? `Fixed ${fixed.used} thing${fixed.used === 1 ? '' : 's'} in ${file}` : 'Nothing to fix by itself'}${left ? `. ${left} left to do by hand` : ''}`);
    }
    return left ? 1 : 0;
  },

  async test([file], options) {
    const game = await load(file, options);
    if (!game.ok) {
      if (options.json) report({ ok: false, diagnostics: game.diagnostics, playtests: [] });
      return 1;
    }
    const { runPlaytests } = await import('../src/index.js');
    const playtests = runPlaytests(game.program, { ...options, models: game.models });
    const passed = playtests.filter((t) => t.ok).length;
    if (options.json) report({ ok: passed === playtests.length, diagnostics: game.diagnostics, playtests });
    else {
      for (const t of playtests) say(t.ok ? `${paint('good', 'pass')}  ${t.label}` : `${paint('error', 'FAIL')}  ${t.label}: ${t.message}${t.line ? ` (line ${t.line})` : ''}`);
      say(playtests.length ? `${passed} of ${playtests.length} playtests passed` : `${game.program.name} compiles, but has no playtests yet`);
    }
    return passed === playtests.length ? 0 : 1;
  },

  async explore([file], options) {
    const game = await load(file, options);
    if (!game.ok) return stop(game, options);
    const { program, models } = game;
    const { explore } = await import('../src/index.js');
    const start = performance.now();
    const result = explore(program, { ...options, models });
    const took = (performance.now() - start) / 1000;
    const saved = result.bugs.map((bug) => save(bug, options.save));
    if (options.json) {
      report({ ok: result.bugs.length === 0, ...result });
      return result.bugs.length ? 1 : 0;
    }
    const minutes = result.ticks / program.rate / 60;
    say(`${result.bots} bots played ${minutes >= 60 ? `${(minutes / 60).toFixed(1)} hours` : `${minutes.toFixed(1)} minutes`} of ${program.name} in ${took < 1 ? `${Math.max(1, Math.round(took * 1000))} ms` : `${took.toFixed(1)} s`}`);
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

  async replay([file, tapeFile], options) {
    const game = await load(file, options);
    if (!game.ok) return stop(game, options);
    if (!tapeFile) throw new UsageError('which replay? For example: koalistic replay game.koala bug.replay.json');
    let result;
    try {
      result = replay(game.program, JSON.parse(readText(tapeFile)), { models: game.models });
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

  async run([file], options) {
    const game = await load(file, options);
    if (!game.ok) return stop(game, options);
    const { run } = await agent();
    const result = run(game, options);
    delete result.sim;
    if (options.json) report(result);
    else {
      const names = Object.keys(result.rows[0]);
      const cell = (v) => (Array.isArray(v) ? v.map((n) => n.toFixed(2)).join(' ') : String(v));
      const wide = names.map((n) => Math.max(n.length, ...result.rows.map((r) => cell(r[n]).length)));
      const row = (list) => list.map((v, i) => v.padEnd(wide[i])).join('  ').trimEnd();
      say(row(names));
      for (const r of result.rows) say(row(names.map((n) => cell(r[n]))));
      if (result.problem) say(`${paint('error', 'PROBLEM')}  ${result.problem}`);
    }
    return result.problem ? 1 : 0;
  },

  async look([file, out = 'look.png'], options) {
    const game = await load(file, options);
    if (!game.ok) return stop(game, options);
    const { look } = await agent();
    const end = (options.inputs ?? []).reduce((s, i) => s + (i?.for ?? 0), 0);
    const { png, ...about } = await look(game, { ...options, at: options.at ?? (end || 0.5) });
    writeFileSync(out, png);
    if (options.json) report({ out, ...about });
    else say(`${paint('good', 'ok')}  ${out} shows ${game.program.name} at ${about.time} s`);
    return about.problem ? 1 : 0;
  },

  async film([file, out = 'film.mp4'], options) {
    const game = await load(file, options);
    if (!game.ok) return stop(game, options);
    const { film } = await import('../src/shoot.js');
    let shown = '';
    const say_ = (text) => {
      if (options.json || !process.stderr.isTTY || text === shown) return;
      shown = text;
      process.stderr.write(`\r\u001b[K${text}`);
    };
    const made = await film(file, game, { ...options, from: options.at, title: options.title ?? game.program.name }, {
      note: (n) => say_(n.words ?? ''),
      ask: (address) => say(`I couldn't find Chrome, Edge or Chromium. Open this page in any new browser to make the film:\n\n  ${address}\n`),
    });
    say_('');
    writeFileSync(out, made.bytes);
    if (options.json) report({ out, bytes: made.bytes.length, seconds: made.seconds, pictures: made.pictures, codecs: made.codecs });
    else say(`${paint('good', 'ok')}  ${out}: ${made.seconds.toFixed(1)} s, ${made.pictures} pictures, ${(made.bytes.length / 1e6).toFixed(1)} MB${made.codecs?.length > 1 ? '' : ', without sound'}`);
    return 0;
  },

  async listen([file, name, out], options) {
    const game = await load(file, options);
    if (!game.ok) return stop(game, options);
    if (!name) throw new UsageError('which sound? For example: koalistic listen game.koala Ping, or oak@0.5 for a knock on half a metre of oak');
    const { listen } = await agent();
    const { wav, ...about } = listen(game, name);
    const to = out ?? `${name.replace(/[^\w.-]/g, '_')}.wav`;
    writeFileSync(to, wav);
    if (options.json) report({ out: to, ...about });
    else say(`${paint('good', 'ok')}  ${to}: ${about.seconds} s long, main pitch ${about.pitch} Hz`);
    return 0;
  },

  async build([file, out], options) {
    const game = await load(file, options);
    if (!game.ok) return stop(game, options);
    const { buildPage } = await import('../src/build.js');
    const to = out ?? file.replace(/\.koala$/, '') + '.html';
    const page = buildPage(game.program, { folder: dirname(file), relay: options.relay });
    writeFileSync(to, page);
    if (options.json) report({ out: to, bytes: page.length });
    else say(`${paint('good', 'ok')}  ${to} (${Math.round(page.length / 1024)} KB) has everything in it. Open it, send it, or put it on any website`);
    return 0;
  },

  async play([file], options) {
    readText(file);
    const { serve } = await import('../src/serve.js');
    let server;
    try {
      server = await serve(file, { port: options.port ?? 8000 });
    } catch (e) {
      if (e.code !== 'EADDRINUSE') throw e;
      if (options.port) throw new UsageError(`something else is using port ${options.port}`);
      server = await serve(file, { port: 0 });
    }
    say(`Playing ${basename(file)}. It reloads when you save the file.\n\n  This computer:  ${server.here}`);
    for (const a of server.near) say(`  Phone nearby:   ${a}`);
    say('\nPress Ctrl+C to stop.');
    return new Promise(() => {});
  },

  async fit([file], options) {
    const game = await load(file, options);
    if (!game.ok) return stop(game, options);
    const { fit, readTable, writeValues } = await import('../src/fit.js');
    const tables = new Map();
    for (const m of game.program.matches) {
      try {
        tables.set(m.file, readTable(readText(join(dirname(file), m.file))));
      } catch (e) {
        throw e instanceof UsageError ? e : new UsageError(`${m.file}: ${e.message}`);
      }
    }
    let result;
    try {
      result = fit(game.source, tables, { models: game.models });
    } catch (e) {
      throw new UsageError(e.message);
    }
    if (options.write) writeFileSync(file, writeValues(game.source, game.program, result.values));
    if (options.json) report(result);
    else {
      say(`Tried ${result.tries} versions of ${game.program.name}. It was ${(result.before * 100).toFixed(1)}% off, and now it is ${(result.after * 100).toFixed(1)}% off.`);
      for (const t of game.program.tunes) say(`  ${t.name} = ${Number((result.values[t.name] / t.scale).toPrecision(5))}${t.unit ? ` ${t.unit}` : ''}`);
      say(options.write ? `Saved in ${file}` : 'Add --write to save these in the file.');
    }
    return 0;
  },

  async survey([file, out], options) {
    if (!file) throw new UsageError('which file has the heights? For example: koalistic survey valley.tif --credit "LINZ, CC BY 4.0"');
    const { evenOut, readHeights } = await import('../src/survey.js');
    const { writeLand } = await import('../src/land.js');
    let bytes;
    try {
      bytes = readFileSync(file);
    } catch (e) {
      throw new UsageError(`I can't read ${file} (${e.code})`);
    }
    let land;
    try {
      land = evenOut(readHeights(bytes, basename(file)), { cell: options.cell });
    } catch (e) {
      throw new UsageError(`${file}: ${e.message}`);
    }
    const to = out ?? `${basename(file).replace(/\.\w+$/, '').toLowerCase().replace(/[^a-z0-9_-]+/g, '-')}.land`;
    const packed = await writeLand({ ...land, credit: options.credit ?? '' });
    writeFileSync(to, packed);
    let [low, high] = [Infinity, -Infinity];
    for (const h of land.heights) [low, high] = [Math.min(low, h), Math.max(high, h)];
    const about = { out: to, across: Math.round((land.cols - 1) * land.cell), down: Math.round((land.rows - 1) * land.cell), cell: Number(land.cell.toFixed(2)), low: Math.round(low), high: Math.round(high), bytes: packed.length };
    if (options.json) report(about);
    else {
      say(`Made ${to}: ${about.across} m by ${about.down} m, a height every ${about.cell} m, from ${about.low} m to ${about.high} m up, ${Math.round(packed.length / 1024)} KB`);
      say(`Use it with: fn hills(x: m, z: m) -> m { return survey("${basename(to)}", x, z) }`);
      if (!options.credit) say('Most open land data asks for credit. Add it with --credit "who measured it".');
    }
    return 0;
  },

  async guide([topic]) {
    const { fullGuide, guide, topics } = await import('../src/guide.js');
    if (!topic) return say(fullGuide(version)), 0;
    const found = guide(topic);
    if (!found) throw new UsageError(`there is no topic called "${topic}". Try ${topics.map((t) => t.name).join(', ')}`);
    return say(found), 0;
  },

  async mcp(_, options) {
    const { serveTools } = await import('../src/mcp.js');
    await serveTools({ root: options.root ?? process.cwd(), version });
    return 0;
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

async function main(argv) {
  const [command, ...rest] = argv;
  if (!command || command === 'help' || command === '--help' || command === '-h') return process.stdout.write(HELP), 0;
  if (command === '--version' || command === '-v') return say(version), 0;
  if (!Object.hasOwn(commands, command)) throw new UsageError(`I don't know the command "${command}". Try: koalistic help`);
  const { files, options } = readArgs(rest);
  return commands[command](files, options);
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (e) {
  if (!(e instanceof UsageError || e instanceof RangeError || e.constructor.name === 'Refusal')) throw e;
  process.stderr.write(`koalistic: ${e.message}\n`);
  process.exitCode = 2;
}
