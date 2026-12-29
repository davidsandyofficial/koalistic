// What an AI agent can do with a game, without a screen, speakers or hands. The command line
// and the tool server both use these, so they always agree.

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { applyEdits, compile, createSim, emptyFrame, explain, explore, formatDiagnostic, packFrame, runPlaytests } from './index.js';
import { readModel } from './glb.js';
import { missingPictures, photograph } from './photo.js';
import { createPicture } from './picture2d.js';
import { inflateSync } from 'node:zlib';
import { addSurvey, landFrom, splitLand } from './land.js';
import { encodePng } from './png.js';
import { missingMoves } from './scene.js';
import { RATE, describeSound, renderMusic, renderSound, strike, wav } from './synth.js';
import { addTable } from './tables.js';
import { materialFinder } from './world.js';

export class Refusal extends Error {}
const LONGEST = 600; // seconds of game time in one run

/** Compiles, and loads any models from the game's folder. */
export function open(source, { folder = '.', ship = false, tuned } = {}) {
  const result = compile(source, { ...(ship ? { mode: 'ship' } : {}), tuned });
  const models = new Map();
  if (result.program) {
    for (const f of result.program.files.filter((n) => /\.(glb|land|csv)$/i.test(n))) {
      const path = join(folder, f);
      if (!existsSync(path)) throw new Refusal(`the game uses ${f}, but there is no such file in ${folder}`);
      if (/\.csv$/i.test(f)) addTable(f, readFileSync(path, 'utf8'));
      else if (/\.glb$/i.test(f)) models.set(f, readModel(readFileSync(path)));
      else {
        const { head, body } = splitLand(readFileSync(path));
        addSurvey(f, landFrom(head, inflateSync(body)));
      }
    }
  }
  return { ...result, models };
}
export const folderOf = (file) => dirname(file);

/** Mistakes as text a model can act on. */
export const report = (diagnostics, source, name = 'game.koala') => diagnostics.map((d) => formatDiagnostic(d, source, name)).join('\n\n');

/** Applies the suggested edits again and again until nothing changes or everything is fixed. */
export function repair(source) {
  let text = source;
  let used = 0;
  for (let i = 0; i < 8; i++) {
    const { diagnostics } = compile(text);
    const next = applyEdits(text, diagnostics);
    if (!next.used || next.source === text) break;
    // Keep an edit only if it doesn't make things worse.
    const after = compile(next.source).diagnostics;
    if (after.length > diagnostics.length) break;
    text = next.source;
    used += next.used;
  }
  return { source: text, used, diagnostics: compile(text).diagnostics };
}

/**
 * Turns a script into frames. Each step holds inputs for a while:
 *   [{ "for": 1, "move": [0, 1] }, { "for": 0.1, "jump": true }, { "for": 2 }]
 * For more players: { "for": 1, "players": [{ "fire": true }, {}] }
 */
export function framesOf(program, script = [], least = 0) {
  const frames = [];
  if (!Array.isArray(script)) throw new Refusal('inputs has to be a list of steps, such as [{ "for": 1, "jump": true }]');
  const names = program.controls.map((c) => c.name);
  const check = (inputs, where) => {
    for (const [k, v] of Object.entries(inputs)) {
      const c = program.controls.find((q) => q.name === k);
      if (!c) throw new Refusal(`${where}: the game has no input called "${k}". It has ${names.join(', ') || 'none'}`);
      if (c.kind !== 'button' && !(Array.isArray(v) && v.length === 2 && v.every(Number.isFinite))) throw new Refusal(`${where}: ${k} is a ${c.kind}, so give it two numbers, such as [0, 1]`);
    }
    return inputs;
  };
  script.forEach((step, i) => {
    const where = `step ${i + 1}`;
    const { for: seconds, players, ...inputs } = step ?? {};
    if (!(seconds > 0 && seconds <= LONGEST)) throw new Refusal(`${where} needs "for": how many seconds it lasts, up to ${LONGEST}`);
    if (players !== undefined && !Array.isArray(players)) throw new Refusal(`${where}: players has to be a list`);
    const packed = packFrame(program, players ? players.map((p, k) => check(p ?? {}, `${where}, player ${k}`)) : check(inputs, where));
    for (let t = Math.max(1, Math.round(seconds * program.rate)); t > 0; t--) frames.push(packed);
  });
  const idle = emptyFrame(program);
  while (frames.length < Math.min(LONGEST, least) * program.rate) frames.push(idle);
  if (frames.length > LONGEST * program.rate) throw new Refusal(`that is more than ${LONGEST} seconds in all`);
  return frames;
}

