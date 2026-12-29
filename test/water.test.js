// The sea: the shape of its waves, and where they break.
import test from 'node:test';
import assert from 'node:assert/strict';
import { foamAt, makeWaves, seaAt, waveAt, whitecaps } from '../src/water.js';

const spread = (each, n = 90, gap = 1.37) => {
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) each(i * gap, j * gap * 1.13);
};

test('waves have sharp crests and long flat troughs, as real ones do', () => {
  const waves = makeWaves(1.2);
  const bend = (x, z) => Math.abs(waveAt(waves, x + 0.4, z, 3.7) + waveAt(waves, x - 0.4, z, 3.7) + waveAt(waves, x, z + 0.4, 3.7) + waveAt(waves, x, z - 0.4, 3.7) - 4 * waveAt(waves, x, z, 3.7));
  const at = [];
  spread((x, z) => at.push([waveAt(waves, x, z, 3.7), x, z]));
  at.sort((a, b) => a[0] - b[0]);
  const few = Math.floor(at.length / 25);
  const mid = (list) => list.reduce((sum, [, x, z]) => sum + bend(x, z), 0) / list.length;
  const [low, high] = [mid(at.slice(0, few)), mid(at.slice(-few))];
  assert.ok(high > low * 1.5, `crests bend ${high}, troughs ${low}`);
  const mean = at.reduce((sum, [y]) => sum + y, 0) / at.length;
  assert.ok(Math.abs(mean) < 0.12, `the sea keeps its level: ${mean}`);
});

test('the slope belongs to the height', () => {
  const waves = makeWaves(0.8);
  for (const [x, z] of [[0, 0], [3, 8], [-20, 5.5], [100, -44]]) {
    const s = seaAt(waves, x, z, 9.3);
    assert.ok(Math.abs(s.y - waveAt(waves, x, z, 9.3)) < 1e-12);
    const e = 0.01;
    const [ax, az] = [(waveAt(waves, x + e, z, 9.3) - waveAt(waves, x - e, z, 9.3)) / (2 * e), (waveAt(waves, x, z + e, 9.3) - waveAt(waves, x, z - e, 9.3)) / (2 * e)];
    assert.ok(Math.hypot(ax - s.sx, az - s.sz) < 0.03, `${ax},${az} and ${s.sx},${s.sz}`);
  }
});

test('whitecaps cover as much of the sea as they do in the real world', () => {
  // Monahan and O'Muircheartaigh, 1980: the white share of the sea is 3.84e-6 U^3.41 for a wind of U m/s.
  for (const wind of [10, 15, 20]) {
    const waves = makeWaves((0.21 * wind * wind) / 9.81);
    const caps = whitecaps(waves, wind);
    let [white, n] = [0, 0];
    for (const t of [2, 31, 77]) spread((x, z) => [white, n] = [white + foamAt(waves, caps, x, z, t), n + 1], 90, 2.9);
    const [share, real] = [white / n, 3.84e-6 * wind ** 3.41];
    assert.ok(share > real * 0.5 && share < real * 2, `wind ${wind} m/s: ${share}, real ${real}`);
  }
  const calm = makeWaves(0.1);
  let white = 0;
  spread((x, z) => (white += foamAt(calm, whitecaps(calm, 1), x, z, 5)));
  assert.ok(white < 4, `calm sea ${white}`);
});

test('no waves means flat water', () => {
  assert.equal(waveAt([], 4, 5, 6), 0);
  assert.deepEqual(seaAt([], 4, 5, 6), { y: 0, sx: 0, sz: 0, fold: 0 });
});
