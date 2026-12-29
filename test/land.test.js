import test from 'node:test';
import assert from 'node:assert/strict';
import { compile, createSim } from '../src/index.js';
import { endlessAt, landHeight, onRoad, readLand, survey, addSurvey, writeLand } from '../src/land.js';
import { landscape } from '../src/shapes.js';

const build = (source, options) => {
  const { ok, diagnostics, program } = compile(source, options);
  assert.ok(ok, JSON.stringify(diagnostics, null, 1));
  return program;
};
const codes = (source) => compile(source).diagnostics.map((d) => `${d.line} ${d.code}`);

const DRIVE = `game "Drive" sketch
rate 60 Hz
fn across(z: m) -> m { return 200 m * noise(z / 900 m, 3.7) }
fn road(z: m) -> vec2 m { return vec2(across(z), 20 m * noise(z / 700 m, 8.1)) }
fn hills(x: m, z: m) -> m {
  let d = abs(x - across(z))
  let rise = ease(clamp((d - 60 m) / 900 m, 0, 1))
  return 20 m * noise(z / 700 m, 8.1) + rise * (500 m + 300 m * noise(x / 800 m, z / 800 m, 4))
}
body Land { shape = landscape(hills, 120 m, road, 7 m); material = grass; steep = rock; high = snow; snowline = 400 m; fixed = true }
body Ball { shape = box(1 m, 1 m, 1 m); material = rubber; position = vec3(across(0 m), land_height(across(0 m), 0 m) + 2 m, 0 m) }
state { floor_ = 0 m }
tick { floor_ = land_height(Ball.position.x, Ball.position.z) }
`;

test('a landscape is the same everywhere and every time', () => {
  const L = landscape((x, z) => 100 + 0.2 * x - 0.1 * z, 80);
  const M = landscape((x, z) => 100 + 0.2 * x - 0.1 * z, 80);
  for (const [x, z] of [[0, 0], [1234.5, -9876.5], [-1e6, 2e6]]) assert.equal(landHeight(L, x, z), landHeight(M, x, z));
  // Reading it in another order gives the same heights.
  const a = endlessAt(L, 10.3, 4.1, []);
  endlessAt(M, 900, 900, []);
  assert.deepEqual(a, endlessAt(M, 10.3, 4.1, []));
});

test('erosion cuts into slopes and leaves flat ground alone', () => {
  const flat = landscape(() => 5, 100);
  const slope = landscape((x) => x * 0.8, 100);
  let most = 0;
  for (let i = 0; i < 200; i++) {
    assert.equal(landHeight(flat, i * 7, i * 13), 5);
    most = Math.max(most, Math.abs(landHeight(slope, i * 7, i * 13) - i * 7 * 0.8));
  }
  assert.ok(most > 20, `gullies are only ${most} m deep`);
});

test('land rises and falls without cliffs between remembered points', () => {
  const L = landscape((x, z) => 300 * Math.sin(x / 400) * Math.sin(z / 300), 120);
  let last = endlessAt(L, -20, 3, [])[0];
  for (let x = -20; x < 20; x += 0.05) {
    const h = endlessAt(L, x, 3, [])[0];
    assert.ok(Math.abs(h - last) < 0.4, `a step of ${h - last} m at x = ${x}`);
    last = h;
  }
});

test('the road is flat across, a little higher in the middle, and joins the land', () => {
  const L = landscape((x) => 0.7 * x, 150, () => [0, 0], 7);
  assert.equal(landHeight(L, 0, 50), 0);
  assert.ok(landHeight(L, 3.4, 50) < 0 && landHeight(L, 3.4, 50) > -0.08);
  assert.equal(landHeight(L, 3, 50), landHeight(L, -3, 50));
  assert.equal(onRoad(L, 2, 0), 1);
  assert.equal(onRoad(L, 4, 0), 2);
  assert.equal(onRoad(L, 9, 0), 0);
  let last = 0;
  for (let x = 0; x < 100; x += 0.25) {
    const h = landHeight(L, x, 50);
    assert.ok(Math.abs(h - last) < 0.9, `a step of ${h - last} m at ${x} m from the road`);
    last = h;
  }
});

