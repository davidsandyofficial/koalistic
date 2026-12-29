import { check } from './checker.js';
import { generate } from './codegen.js';
import { SyntaxStop, formatDiagnostic } from './diagnostics.js';
import * as maths from './maths.js';
import { parse } from './parser.js';

export { formatDiagnostic };
export { createSim, explain, runPlaytests } from './runtime.js';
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
 * @param {{ mode?: 'sketch' | 'ship' }} [options]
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
  const { diagnostics, mode } = check(tree, source, options.mode);
  if (diagnostics.some((d) => d.severity === 'error')) return { ok: false, diagnostics, program: null };
  const js = generate(tree);
  const program = {
    name: tree.name,
    mode,
    inputs: tree.inputs.map((v) => v.value),
    fingerprint: fingerprint(source.replace(/\r\n/g, '\n')),
    js,
    ...new Function('M', js)(maths),
  };
  return { ok: true, diagnostics, program };
}
