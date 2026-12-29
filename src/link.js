// Turns generated code into a program that can run. Kept apart from the compiler, so that a
// finished game doesn't have to carry the compiler with it.

import { constant } from './glsl.js';
import { survey } from './land.js';
import * as maths from './maths.js';
import { recorder } from './sounds.js';
import { rowOf, tableOf } from './tables.js';
import { actions, makers } from './world.js';

/** The names generated code expects. */
export const PARTS = ['M', 'W', 'G', 'K', 'T'];

/**
 * @param {Function} code a function that takes PARTS
 * @param {object} about name, inputs, fingerprint and so on
 * @param {Record<string, number>} [tuned] replacements for values declared with tune
 */
export const link = (code, about, tuned = {}) => ({ ...about, ...code({ ...maths, constant, survey, rowOf, tableOf }, actions, makers, recorder, tuned) });
