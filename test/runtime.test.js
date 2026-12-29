import test from 'node:test';
import assert from 'node:assert/strict';
import { compile, createSim, explore, replay, runPlaytests } from '../src/index.js';
import * as maths from '../src/maths.js';

const build = (src) => {
  const r = compile(src);
  assert.deepEqual(r.diagnostics, []);
  return r.program;
};

const BALL = `game "Ball" ship
input { kick }
const GRAVITY = 9.81 m/s^2
state {
  y = 3 m
  vy = 0 m/s
}
tick {
  if kick.pressed { vy = 4 m/s }
  vy -= GRAVITY * dt
  y += vy * dt
  if y < 0 m { y = 0 m
    vy = -vy * 0.5 }
}
always "above the floor" { y >= 0 m }
`;

test('physics follows the units', () => {
  const sim = createSim(build(BALL));
  for (let i = 0; i < 30; i++) sim.step();
  const fallen = 3 - sim.read('y');
  assert.ok(Math.abs(fallen - 0.5 * 9.81 * 0.25) < 0.05, `fell ${fallen} m`);
});

test('operators, functions, loops and choices give the right answers', () => {
  const p = build(`game "maths" ship
state { a = 0; b = 0 m; c = 0; d = 0; e = false; v = vec3(1 m, 2 m, 3 m); n = 0; big = 0 }
entity Box[3] { x = index * 2 m }
fn twice(x: m) -> m { return x * 2 }
tick {
  a = 2 + 3 * 4 - 6 / 2
  b = twice(150 cm)
  c = if b > 2 m then 7 else 8
  for i in 0..5 { d += i }
  e = not (a == 11) or true and false
  v.y += 1 m
  v = v * 2
  for q in Box { q.x += 1 m }
  n = count q in Box: q.x > 2 m
  big = 2 ^ 3 + mod(-1, 3)
}
always "ok" { true }`);
  const sim = createSim(p);
  sim.step();
  const got = ['a', 'b', 'c', 'd', 'e', 'v', 'n', 'big'].map((k) => sim.read(k));
  assert.deepEqual(got, [11, 3, 7, 10, false, [2, 6, 6], 2, 10]);
});

test('pressed is true only on the first tick of a press', () => {
  const p = build(`game "p" ship
input { jump }
state { n = 0 }
tick { if jump.pressed { n += 1 } }
always "ok" { true }`);
  const sim = createSim(p);
  for (const held of [true, true, false, true]) sim.step({ jump: held });
  assert.equal(sim.read('n'), 2);
});

test('the same seed and inputs give exactly the same state', () => {
  const p = build(BALL.replace('y = 3 m', 'y = random(1 m, 5 m)'));
  const run = (seed) => {
    const sim = createSim(p, { seed });
    for (let i = 0; i < 45; i++) sim.step({ kick: i % 20 < 3 });
    return sim.hash();
  };
  assert.equal(run(7), run(7));
  assert.notEqual(run(7), run(8));
});

test('results match the recorded answer on every platform', () => {
  const p = build(`game "golden" ship
state { angle = 0 rad; x = 0 m; y = 0 m; r = 0 m }
tick {
  angle += 0.7 rad
  x += sin(angle) * random(0 m, 2 m)
  y += cos(angle) * 1.3 m
  r = sqrt(x * x + y * y) + atan2(y, x) * 1 m
}
always "ok" { true }`);
  const sim = createSim(p, { seed: 42 });
  for (let i = 0; i < 10000; i++) sim.step();
  assert.equal(sim.hash(), 'f20922ecdf53e809');
});

test('built-in sine, cosine and atan2 agree with the standard ones', () => {
  for (let x = -50; x < 50; x += 0.0371) {
    assert.ok(Math.abs(maths.sin(x) - Math.sin(x)) < 1e-14);
    assert.ok(Math.abs(maths.cos(x) - Math.cos(x)) < 1e-14);
    assert.ok(Math.abs(maths.atan2(x, 3.3) - Math.atan2(x, 3.3)) < 1e-14);
    assert.ok(Math.abs(maths.atan2(x, -7) - Math.atan2(x, -7)) < 1e-14);
  }
});

test('playtests pass, fail with a reason, and wait with within', () => {
  const p = build(`${BALL}
playtest "settles" { run 10 s
  expect vy < 0.5 m/s }
playtest "lands" { expect y == 0 m within 2 s }
playtest "wrong" { run 1 s
  expect y > 100 m }
playtest "set up" { set y = 50 m
  expect y > 49 m }
playtest "kick" { run 5 s
  hold kick for 0.1 s
  expect y > 0.1 m }`);
  const results = runPlaytests(p);
  assert.deepEqual(results.map((r) => r.ok), [true, true, false, true, true]);
  assert.match(results[2].message, /y > 100 m/);
});

test('a playtest fails when an always rule breaks along the way', () => {
  const p = build(`${BALL.replace('y >= 0 m }', 'y <= 3.5 m }')}
playtest "kick high" { hold kick for 1 s }`);
  const [r] = runPlaytests(p);
  assert.equal(r.ok, false);
  assert.match(r.message, /above the floor/);
});