test('things rest on a landscape, and the game can ask how high it is', () => {
  const sim = createSim(build(DRIVE));
  for (let i = 0; i < 240; i++) sim.step({});
  const gap = sim.state.$Ball[0].$position[1] - sim.state.$floor_;
  assert.ok(Math.abs(gap - 0.5) < 0.03, `the box sits ${gap} m above the land`);
});

test('a landscape game replays exactly', () => {
  const p = build(DRIVE);
  const a = createSim(p, { seed: 4 });
  const b = createSim(p, { seed: 4 });
  for (let i = 0; i < 120; i++) (a.step({}), b.step({}));
  assert.equal(a.hash(), b.hash());
});

test('land has to be shaped by something the graphics card can work out', () => {
  assert.deepEqual(codes(DRIVE.replace('* noise(x / 800 m, z / 800 m, 4))', '* floor_ / 1 m)')), ['8 K306']);
  assert.deepEqual(codes(DRIVE.replace('landscape(hills, 120 m, road, 7 m)', 'landscape(hills, 120 m, across, 7 m)')), ['10 K202']);
});

test('real heights survive being packed, and carry their credit', async () => {
  const heights = Float32Array.from({ length: 30 * 20 }, (_, i) => 100 + 50 * Math.sin(i / 7) + i);
  const file = await writeLand({ cols: 30, rows: 20, cell: 5, heights, credit: 'Someone, CC BY 4.0' });
  const back = await readLand(file.buffer);
  assert.equal(back.credit, 'Someone, CC BY 4.0');
  assert.deepEqual([back.cols, back.rows, back.cell], [30, 20, 5]);
  heights.forEach((h, i) => assert.ok(Math.abs(h - back.heights[i]) < 0.02));
  addSurvey('test.land', back);
  assert.ok(survey('test.land', 0, 0) > 100);
  // Past the edge the land turns back on itself, so there is no drop.
  const edge = (29 / 2) * 5;
  assert.ok(Math.abs(survey('test.land', edge - 0.01, 0) - survey('test.land', edge + 0.01, 0)) < 0.1);
  await assert.rejects(readLand(new TextEncoder().encode('hello').buffer), /not a .land file/);
});

test('starting values can only ask about land declared above them', () => {
  const lines = DRIVE.split('\n');
  const swapped = [...lines.slice(0, 9), lines[10], lines[9], ...lines.slice(11)].join('\n');
  assert.deepEqual(codes(swapped), ['10 K303']);
  const helped = (body) => body.replace('body Ball', 'fn on(x: m) -> vec3 m { return vec3(x, land_height(x, 0 m) + 2 m, 0 m) }\nbody Ball').replace(/position = .*\}/, 'position = on(5 m) }');
  build(helped(DRIVE));
});

test('a game can read where its wheels are, and draw its own', () => {
  const p = build(`game "Cart" sketch
rate 60 Hz
input { move: stick }
body Floor { shape = ground(); material = asphalt; fixed = true }
body Cart { shape = box(1.6 m, 0.5 m, 3 m); material = steel; mass = 900 kg; position = vec3(0, 0.75 m, 0) }
joint Wheel[4] = wheel(Cart, vec3((mod(index, 2) * 2 - 1) * 0.8 m, -0.2 m, if index < 2 then -1 m else 1 m), 0.3 m, 0.2 m, 40000 N/m, 3500 N*s/m)
state { far = 0 m }
tick {
  steer(Wheel[0], 0.5 rad)
  for w in Wheel { drive(w, 60 N*m) }
  far = length(Wheel[3].position - Cart.position)
}
view { for w in Wheel { place(sphere(0.3 m), rubber, w.position, w.facing) } }
`);
  const sim = createSim(p);
  for (let i = 0; i < 200; i++) sim.step({});
  const { pieces } = sim.scene();
  const drawn = pieces.filter((q) => q.shape.kind === 'sphere');
  assert.equal(drawn.length, 4);
  for (const q of drawn) assert.ok(Math.abs(q.position[1] - 0.3) < 0.02, `a hub is ${q.position[1]} m up`);
  // The game's own wheels land where the automatic ones are drawn.
  const auto = pieces.filter((q) => q.shape.kind === 'cylinder' && q.material === 'rubber');
  auto.forEach((q, i) => q.position.forEach((v, k) => assert.ok(Math.abs(v - drawn[i].position[k]) < 1e-9)));
  assert.ok(sim.state.$far > 1.2 && sim.state.$far < 1.6);
});
