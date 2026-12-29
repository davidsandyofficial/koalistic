import test from 'node:test';
import assert from 'node:assert/strict';
import { applyEdits, compile, createSim, explore, loadSim, replay, runPlaytests } from '../src/index.js';
import { lensFor } from '../src/scene.js';

const build = (source, options) => {
  const { ok, diagnostics, program } = compile(source, options);
  assert.ok(ok, JSON.stringify(diagnostics, null, 1));
  return program;
};
const codes = (source) => compile(source).diagnostics.map((d) => `${d.line} ${d.code}`);

const YARD = `game "Yard" ship
rate 60 Hz
input { jump, move: stick, look: turn }
enum Phase { Playing, Won }
material Slime { like = rubber; color = "#58d06a"; density = 400 kg/m^3 }
tune PUSH = 60 N*s in 10 N*s..200 N*s
state { phase = Phase.Playing; score = 0; best = 0; tint = "#102030"; way = yaw(0) }
keep { best }
fn hills(x: m, z: m) -> m { return 0.5 m * noise(x / 9 m, z / 9 m) }
body Land { shape = terrain(hills, 40 m, 1 m); material = grass; fixed = true }
body Hero { shape = capsule(0.35 m, 1.7 m); material = leather; position = vec3(0 m, hills(0 m, 4 m) + 0.9 m, 4 m); upright = true; coins = 0 }
body Crate[4] { shape = box(0.8 m, 0.8 m, 0.8 m); material = if index < 2 then pine else Slime; position = vec3(index * 1.2 m, 2 m, 0 m) }
joint Chain = rope(Crate[0], Crate[1], 2 m)
fn hurl(c: Crate) { kick(c, vec3(0, 1, 0) * PUSH) }
tick {
  walk(Hero, vec3(move.x, 0, -move.y) * 4 m/s)
  way = yaw(look.x) * way
  if jump.pressed and grounded(Hero) { kick(Hero, vec3(0, 5, 0) * Hero.mass * 1 m/s); hurl(Crate[floor(random(0, 3.999))]) }
  score = count c in Crate: c.position.y > 3 m
  best = max(best, score)
  if touching(Hero, Crate) { phase = Phase.Won }
}
view { chase(Hero, 6 m, 2 m); sun(30 deg, 90 deg) }
hud { stat("Score", score, phase) }
always "above ground" { all c in Crate: c.position.y > -3 m }
playtest "walks forward" { hold move = vec2(0, 1) for 0.5 s; expect Hero.position.z < 3 m }
playtest "jumps" { run 1 s; hold jump for 0.1 s; expect Hero.velocity.y > 3 m/s }
playtest "weighs what it should" { expect abs((sum c in Crate: c.mass) - 2 * 0.512 * (510 + 400) * 1 kg) < 1 kg }
`;

test('a 3D game compiles, runs and passes its playtests', () => {
  for (const t of runPlaytests(build(YARD))) assert.equal(t.ok, true, `${t.label}: ${t.message}`);
});

test('scene and words are plain data that an agent can read', () => {
  const sim = createSim(build(YARD));
  sim.step({ jump: true });
  const scene = sim.scene();
  assert.equal(scene.bodies.length, 6);
  assert.equal(scene.camera.kind, 'chase');
  assert.deepEqual(scene.sun, { height: Math.PI / 6, bearing: Math.PI / 2 });
  assert.ok(scene.pieces.length === 1, 'the rope is drawn');
  assert.deepEqual(sim.words().stats, [{ name: 'Score', value: '0 Playing' }]);
});

test('forks and saves carry on with the same bits', () => {
  const program = build(YARD);
  const a = createSim(program, { seed: 5 });
  const inputs = (i) => ({ jump: i % 50 < 5, move: [Math.sin(i / 20), Math.cos(i / 30)], look: [0.01, 0] });
  for (let i = 0; i < 200; i++) a.step(inputs(i));
  const fork = a.fork();
  const saved = loadSim(program, JSON.parse(JSON.stringify(a.save())));
  assert.equal(saved.hash(), a.hash());
  for (let i = 200; i < 400; i++) for (const s of [a, fork, saved]) s.step(inputs(i));
  assert.equal(fork.hash(), a.hash());
  assert.equal(saved.hash(), a.hash());
  assert.throws(() => loadSim(program, { ...a.save(), fingerprint: 'x' }), /different game/);
});

test('kept values come back, and damaged ones are ignored', () => {
  const program = build(YARD);
  assert.equal(createSim(program, { kept: { best: 7 } }).read('best'), 7);
  assert.equal(createSim(program, { kept: { best: 'lots' } }).read('best'), 0);
  assert.deepEqual(createSim(program, { kept: { best: 3 } }).kept(), { best: 3 });
});

test('tuned values can be replaced from outside', () => {
  assert.deepEqual(build(YARD).tunes.map((t) => [t.name, t.value, t.low, t.high]), [['PUSH', 60, 10, 200]]);
  assert.equal(build(YARD, { tuned: { PUSH: 90 } }).tunes[0].value, 90);
});

