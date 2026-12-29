import { check } from './checker.js';
import { generate } from './codegen.js';
import { SyntaxStop, applyEdits, formatDiagnostic } from './diagnostics.js';
import * as maths from './maths.js';
import { recorder } from './sounds.js';
import { actions, makers } from './world.js';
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
  const js = generate(tree, players);
  const program = {
    name: tree.name,
    mode,
    inputs: tree.inputs.map((v) => v.value),
    fingerprint: fingerprint(source.replace(/\r\n/g, '\n')),
    js,
    ...link(js, options.tuned),
  };
  return { ok: true, diagnostics, program };
}

const link = (js, tuned = {}) => new Function(...PARTS, js)(...parts(tuned));

/** The names generated code expects, and what to give for each. Pages made by `koalistic build` use these too. */
export const PARTS = ['M', 'W', 'G', 'K', 'T'];
export const parts = (tuned = {}) => [maths, actions, makers, recorder, tuned];