const TUNNEL = `game "Tunnel" ship
input { right, boost }
state { x = 0 m; vx = 0 m/s }
tick {
  if right { vx += 20 m/s^2 * dt } else { vx = 0 m/s }
  let speed = if boost then vx * 6 else vx
  x += speed * dt
  // The wall is 20 cm thick, so a fast enough player skips right over it.
  if x > 9.8 m and x < 10 m { x = 9.8 m }
}
always "stays behind the wall" { x <= 10 m }
goal "reach the wall" { x > 9 m }
goal "impossible" { x < -5 m }
explore { bots 60; time 10 s }`;

test('bots find a tunnelling bug and shrink it to a short replay', () => {
  const p = build(TUNNEL);
  const r = explore(p);
  assert.equal(r.bugs.length, 1);
  const [bug] = r.bugs;
  assert.equal(bug.kind, 'rule');
  assert.equal(bug.label, 'stays behind the wall');
  assert.ok(bug.replay.ticks <= bug.foundAt, 'the replay is not longer than the original');
  assert.ok(bug.replay.ticks < 60 * 4, `replay is ${bug.replay.ticks} ticks`);
});

test('goals no bot reached are reported', () => {
  const r = explore(build(TUNNEL));
  assert.deepEqual(r.goals.map((g) => [g.label, g.reached > 0]), [['reach the wall', true], ['impossible', false]]);
});

test('exploring twice gives the same report', () => {
  const p = build(TUNNEL);
  assert.deepEqual(explore(p, { seed: 3 }), explore(p, { seed: 3 }));
});

test('a saved replay reproduces the bug on the same tick', () => {
  const p = build(TUNNEL);
  const saved = JSON.parse(JSON.stringify(explore(p).bugs[0].replay));
  const again = replay(p, saved);
  assert.equal(again.status, 'reproduced');
  assert.equal(again.tick, saved.bug.tick);
});

test('replaying against a fixed game says the bug is gone', () => {
  const saved = explore(build(TUNNEL)).bugs[0].replay;
  const fixed = build(TUNNEL.replace('if x > 9.8 m and x < 10 m', 'if x > 9.8 m'));
  assert.equal(replay(fixed, saved).status, 'fixed');
  assert.deepEqual(explore(fixed).bugs, []);
});

test('damaged or hostile replay files are refused', () => {
  const p = build(TUNNEL);
  const good = explore(p).bugs[0].replay;
  const bad = [null, 5, {}, { ...good, tape: 'x' }, { ...good, tape: [['right', 1e12]] }, { ...good, tape: [['nope', 3]] }, { ...good, tape: [['right', -1]] }, { ...good, seed: 'x' }];
  for (const file of bad) assert.throws(() => replay(p, file), /replay/i);
});

test('dividing by zero is caught and named', () => {
  const p = build(`game "nan" ship
input { right }
state { x = 0 m; push = 0 }
tick {
  if right { x += 1 m }
  push = 1 m / (x - 3 m)
}
always "ok" { true }`);
  const [bug] = explore(p, { bots: 20, seconds: 2 }).bugs;
  assert.equal(bug.kind, 'number');
  assert.equal(bug.label, 'push');
});

test('bugs that need no input at all are found', () => {
  const p = build(`game "falls" ship
state { y = 1 m }
tick { y -= 1 m/s * dt }
always "above" { y > 0 m }`);
  const [bug] = explore(p, { bots: 3, seconds: 5 }).bugs;
  assert.equal(bug.label, 'above');
  assert.equal(bug.replay.ticks, 60);
});

test('explore settings come from the file and can be overridden', () => {
  const p = build(TUNNEL);
  assert.equal(explore(p).bots, 60);
  assert.equal(explore(p, { bots: 5 }).bots, 5);
  assert.throws(() => explore(p, { bots: -1 }), /bots/);
  assert.throws(() => explore(p, { seconds: Number.NaN }), /seconds/);
});

test('tick rate changes dt', () => {
  const p = build(BALL.replace('input {', 'rate 120 Hz\ninput {'));
  assert.equal(p.rate, 120);
});

test('a forked game carries on exactly like the original', () => {
  const p = build(BALL.replace('y = 3 m', 'y = random(1 m, 5 m)').replace('vy = 4 m/s', 'vy = random(1 m/s, 9 m/s)'));
  const a = createSim(p, { seed: 5 });
  for (let i = 0; i < 40; i++) a.step({ kick: i === 20 });
  const b = a.fork();
  const go = (sim) => {
    for (let i = 0; i < 40; i++) sim.step({ kick: i % 15 === 0 });
    return sim.hash();
  };
  const first = go(a);
  assert.equal(go(b), first);
});

test('bots build on progress, so they can climb a level that random play cannot', async () => {
  const { readFileSync } = await import('node:fs');
  const p = build(readFileSync(new URL('../examples/gumtree-climb.koala', import.meta.url), 'utf8'));
  const r = explore(p);
  assert.deepEqual(r.bugs, []);
  const top = r.goals.find((g) => g.label === 'reach the leaves');
  assert.ok(top.reached > 0, 'no bot reached the leaves');
  assert.ok(top.fastest <= 60);
});
