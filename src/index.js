import { check } from './checker.js';
import { generate } from './codegen.js';
import { landCode } from './glsl.js';
import { SyntaxStop, applyEdits, formatDiagnostic } from './diagnostics.js';
import { PARTS, link } from './link.js';
import { parse } from './parser.js';

export { applyEdits, formatDiagnostic };
export { createSim, emptyFrame, explain, frameWidth, loadSim, packFrame, packPlayer, runPlaytests } from './runtime.js';
export { createSurface } from './canvas.js';
export { explore, readReplay, replay } from './explore.js';

/** A short, stable fingerprint of some text, used to tie a replay to its game. */
export function fingerprint(text) {
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b + c, 0x5bd1e995) >>> 0;
    b ^= b >>> 15;
  }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
}

/**
 * Compiles Koalistic source.
 * @param {string} source
 * @param {{ mode?: 'sketch' | 'ship', tuned?: Record<string, number> }} [options] `tuned` replaces values declared with tune
 * @returns {{ ok: boolean, diagnostics: object[], program: object | null }}
 */
export function compile(source, options = {}) {
  let tree;
  try {
    tree = parse(source);
  } catch (e) {
    if (e instanceof SyntaxStop) return { ok: false, diagnostics: [e.diagnostic], program: null };
    throw e;
  }
  if (tree.problems.length) return { ok: false, diagnostics: tree.problems, program: null };
  const { diagnostics, mode, players } = check(tree, source, options.mode);
  if (diagnostics.some((d) => d.severity === 'error')) return { ok: false, diagnostics, program: null };
  const land = landCode(tree);
  if (land.problems.length) {
    const unique = land.problems.filter((p, i) => land.problems.findIndex((q) => q.at === p.at) === i);
    return { ok: false, diagnostics: unique.map(({ at, what }) => ({ severity: 'error', code: 'K306', line: at.line ?? at.v?.line ?? 1, col: at.col ?? at.v?.col ?? 1, len: at.len ?? at.v?.len ?? 1, message: `this function shapes land, but ${what}`, help: 'use only its x and z, consts, noise and other maths, so that the graphics card can work it out too' })), program: null };
  }
  const js = generate(tree, players, land);
  const about = {
    name: tree.name,
    mode,
    inputs: tree.inputs.map((v) => v.value),
    fingerprint: fingerprint(source.replace(/\r\n/g, '\n')),
    files: filesIn(tree),
    js,
  };
  return { ok: true, diagnostics, program: link(new Function(...PARTS, js), about, options.tuned) };
}

/** The models and recordings a game loads, by file name. */
function filesIn(tree) {
  const found = new Set();
  const look = (e) => {
    if (!e || typeof e !== 'object') return;
    if (Array.isArray(e)) return void e.forEach(look);
    if (e.kind === 'call' && (e.name === 'model' || e.name === 'file' || e.name === 'survey') && e.args[0]?.kind === 'string') found.add(e.args[0].value);
    for (const key of ['fields', 'value', 'args', 'a', 'b', 'cond', 'layers', 'body', 'then', 'other', 'call', 'index', 'target']) look(e[key]);
  };
  for (const part of [tree.fns.map((f) => f.body), tree.entities, tree.sounds, tree.view, tree.fns]) look(part);
  for (const t of tree.tables) found.add(t.file);
  return [...found];
}
