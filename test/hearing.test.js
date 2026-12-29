// What the player hears: walls in the way, rooms that echo, and the sounds of breaking.
import test from 'node:test';
import assert from 'node:assert/strict';
import { compile, createSim } from '../src/index.js';
import { muffle, roomAround } from '../src/hearing.js';
import { MATERIALS } from '../src/materials.js';
import { boom, crash, describeSound } from '../src/synth.js';

const world = (bodies) => {
  const { ok, diagnostics, program } = compile(`game "Ears" sketch
rate 60 Hz
${bodies}
tick {}`);
  assert.ok(ok, JSON.stringify(diagnostics));
  const sim = createSim(program);
  sim.step({});
  return sim.state.world;
};
const wall = (material, thick, across = 40) => world(`body Wall { shape = box(${thick} m, 20 m, ${across} m); material = ${material}; fixed = true }`);
const [ear, bell] = [[-3, 0, 0], [3, 0, 0]];

test('a wall makes a sound quieter and duller, and a thick one more so', () => {
  const open = muffle(world('body Far { shape = box(1 m, 1 m, 1 m); position = vec3(0 m, 50 m, 0 m); fixed = true }'), ear, bell);
  assert.deepEqual(open, { gain: 1, cut: 20000 });
  const glass = muffle(wall('glass', 0.006), ear, bell);
  const door = muffle(wall('oak', 0.04), ear, bell);
  const brick = muffle(wall('brick', 0.25), ear, bell);
  assert.ok(glass.gain < 0.4 && glass.gain > brick.gain, `glass ${glass.gain}, brick ${brick.gain}`);
  assert.ok(brick.gain < door.gain && brick.gain > 0, `brick ${brick.gain}, door ${door.gain}`);
  assert.ok(brick.cut < door.cut && door.cut <= glass.cut && glass.cut < 8000);
});

test('sound bends round a corner better than it goes through the wall', () => {
  const through = muffle(wall('brick', 0.25), ear, bell);
  const round = muffle(wall('brick', 0.25, 3), ear, bell);
  assert.ok(round.gain > through.gain * 2 && round.gain < 0.8, `round ${round.gain}, through ${through.gain}`);
});

test('what makes the sound does not stand in its own way', () => {
  const w = world('body Bell { shape = sphere(1 m); material = brass; fixed = true }');
  assert.equal(muffle(w, [-5, 0, 0], [0.9, 0, 0]).gain, 1);
});

const ROOM = (w, h, material) => world([['x', w, h, w], ['y', w, h, w], ['z', w, h, w]].flatMap(([k, a, b, c]) => [-1, 1].map((s, i) => {
  const at = { x: [s * a / 2, 0, 0], y: [0, s * b / 2, 0], z: [0, 0, s * c / 2] }[k];
  const size = { x: [0.2, b, c], y: [a, 0.2, c], z: [a, b, 0.2] }[k];
  return `body W${k}${i} { shape = box(${size.map((v) => `${v} m`).join(', ')}); material = ${material}; position = vec3(${at.map((v) => `${v} m`).join(', ')}); fixed = true }`;
})).join('\n'));

test('big hard rooms echo for longer than small soft ones, and a field does not echo at all', () => {
  const hall = roomAround(ROOM(20, 10, 'concrete'), [0, 0, 0]);
  const bath = roomAround(ROOM(3, 2.6, 'tile'), [0, 0, 0]);
  const den = roomAround(ROOM(3, 2.6, 'cloth'), [0, 0, 0]);
  const field = roomAround(world('body Floor { shape = ground(); material = grass; fixed = true }'), [0, 1.7, 0]);
  assert.ok(hall.seconds > bath.seconds * 1.5 && bath.seconds > den.seconds * 1.5, `${hall.seconds} ${bath.seconds} ${den.seconds}`);
  assert.ok(hall.seconds > 1.5 && hall.seconds < 7 && den.seconds < 0.5);
  assert.ok(field.wet < 0.05 && bath.wet > 0.3 && den.wet < bath.wet, `${field.wet} ${bath.wet} ${den.wet}`);
});

test('breaking glass is bright, a falling wall is dull, and a big bang is deep and long', () => {
  const glass = describeSound(crash(MATERIALS.get('glass'), 0.1, 30));
  const brick = describeSound(crash(MATERIALS.get('brick'), 0.3, 30));
  assert.ok(glass.brightness > brick.brightness * 2, `${glass.brightness} and ${brick.brightness}`);
  assert.ok(glass.seconds > 0.4 && brick.seconds > 0.3);
  const small = describeSound(boom(2e3));
  const big = describeSound(boom(2e6));
  assert.ok(big.brightness < small.brightness && big.seconds > small.seconds * 1.5, `${JSON.stringify([small, big])}`);
  assert.ok(big.brightness < 400, `${big.brightness}`);
});