test('each player has their own inputs', () => {
  const program = build(`game "Duel" ship
players 2
input { fire, move: stick }
state { shots = 0 }
body Player[2] { shape = sphere(0.5 m); position = vec3(index * 4 m, 0.5 m, 0 m) }
body Floor { shape = ground(); fixed = true }
tick { for p in Player { if p.fire.pressed { shots += 1 }; push(p, vec3(p.move.x, 0, 0) * p.mass * 10 m/s^2) } }
hud { stat("You", me) }
always "both here" { all p in Player: p.here }
playtest "they meet" { hold Player[0].move = vec2(1, 0), Player[1].fire for 1.5 s; expect touching(Player[0], Player[1]) or impact(Player[1]) > 0 m/s within 2 s; expect shots == 1 }
`);
  for (const t of runPlaytests(program)) assert.equal(t.ok, true, t.message);
  const sim = createSim(program);
  sim.step([{}, { fire: true }]);
  assert.equal(sim.read('shots'), 1);
  assert.equal(sim.words(1).stats[0].value, '1');
});

test('counting past the end of a group is reported, not hidden', () => {
  const program = build(`game "Off" sketch
state { i = 0 }
entity Coin[3] { x = 0 m }
tick { i += 1; Coin[i].x = 1 m }
always "fine" { i >= 0 }
`);
  const { bugs } = explore(program, { bots: 3, seconds: 1 });
  assert.equal(bugs[0].kind, 'trouble');
  assert.match(bugs[0].label, /Coin\[3\].*only 3/);
  assert.equal(replay(program, bugs[0].replay).status, 'reproduced');
});

test('bots use sticks, and their replays survive being saved', () => {
  const program = build(`game "Edge" ship
input { boost, move: stick }
state { x = 0 m }
tick { x += move.x * (if boost then 20 else 10) * 1 m/s * dt }
always "on the ledge" { abs(x) < 5 m }
`);
  const { bugs } = explore(program, { bots: 40, seconds: 5 });
  assert.equal(bugs.length, 1);
  const file = JSON.parse(JSON.stringify(bugs[0].replay));
  assert.match(file.tape[0][0], /move\(-?\d+,-?\d+\)/);
  assert.equal(replay(program, file).status, 'reproduced');
});

test('mistakes in 3D code are explained', () => {
  const game = (body) => `game "X" ship\ninput { jump }\nbody Ball { shape = sphere(1 m) }\n${body}\nalways "a" { true }\n`;
  assert.deepEqual(codes(game('tick { push(Ball, vec3(0 m, 1 m, 0 m)) }')), ['4 K201']);
  assert.deepEqual(codes(game('view { push(Ball, vec3(0 N, 1 N, 0 N)) }')), ['4 K303']);
  assert.deepEqual(codes(game('tick { sun(30 deg, 20 deg) }')), ['4 K303']);
  assert.deepEqual(codes(game('view { sun(30, 20 deg) }')), ['4 K203']);
  assert.deepEqual(codes(game('tick { Ball.mass = 3 kg }')), ['4 K301']);
  assert.deepEqual(codes(game('body Cube { material = oak }')), ['4 K202']);
  assert.deepEqual(codes(game('body Cube { shape = box(1 m, 1 m, 1 m); material = oka }')), ['4 K101']);
  assert.deepEqual(codes(game('fn f() -> num { play(Ding); return 1 }\nsound Ding { tone("sine", 440 Hz, 440 Hz, 1 s) }')), ['4 K303']);
  assert.deepEqual(codes(game('music M { piano "C4 H9" }')), ['4 K202']);
  assert.deepEqual(codes(game('fn high(x: m, z: m) -> m { return Ball.position.y }\nbody L { shape = terrain(high, 9 m, 1 m) }')), ['5 K303']);
  assert.deepEqual(codes(`game "X" ship\nplayers 2\ninput { jump }\nstate { n = 0 }\ntick { if jump { n += 1 } }\nalways "a" { true }\n`), ['5 K305']);
});

test('one run reports syntax mistakes in every section', () => {
  assert.deepEqual(codes('game "X"\nstate { x 3 }\ntick { y = = 2 }\ndraw { box( }\n'), ['2 K001', '3 K001', '4 K001']);
});

