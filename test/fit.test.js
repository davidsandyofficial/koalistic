import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fit, readTable, writeValues } from '../src/fit.js';
import { compile, createSim } from '../src/index.js';

const BALL = (bounce, speed) => `game "Ball" sketch
rate 60 Hz
tune BOUNCE = ${bounce} in 0.3..0.95
tune START = ${speed} in 0 m/s..5 m/s
material Mystery { like = rubber; bounce = BOUNCE }
body Floor { shape = ground(); material = Mystery; fixed = true }
body Ball { shape = sphere(0.1 m); material = Mystery; position = vec3(0 m, 1.5 m, 0 m); velocity = vec3(START, 0 m/s, 0 m/s) }
match "ball.csv" { height = Ball.position.y; along = Ball.position.x }
`;

/** What a camera would have written down: 30 pictures a second, a few millimetres off. */
function film(source) {
  const { program } = compile(source);
  const sim = createSim(program);
  const rows = ['time,height,along'];
  let wobble = 1;
  for (let i = 0; i <= 60; i++) {
    wobble = (wobble * 16807) % 2147483647;
    const off = (wobble / 2147483647 - 0.5) * 0.008;
    rows.push([i / 30, (sim.read('Ball.position.y') + off).toFixed(4), (sim.read('Ball.position.x') - off).toFixed(4)].join(','));
    sim.step();
    sim.step();
  }
  return rows.join('\n');
}

test('finds the hidden values behind a measured movement', () => {
  const tables = new Map([['ball.csv', readTable(film(BALL(0.82, '1.7 m/s')))]]);
  const source = BALL(0.5, '4 m/s');
  const found = fit(source, tables, { tries: 220 });
  assert.ok(Math.abs(found.values.BOUNCE - 0.82) < 0.01, `bounce ${found.values.BOUNCE}`);
  assert.ok(Math.abs(found.values.START - 1.7) < 0.03, `start ${found.values.START}`);
  assert.ok(found.after < 0.02 && found.before > 0.3, `${found.before} then ${found.after}`);
  const saved = writeValues(source, compile(source).program, found.values);
  assert.match(saved, /tune BOUNCE = 0\.8\d* in 0\.3\.\.0\.95/);
  assert.match(saved, /tune START = 1\.\d+ m\/s in 0 m\/s/);
  assert.equal(compile(saved).ok, true);
});

test('explains what is missing', () => {
  assert.throws(() => readTable('height\n1'), /column called time/);
  assert.throws(() => readTable('time,height\nx,1'), /time in seconds/);
  assert.throws(() => fit('game "A" sketch\n', new Map()), /nothing to tune/);
  assert.throws(() => fit('game "A" sketch\ntune B = 1 in 0..2\n', new Map()), /nothing to match/);
  assert.throws(() => fit(BALL(0.5, '1 m/s'), new Map([['ball.csv', readTable('time,height\n0,1\n1,0')]])), /no column called along/);
});
