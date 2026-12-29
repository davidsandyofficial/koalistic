// A tool server for AI agents (Model Context Protocol) over standard input and output. It
// speaks the 2026-07-28 revision, where every request stands alone, and the older ones that
// begin with a handshake. It only reads and writes inside the folder it was started in.

import { mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { Refusal, hunt, listen, look, open, repair, report, run, test } from './agent.js';
import { buildPage } from './build.js';
import { fullGuide, guide, topics } from './guide.js';
import { explain } from './index.js';
import { film } from './shoot.js';

const MODERN = ['2026-07-28'];
const LEGACY = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const HOUR = 3600000;

const text = (type, description, more = {}) => ({ type, description, ...more });
const GAME = {
  file: text('string', 'Path of a .koala file, inside the folder the server was started in'),
  source: text('string', 'The game\'s source code, instead of a file'),
};
const SCRIPT = {
  inputs: { type: 'array', description: 'What the player does, step by step. Each step holds inputs for some seconds: [{"for": 1, "move": [0, 1]}, {"for": 0.1, "jump": true}, {"for": 2}]. For several players: {"for": 1, "players": [{"fire": true}, {}]}', items: { type: 'object' } },
  seed: text('integer', 'Which random numbers to use. Default 1'),
};
const tool = (name, title, description, properties, required = [], annotations = { readOnlyHint: true }) => ({
  name, title, description, inputSchema: { type: 'object', properties, required, additionalProperties: false }, annotations: { openWorldHint: false, ...annotations },
});

/** Ready-made requests that people can pick in their agent. */
export const PROMPTS = [
  { name: 'make_a_game', title: 'Make a game', description: 'From an idea to a finished game, with a check after every step', arguments: [{ name: 'idea', description: 'What the game is about', required: true }], write: ({ idea }) => `Make this game with Koalistic: ${idea}\n\nCall the guide tool first. Then work through these steps.\n\n${guide('studio')}` },
  { name: 'change_a_game', title: 'Change a game', description: 'Changes one thing, and shows that everything else still works', arguments: [{ name: 'file', description: 'The .koala file', required: true }, { name: 'change', description: 'What should be different', required: true }], write: ({ file, change }) => `Change the Koalistic game ${file}: ${change}\n\nBefore you change anything, use test and run, and keep what they say. Make the change, check it, and use test, explore and look. If something that worked before has stopped working, put it right or go back. Finish by saying what changed and what you couldn't check.` },
  { name: 'make_a_trailer', title: 'Make a trailer', description: 'Finds the best moments of a game and films them', arguments: [{ name: 'file', description: 'The .koala file', required: true }], write: ({ file }) => `Make a trailer of the Koalistic game ${file}. Use run and look with different scripts to find its ten best seconds, then film them. Look at the pictures of several moments before you hand it over.\n\n${guide('film')}` },
];

export const TOOLS = [
  tool('guide', 'Read the language guide', `How to write Koalistic. Call it first: without a topic you get the whole language in one page. Topics: ${topics.map((t) => t.name).join(', ')}.`, { topic: text('string', 'One part of the guide', { enum: topics.map((t) => t.name) }) }),
  tool('check', 'Check a game', 'Finds mistakes without running the game: syntax, names, units, and things used where they can\'t be. Each one has a line, a reason and usually the fix.', { ...GAME, ship: text('boolean', 'Treat unit mistakes as errors even in a sketch') }),
  tool('fix', 'Fix simple mistakes', 'Applies the suggested edits for missing units, typos and the like. Returns the new source; with a file it also saves it.', GAME, [], { readOnlyHint: false, destructiveHint: false, idempotentHint: true }),
  tool('run', 'Play a script and watch values', 'Plays the game with scripted inputs and reports values over time, what broke, which goals were reached and which sounds played. The same script always gives the same result.', { ...GAME, ...SCRIPT, seconds: text('number', 'Play for at least this long'), watch: { type: 'array', items: { type: 'string' }, description: 'Values to report, such as score, Crate[2].position or Car.velocity.y. Leave out for a sensible choice' }, samples: text('integer', 'How many rows to report. Default 10') }),
  tool('look', 'Take a photograph of the game', 'Shows the game as a picture after playing a script. 3D games are ray traced, so light, shadows and materials are right. Use it often: it shows a camera pointing the wrong way or a thing in the wrong place at once.', { ...GAME, ...SCRIPT, at: text('number', 'Take the picture at this many seconds. Default 0.5, or the end of the script'), width: text('integer', 'Default 640'), height: text('integer', 'Default 360'), samples: text('integer', 'Light paths per pixel. 16 is quick, 100 is clean'), eye: { type: 'array', items: { type: 'number' }, description: 'Stand here instead of at the game\'s own camera: [x, y, z] in metres' }, target: { type: 'array', items: { type: 'number' }, description: 'Look at this point, together with eye' }, player: text('integer', 'Whose screen, counted from 0') }),
  tool('listen', 'Hear a sound', 'Renders a sound or music from the game, or a knock on a material such as oak@0.5 (half a metre big), and describes its length, pitch and loudness.', { ...GAME, name: text('string', 'Name of the sound') }, ['name']),
  tool('test', 'Run the playtests', 'Runs every playtest in the game.', GAME),
  tool('explore', 'Send in bots', 'Bots play the game, try to break its always rules and try to reach its goals. Each bug comes with the shortest inputs that cause it.', { ...GAME, bots: text('integer', 'How many bots. Default 30 for 3D and 200 for 2D'), seconds: text('number', 'How long each one plays') }),
  tool('film', 'Film the game', 'Makes an MP4 video with sound from a script, for a trailer. Needs Chrome, Edge or Chromium on this computer. Slower than real time: a few seconds of a small film take about a minute without a graphics card.', { file: GAME.file, out: text('string', 'Where to write it, such as trailer.mp4'), ...SCRIPT, at: text('number', 'Start the film this many seconds into the script. Default 0'), seconds: text('number', 'How long the film is, up to 180. Default: the rest of the script'), width: text('integer', 'Default 1280'), height: text('integer', 'Default 720. Use 720 x 1280 for phones'), fps: text('integer', '24, 25, 30, 50 or 60. Default 30'), title: text('string', 'Words over the first seconds. Default: the name of the game. Give "" for none') }, ['file', 'out'], { readOnlyHint: false, destructiveHint: true, idempotentHint: true }),
  tool('build', 'Pack a game into one web page', 'Writes one HTML file with the game and its engine, ready to open, send or host.', { file: GAME.file, out: text('string', 'Where to write it, such as game.html') }, ['file', 'out'], { readOnlyHint: false, destructiveHint: true, idempotentHint: true }),
];

/** Checks arguments against a tool's schema, so that mistakes come back as advice. */
function checkArguments({ inputSchema: { properties, required } }, args) {
  if (args === null || typeof args !== 'object' || Array.isArray(args)) throw new Refusal('arguments has to be an object');
  for (const r of required) if (args[r] === undefined) throw new Refusal(`"${r}" is missing`);
  for (const [k, v] of Object.entries(args)) {
    const p = properties[k];
    if (!p) throw new Refusal(`I don't know "${k}". This tool takes ${Object.keys(properties).join(', ')}`);
    const right = { string: typeof v === 'string', number: Number.isFinite(v), integer: Number.isInteger(v), boolean: typeof v === 'boolean', array: Array.isArray(v) }[p.type];
    if (!right) throw new Refusal(`"${k}" has to be ${p.type === 'array' ? 'a list' : `a ${p.type}`}`);
    if (p.enum && !p.enum.includes(v)) throw new Refusal(`"${k}" has to be one of ${p.enum.join(', ')}`);
  }
}

export function createServer({ root, version }) {
  const base = realpathSync(root);
  const inside = (name) => {
    const path = resolve(base, name);
    const from = relative(base, path);
    if (from.startsWith('..') || isAbsolute(from)) throw new Refusal(`${name} is outside the folder this server works in`);
    return path;
  };
  const load = (args) => {
    if ((args.file === undefined) === (args.source === undefined)) throw new Refusal('give either file or source');
    if (args.source !== undefined) return { source: args.source, folder: base, name: 'game.koala' };
    const path = inside(args.file);
    try {
      if (statSync(path).size > 4e6) throw new Refusal(`${args.file} is too big to be a game`);
      // A link inside the folder must not lead out of it.
      if (relative(base, realpathSync(path)).startsWith('..')) throw new Refusal(`${args.file} is outside the folder this server works in`);
      return { source: readFileSync(path, 'utf8'), folder: dirname(path), name: args.file, path };
    } catch (e) {
      throw e instanceof Refusal ? e : new Refusal(`I can't read ${args.file} (${e.code})`);
    }
  };
  const ready = (args, options = {}) => {
    const from = load(args);
    const game = open(from.source, { folder: from.folder, ...options });
    if (!game.program) throw new Refusal(`the game has mistakes, so it can't run yet:\n\n${report(game.diagnostics, from.source, from.name)}`);
    return { ...game, from };
  };
  const say = (value, structured) => ({ content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 1) }], ...(structured === undefined ? {} : { structuredContent: structured }) });

  const doing = {
    guide: ({ topic }) => say(topic ? guide(topic) : fullGuide(version)),
    check(args) {
      const { source, folder, name } = load(args);
      const { ok, diagnostics } = open(source, { folder, ship: args.ship });
      return say(diagnostics.length ? `${ok ? 'It runs, with warnings.' : 'It has mistakes.'}\n\n${report(diagnostics, source, name)}` : 'No mistakes.', { ok, diagnostics });
    },
    fix(args) {
      const { source, path, name } = load(args);
      const fixed = repair(source);
      if (path && fixed.used) writeFileSync(path, fixed.source);
      const rest = fixed.diagnostics.length ? `Still to do by hand:\n\n${report(fixed.diagnostics, fixed.source, name)}` : 'No mistakes left.';
      return say(`Applied ${fixed.used} edit${fixed.used === 1 ? '' : 's'}${path && fixed.used ? ` and saved ${name}` : ''}. ${rest}${path ? '' : `\n\n${fixed.source}`}`, { used: fixed.used, diagnostics: fixed.diagnostics, ...(path ? {} : { source: fixed.source }) });
    },
    run(args) {
      const result = run(ready(args), args);
      delete result.sim;
      return say(result, result);
    },
    async look(args) {
      if ((args.width ?? 0) * (args.height ?? 0) * (args.samples ?? 16) > 1.5e8) throw new Refusal('that picture would take too long. Use a smaller size or fewer samples');
      const end = (args.inputs ?? []).reduce((s, i) => s + (i?.for ?? 0), 0);
      const { png, ...about } = await look(ready(args), { ...args, at: args.at ?? (end || 0.5) });
      return { content: [{ type: 'image', data: png.toString('base64'), mimeType: 'image/png' }, { type: 'text', text: JSON.stringify(about) }] };
    },
    listen(args) {
      const { wav, ...about } = listen(ready(args), args.name);
      return { content: [{ type: 'audio', data: Buffer.from(wav).toString('base64'), mimeType: 'audio/wav' }, { type: 'text', text: JSON.stringify(about) }], structuredContent: about };
    },
    test(args) {
      const results = test(ready(args));
      return say(results.length ? results.map((t) => `${t.ok ? 'pass' : 'FAIL'}  ${t.label}${t.ok ? '' : `: ${t.message}${t.line ? ` (line ${t.line})` : ''}`}`).join('\n') : 'There are no playtests yet.', { playtests: results });
    },
    explore(args) {
      const game = ready(args);
      const found = hunt(game, { bots: args.bots, seconds: args.seconds });
      const lines = [
        `${found.bots} bots played ${(found.ticks / game.program.rate / 60).toFixed(1)} minutes.`,
        ...found.bugs.map((b) => `BUG: ${explain(b)}. ${b.bots} bots hit it. Shortest way there: ${b.replay.tape.slice(0, 12).map(([held, n]) => `${held || 'nothing'} for ${n} tick${n === 1 ? '' : 's'}`).join(', ')}`),
        ...found.goals.map((g) => (g.reached ? `goal "${g.label}": reached by ${g.reached} bots, fastest ${g.fastest.toFixed(1)} s` : `goal "${g.label}": never reached. It may be impossible, or just hard for bots`)),
        found.bugs.length ? '' : 'No broken rules.',
      ];
      return say(lines.filter(Boolean).join('\n'), { bugs: found.bugs, goals: found.goals });
    },
    async film(args) {
      const game = ready({ file: args.file });
      const out = inside(args.out);
      if (!/\.mp4$/i.test(out)) throw new Refusal('out has to end in .mp4');
      const made = await film(game.from.path, game, { inputs: args.inputs, seed: args.seed, from: args.at ?? 0, seconds: args.seconds, width: args.width ?? 1280, height: args.height ?? 720, fps: args.fps ?? 30, title: args.title });
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, made.bytes);
      const about = { out: args.out, bytes: made.bytes.length, seconds: made.seconds, pictures: made.pictures, sound: made.codecs?.length > 1 };
      return say(`Wrote ${args.out}: ${made.seconds} s, ${made.pictures} pictures, ${about.sound ? 'with' : 'without'} sound.`, about);
    },
    build(args) {
      const { program, from } = ready({ file: args.file });
      const out = inside(args.out);
      if (!/\.html?$/i.test(out)) throw new Refusal('out has to end in .html');
      const page = buildPage(program, { folder: from.folder });
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, page);
      return say(`Wrote ${args.out} (${Math.round(page.length / 1024)} KB).`, { out: args.out, bytes: page.length });
    },
  };

  const about = { name: 'koalistic', title: 'Koalistic', version, websiteUrl: 'https://davidsandyofficial.github.io/koalistic/' };
  const instructions = 'Koalistic is a small language for making 2D and 3D games. Call guide first. Then write a .koala file, check it, run it with scripted inputs, look at it, and send in the bots with explore.';
  let legacy = null;

  /** Answers one message, or returns null when it needs no answer. */
  async function answer(m) {
    if (m === null || typeof m !== 'object' || Array.isArray(m) || m.jsonrpc !== '2.0' || typeof m.method !== 'string') return { jsonrpc: '2.0', id: m?.id ?? null, error: { code: -32600, message: 'Invalid request' } };
    const { id, method, params = {} } = m;
    if (id === undefined) return null; // a notification
    const good = (result) => ({ jsonrpc: '2.0', id, result });
    const bad = (code, message, data) => ({ jsonrpc: '2.0', id, error: { code, message, ...(data ? { data } : {}) } });
    if (method === 'initialize') {
      legacy = LEGACY.includes(params.protocolVersion) ? params.protocolVersion : LEGACY[0];
      return good({ protocolVersion: legacy, capabilities: { tools: {}, prompts: {} }, serverInfo: about, instructions });
    }
    const wanted = params._meta?.['io.modelcontextprotocol/protocolVersion'];
    const modern = wanted !== undefined;
    if (modern && !MODERN.includes(wanted)) return bad(-32022, 'Unsupported protocol version', { supported: [...MODERN, ...LEGACY], requested: wanted });
    const done = (result) => good(modern ? { resultType: 'complete', ...result, _meta: { 'io.modelcontextprotocol/serverInfo': about } } : result);
    const kept = modern ? { ttlMs: HOUR, cacheScope: 'public' } : {};
    if (method === 'server/discover') return modern ? done({ supportedVersions: MODERN, capabilities: { tools: {}, prompts: {} }, instructions, ...kept }) : bad(-32602, 'This request needs _meta with a protocol version');
    if (method === 'ping') return done({});
    if (method === 'tools/list') return done({ tools: TOOLS, ...kept });
    if (method === 'prompts/list') return done({ prompts: PROMPTS.map(({ write, ...p }) => p), ...kept });
    if (method === 'prompts/get') {
      const p = PROMPTS.find((x) => x.name === params.name);
      if (!p) return bad(-32602, `Unknown prompt: ${params.name}`);
      const missing = p.arguments.find((a) => a.required && !params.arguments?.[a.name]);
      if (missing) return bad(-32602, `"${missing.name}" is missing: ${missing.description}`);
      return done({ description: p.description, messages: [{ role: 'user', content: { type: 'text', text: p.write(params.arguments) } }] });
    }
    if (method !== 'tools/call') return bad(-32601, `Method not found: ${method}`);
    const t = TOOLS.find((x) => x.name === params.name);
    if (!t) return bad(-32602, `Unknown tool: ${params.name}`);
    try {
      const args = params.arguments ?? {};
      checkArguments(t, args);
      return done({ ...(await doing[t.name](args)), isError: false });
    } catch (e) {
      // Tool mistakes go back as results, so that the model can read them and try again.
      return done({ content: [{ type: 'text', text: e instanceof Refusal || e instanceof RangeError ? e.message : `Something went wrong inside Koalistic: ${e.message}` }], isError: true });
    }
  }
  return { answer };
}

/** Runs the server until its input ends. Nothing but protocol messages may go to standard output. */
export function serveTools({ root = process.cwd(), version, input = process.stdin, output = process.stdout }) {
  const server = createServer({ root, version });
  const lines = createInterface({ input, crlfDelay: Infinity });
  let turn = Promise.resolve();
  lines.on('line', (line) => {
    if (!line.trim()) return;
    turn = turn.then(async () => {
      let m;
      try {
        m = JSON.parse(line);
      } catch {
        output.write(`${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })}\n`);
        return;
      }
      const reply = await server.answer(m);
      if (reply) output.write(`${JSON.stringify(reply)}\n`);
    });
  });
  return new Promise((done) => lines.on('close', () => turn.then(done)));
}