test('every suggested unit can be written down again', () => {
  // A suggestion that doesn't compile would send people, and agents, in circles.
  const wrong = [['A.spin = vec3(0, 2, 0)', '2 1/s'], ['A.velocity = vec3(1, 2, 3)', '3 m/s'], ['push(A, vec3(0, 5, 0))', '5 N'], ['twist(A, vec3(0, 0, 4))', '4 J'], ['kick(A, vec3(0, 1, 0))', '1 N*s'], ['turning = 3', '3 1/s'], ['bend = 3', '3 1/m/s']];
  for (const [line, fixed] of wrong) {
    const source = `game "Z" sketch\nstate { turning = 1 1/s; bend = 2 1/m/s }\nbody A { shape = sphere(1 m) }\ntick { ${line} }\n`;
    const { diagnostics } = compile(source);
    assert.equal(diagnostics.length, 1, line);
    const { source: next } = applyEdits(source, diagnostics);
    assert.ok(next.includes(fixed), `${line} became ${next}`);
    assert.deepEqual(compile(next).diagnostics, [], next);
  }
  // Stopping something needs no unit at all.
  assert.deepEqual(compile('game "Z" sketch\nbody A { shape = sphere(1 m) }\ntick { A.spin = vec3(0, 0, 0); A.velocity = vec3(0, 0, 0) }\n').diagnostics, []);
});

test('suggested edits fix the program they came from', () => {
  let source = `game "Fix" ship
input { jump }
state { y = 0 m }
body Ball { shape = sphere(1); material = rubbre; position = vec3(0, 2, 0) }
tick {
  let v = 2 m/s
  v = 3
  if jump.presed { y += v }
}
view { sun(30, 40 deg) }
always "a" { y >= 0 m }
`;
  for (let i = 0; i < 4; i++) source = applyEdits(source, compile(source).diagnostics).source;
  assert.deepEqual(compile(source).diagnostics, [], source);
  assert.match(source, /sphere\(1 m\); material = rubber; position = vec3\(0, 2 m, 0\)/);
});

test('new words stay free to use as names', () => {
  assert.deepEqual(codes(`game "Names" ship
const K = 40 N/m
state { speed = 0 m/s; mass = 2 kg; world = 0; view = 1; load = 3; turn = 0; body = 1; gold = 3; play = false }
tick { speed += K * 1 m / mass * dt; gold += 1; play = not play }
fn push(a: num) -> num { return a * 2 }
always "a" { push(world) == 0 }
`), []);
});

test('paths go around walls', () => {
  const program = build(`game "Maze" ship
state { stuck = 0 }
body Floor { shape = ground(); fixed = true }
body Wall { shape = box(6 m, 3 m, 0.5 m); position = vec3(0 m, 1.5 m, 0 m); fixed = true }
body Fox { shape = capsule(0.3 m, 1.2 m); position = vec3(0 m, 0.6 m, 3 m); upright = true }
tick { walk(Fox, way(Fox.position, vec3(0 m, 0.6 m, -3 m)) * 4 m/s) }
always "a" { true }
playtest "gets there" { expect distance(Fox.position, vec3(0 m, 0.6 m, -3 m)) < 0.6 m within 6 s }
`);
  const [t] = runPlaytests(program);
  assert.equal(t.ok, true, t.message);
});

test('cloth hangs from where it is held and stays in one piece', () => {
  const program = build(`game "Flag" sketch
world { wind = vec3(0 m/s, 0 m/s, 8 m/s) }
body Post { shape = cylinder(0.05 m, 4 m); material = steel; position = vec3(0 m, 2 m, 0 m); fixed = true }
cloth Flag { width = 1.5 m; height = 1 m; position = vec3(0.8 m, 3.5 m, 0 m); pin = "left" }
always "a" { true }
`);
  const sim = createSim(program);
  for (let i = 0; i < 180; i++) sim.step();
  const [flag] = sim.scene().cloths;
  const at = (i) => [flag.points[i * 3], flag.points[i * 3 + 1], flag.points[i * 3 + 2]];
  const corner = at(flag.nx - 1);
  assert.ok(Math.abs(Math.hypot(corner[0] - 0.05, corner[1] - 3.5, corner[2]) - 1.5) < 0.15, `corner at ${corner}`);
  assert.ok(corner[2] > 0.3, 'the wind carries it');
});

test('a function can give back something per metre or per second', () => {
  const p = build(`game "Bend" sketch
fn bend(radius: m) -> 1/m { return 1 / radius }
fn turning(way: vec3 1/s) -> 1/s { return length(way) }
state { k = 0 1/m; spin = 0 1/s }
tick { k = bend(4 m); spin = turning(vec3(0, 3 1/s, 4 1/s)) }
`);
  const sim = createSim(p);
  sim.step({});
  assert.equal(sim.state.$k, 0.25);
  assert.equal(sim.state.$spin, 5);
});

test('a camera can lean, and have another lens for upright pictures', () => {
  const { program, diagnostics } = compile('game "Lean" sketch\nview { camera(vec3(0 m, 1 m, 5 m), vec3(0 m, 1 m, 0 m)); bank(0.1 rad); lens(20 mm, 44 mm) }');
  assert.deepEqual(diagnostics, []);
  const scene = createSim(program).scene();
  assert.equal(scene.bank, 0.1);
  assert.equal(lensFor(scene, 16 / 9), 0.02);
  assert.equal(lensFor(scene, 9 / 16), 0.044);
  assert.equal(lensFor({ ...scene, tall: null }, 9 / 16), 0.02);
});