const tidy = (v) => (typeof v === 'number' ? Number(v.toPrecision(5)) : Array.isArray(v) ? v.map(tidy) : v);
/** What is worth watching when nobody says: state, and where single bodies are. */
const usual = (program, sim) => [
  ...Object.keys(sim.state).filter((k) => k[0] === '$' && !(Array.isArray(sim.state[k]) && typeof sim.state[k][0] === 'object')).map((k) => k.slice(1)),
  ...program.bodyGroups.filter((g) => sim.state[`$${g}`].length === 1 && !sim.state[`$${g}`][0].$fixed).flatMap((g) => [`${g}.position`]),
].slice(0, 14);

/** Plays a script and samples values along the way. */
export function run({ program, models }, { inputs = [], seconds = 0, watch, samples = 10, seed = 1 } = {}) {
  const sim = createSim(program, { seed, models });
  const frames = framesOf(program, inputs, seconds || (inputs.length ? 0 : 3));
  const paths = watch?.length ? watch : usual(program, sim);
  for (const p of paths) if (sim.read(p) === undefined) throw new Refusal(`there is nothing called "${p}" to watch. Use names such as score, Crate[2].position or Car.velocity.y`);
  const rows = [];
  const take = () => rows.push({ time: Number(sim.seconds.toFixed(3)), ...Object.fromEntries(paths.map((p) => [p, tidy(sim.read(p))])) });
  const gap = Math.max(1, Math.floor(frames.length / Math.max(1, samples)));
  const sounds = {};
  let knocks = 0;
  let problem = null;
  take();
  for (let i = 0; i < frames.length; i++) {
    sim.stepFrame(frames[i]);
    for (const e of sim.events) if (e.do === 'play') sounds[e.sound] = (sounds[e.sound] ?? 0) + 1;
    knocks += sim.state.world?.memory.knocks.length ?? 0;
    problem = sim.problem();
    if (problem) {
      take();
      break;
    }
    if ((i + 1) % gap === 0 || i === frames.length - 1) if (rows.at(-1).time !== Number(sim.seconds.toFixed(3))) take();
  }
  return {
    sim,
    seconds: sim.seconds,
    rows,
    problem: problem && explain(problem, sim.seconds),
    goals: program.goals.map((g) => ({ label: g.label, reached: g.test(sim.state) })),
    words: program.hud ? sim.words() : null,
    sounds,
    knocks,
  };
}

/** A picture of the game at a moment: a traced photograph in 3D, or the drawing in 2D. */
export async function look(game, { inputs, at, width = 640, height = 360, samples = 16, seed, eye, target, player = 0 } = {}) {
  const { sim, problem } = run(game, { inputs, seconds: at ?? 0.5, seed, samples: 1 });
  const [w, h] = [width, height].map((v) => Math.min(1920, Math.max(32, Math.round(v))));
  const about = { time: Number(sim.seconds.toFixed(2)), words: sim.words(player), problem };
  if (!game.program.view && game.program.draw) {
    const p = createPicture(w, h);
    sim.draw(p, player);
    return { png: encodePng(w, h, p.rgba), ...about, labels: p.labels };
  }
  const scene = sim.scene(player);
  const view = eye && target ? { eye, target } : undefined;
  const png = await photograph(scene, materialFinder(game.program), { width: w, height: h, samples: Math.min(512, Math.max(1, samples)), view, models: game.models });
  return { png, ...about, notes: [...missingMoves(scene, game.models), ...missingPictures(game.models)], camera: scene.camera, tags: scene.tags.map((t) => t.text), bodies: scene.bodies.length };
}

/** A sound from the game as a WAV file, with a description for those who can't hear it. */
export function listen({ program }, name) {
  const find = materialFinder(program);
  if (Object.hasOwn(program.sounds, name)) {
    const { data } = renderSound(program.sounds[name], find);
    return { wav: wav([data]), ...describeSound(data) };
  }
  if (Object.hasOwn(program.music, name)) {
    const { left, right } = renderMusic(program.music[name]);
    return { wav: wav([left, right]), ...describeSound(left), seconds: Number((left.length / RATE).toFixed(2)) };
  }
  const [material, size] = name.split('@');
  const known = find(material);
  if (known.name === material) {
    const data = strike(known, Number(size) || 0.3);
    return { wav: wav([data]), ...describeSound(data) };
  }
  throw new Refusal(`there is no sound called "${name}". The game has ${[...Object.keys(program.sounds), ...Object.keys(program.music)].join(', ') || 'none'}; a material such as oak@0.5 (half a metre big) works too`);
}

export const test = ({ program, models }, options = {}) => runPlaytests(program, { ...options, models });
export const hunt = ({ program, models }, options = {}) => explore(program, { ...options, models });
