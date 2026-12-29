import test from 'node:test';
import assert from 'node:assert/strict';
import { parseUnit, formatDim, sameDim } from '../src/units.js';

test('compound units carry a scale and a dimension', () => {
  assert.deepEqual(parseUnit('m/s^2'), { scale: 1, dim: [1, 0, -2, 0, 0, 0] });
  assert.deepEqual(parseUnit('cm').dim, [1, 0, 0, 0, 0, 0]);
  assert.equal(parseUnit('cm').scale, 0.01);
  assert.ok(Math.abs(parseUnit('km/h').scale - 1 / 3.6) < 1e-12);
});

test('a newton is a kilogram metre per second squared', () => {
  assert.ok(sameDim(parseUnit('N').dim, parseUnit('kg*m/s^2').dim));
  assert.ok(sameDim(parseUnit('N/m').dim, parseUnit('kg/s^2').dim));
});

test('screen pixels are not metres', () => {
  assert.ok(!sameDim(parseUnit('px').dim, parseUnit('m').dim));
});

test('unknown units are rejected', () => {
  assert.equal(parseUnit('mtr'), null);
  assert.equal(parseUnit('m/'), null);
});

test('dimensions print the way a person would write them', () => {
  assert.equal(formatDim([1, 0, -2, 0, 0, 0]), 'm/s^2');
  assert.equal(formatDim([1, 1, -2, 0, 0, 0]), 'N');
  assert.equal(formatDim([0, 0, -1, 0, 0, 0]), '1/s');
  assert.equal(formatDim([0, 0, 0, 0, 0, 0]), 'a plain number');
});
