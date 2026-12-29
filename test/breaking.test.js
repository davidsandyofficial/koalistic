// Things that break: how they are cut up, what it takes, and what happens to the pieces.
import test from 'node:test';
import assert from 'node:assert/strict';
import { compile, createSim } from '../src/index.js';
import { MATERIALS } from '../src/materials.js';
import { loadSim } from '../src/runtime.js';
import * as shapes from '../src/shapes.js';
import { cut } from '../src/shatter.js';

const build = (source) => {
  const { ok, diagnostics, program } = compile(source);
  assert.ok(ok, JSON.stringify(diagnostics, null, 1));
  return program;
};
const play = (source, options) => createSim(build(source), options);
const run = (sim, seconds) => {
  for (let i = 0; i < Math.round(seconds * sim.program.rate); i++) {
    sim.step({});
    const p = sim.problem();
    if (p) assert.fail(`${p.label} after ${sim.seconds} s`);
  }
  return sim;
};
const broken = (sim, name, i = 0) => sim.state[`$${name}`][i]['$ broken'] ?? 0;
const pieces = (sim) => sim.state['$ pieces'].filter((p) => p.$active);
const massOf = (sim, o) => sim.state.world.physics.bodies[o.b].mass;

// --- cutting ------------------------------------------------------------------------------

const SHAPES = {
  box: shapes.box(1, 0.6, 0.4), pane: shapes.box(1.2, 1, 0.006), plank: shapes.box(2, 0.03, 0.15), ball: shapes.sphere(0.3),
  post: shapes.cylinder(0.1, 1.2), cone: shapes.cone(0.3, 0.6), pill: shapes.capsule(0.2, 1),
  table: shapes.compound(shapes.box(1, 0.05, 1), [0, 0.5, 0], shapes.box(0.1, 0.5, 0.1), [0.4, 0.225, 0.4]),
};

test('the pieces fill the shape exactly, with nothing lost and nothing added', () => {
  for (const [name, shape] of Object.entries(SHAPES)) {
    for (const material of ['concrete', 'glass', 'oak', 'brick']) {
      const whole = shapes.solid(shape);
      const c = cut(shape, 20, MATERIALS.get(material), 1);
      const note = `${name} of ${material}`;
      assert.ok(c.pieces.length > 8 && c.pieces.length <= 24, `${note}: ${c.pieces.length} pieces`);
      const total = c.pieces.reduce((s, p) => s + p.volume, 0);
      assert.ok(Math.abs(total / whole.volume - 1) < 0.004, `${note}: ${total} of ${whole.volume}`);
      const middle = [0, 1, 2].map((k) => c.pieces.reduce((s, p) => s + p.centre[k] * p.volume, 0) / total);
      middle.forEach((v, k) => assert.ok(Math.abs(v - c.middle[k]) < 0.004, `${note}: middle ${middle} is not ${c.middle}`));
      for (const p of c.pieces) {
        const s = shapes.solid(p.shape);
        assert.ok(s.volume > 0 && Number.isFinite(s.radius), note);
        assert.ok(Math.abs(s.volume - p.volume) < 1e-9, note);
      }
    }
  }
});

test('every piece is held to its neighbours, and all of them to each other', () => {
  for (const [name, shape] of Object.entries(SHAPES)) {
    const c = cut(shape, 24, MATERIALS.get('concrete'), 3);
    const reached = new Set([0]);
    for (let grown = true; grown;) {
      grown = false;
      for (const l of c.links) if (reached.has(l.a) !== reached.has(l.b)) grown = !!reached.add(l.a).add(l.b);
    }
    assert.equal(reached.size, c.pieces.length, `${name}: only ${reached.size} of ${c.pieces.length} hang together`);
    assert.ok(c.links.every((l) => l.area > 0 && l.a < l.b), name);
  }
});

test('the same thing is always cut the same way, and another seed cuts it differently', () => {
  const again = (seed) => JSON.stringify(cut(SHAPES.box, 16, MATERIALS.get('granite'), seed).pieces.map((p) => p.centre));
  assert.equal(again(1), again(1));
  assert.notEqual(again(1), again(2));
});

test('bricks come apart along the mortar', () => {
  const c = cut(shapes.box(2.3, 1.536, 0.2), 60, MATERIALS.get('brick'), 1);
  for (const p of c.pieces) {
    const ys = p.shape.points.map((q) => q[1]);
    for (const y of [Math.min(...ys), Math.max(...ys)]) {
      const row = y / (0.92 / 12);
      assert.ok(Math.abs(row - Math.round(row)) < 0.02 || Math.abs(Math.abs(y) - 0.768) < 1e-6, `cut at ${y} m, row ${row}`);
    }
  }
});

test('wood splits along its grain', () => {
  const c = cut(shapes.box(2, 0.3, 0.3), 24, MATERIALS.get('oak'), 1);
  const long = c.pieces.map((p) => {
    const reach = (k) => Math.max(...p.shape.points.map((q) => q[k])) - Math.min(...p.shape.points.map((q) => q[k]));
    return reach(0) / Math.max(reach(1), reach(2));
  });
  assert.ok(long.reduce((a, b) => a + b) / long.length > 2, `splinters are only ${long.map((v) => v.toFixed(1))} times as long as wide`);
});

// --- what it takes ----------------------------------------------------------------------------

const WALL = (speed, more = '') => `game "Wall" sketch
rate 120 Hz
body Floor { shape = ground(); material = concrete; fixed = true }
body Wall { shape = box(2.3 m, 1.84 m, 0.2 m); material = brick; pieces = 60; position = vec3(0 m, 0.92 m, 0 m); fixed = true }
body Ball { shape = sphere(0.11 m); material = steel; position = vec3(0 m, 1.2 m, 1.5 m); velocity = vec3(0 m/s, 0 m/s, -(${speed} m/s)) }
state { gone = 0; touched = false }
tick { gone = broken(Wall); if touching(Ball, Wall) { touched = true } ${more} }`;

test('a gentle knock leaves a brick wall alone, and a hard one goes through it', () => {
  const soft = run(play(WALL(1.5)), 1.5);
  assert.equal(broken(soft, 'Wall'), 0);
  assert.equal(soft.read('Wall.active'), true);
  assert.equal(soft.read('touched'), true);
  const hard = run(play(WALL(12)), 1.5);
  assert.ok(broken(hard, 'Wall') > 0.01, 'nothing came loose');
  assert.ok(broken(hard, 'Wall') < 0.5, `the whole wall fell: ${broken(hard, 'Wall')}`);
  assert.equal(hard.read('gone'), broken(hard, 'Wall'));
  assert.equal(hard.read('Wall.active'), false);
  assert.equal(hard.read('touched'), true, 'touching() has to notice the pieces too');
});

test('breaking costs the ball its speed', () => {
  const through = (material) => {
    const sim = run(play(`game "Pane" sketch
rate 120 Hz
world { gravity = 0 m/s^2; air = 0 kg/m^3 }
body Pane { shape = box(1 m, 1 m, 6 mm); material = ${material}; pieces = 40; fixed = true }
body Ball { shape = sphere(0.04 m); material = steel; position = vec3(0 m, 0 m, 0.5 m); velocity = vec3(0 m/s, 0 m/s, -(10 m/s)) }
tick {}`), 0.3);
    return -sim.read('Ball.velocity.z');
  };
  const glass = through('glass');
  assert.ok(glass > 5 && glass < 9.99, `a steel ball went through glass at ${glass} m/s`);
  assert.ok(through('steel') < 0, 'a steel ball went through steel');
});

test('some things are too tough to break', () => {
  for (const material of ['rubber', 'steel', 'leather']) {
    const sim = run(play(`game "Tough" sketch
rate 120 Hz
body Floor { shape = ground(); material = concrete; fixed = true }
body Lump { shape = box(0.3 m, 0.3 m, 0.3 m); material = ${material}; pieces = 12; position = vec3(0 m, 20 m, 0 m) }
tick {}`), 3);
    assert.equal(broken(sim, 'Lump'), 0, material);
  }
});

const POT = (height) => `game "Pot" sketch
rate 120 Hz
body Floor { shape = ground(); material = concrete; fixed = true }
body Pot { shape = cylinder(0.08 m, 0.2 m); material = ceramic; pieces = 14; position = vec3(0 m, ${height} m, 0 m); spin = vec3(1, 0.4, 2) }
tick {}`;

test('a pot survives a short drop and shatters from a tall one, and the pieces come to rest', () => {
  assert.equal(broken(run(play(POT(0.2)), 2), 'Pot'), 0);
  const sim = run(play(POT(5)), 6);
  assert.ok(broken(sim, 'Pot') > 0.3, `only ${broken(sim, 'Pot')} broke off`);
  const loose = pieces(sim);
  assert.ok(loose.length > 3, `${loose.length} pieces`);
  const { physics } = sim.state.world;
  const total = loose.reduce((s, p) => s + physics.bodies[p.b].mass, 0);
  assert.ok(Math.abs(total / massOf(sim, sim.state.$Pot[0]) - 1) < 0.005, 'weight was lost');
  for (const p of loose) {
    assert.ok(p.$position[1] > 0 && p.$position[1] < 0.3, `a piece ended up at ${p.$position}`);
    assert.ok(Math.hypot(...p.$velocity) < 0.05, `a piece still moves at ${p.$velocity}`);
  }
});

test('a thing that breaks in mid-air carries on as before: same weight, same momentum, same spin', () => {
  const sim = play(`game "Space" sketch
rate 120 Hz
world { gravity = 0 m/s^2; air = 0 kg/m^3 }
body Rock { shape = box(0.8 m, 0.5 m, 0.4 m); material = granite; pieces = 20; velocity = vec3(3 m/s, 1 m/s, 0 m/s); spin = vec3(0.4, 2, 1) }
state { now = false }
tick { if now { smash(Rock, Rock.position, 1e6 J); now = false } }`);
  const about = (list) => {
    const { physics } = sim.state.world;
    const P = [0, 0, 0];
    const L = [0, 0, 0];
    for (const o of list) {
      const { mass, I } = physics.bodies[o.b];
      const [p, v, q, w] = [o.$position, o.$velocity, o.$facing, o.$spin];
      for (let k = 0; k < 3; k++) {
        P[k] += mass * v[k];
        L[k] += mass * (p[(k + 1) % 3] * v[(k + 2) % 3] - p[(k + 2) % 3] * v[(k + 1) % 3]);
      }
      const turn = (r, s) => {
        const [x, y, z, c] = [r[0] * s, r[1] * s, r[2] * s, r[3]];
        return (u) => {
          const t = [2 * (y * u[2] - z * u[1]), 2 * (z * u[0] - x * u[2]), 2 * (x * u[1] - y * u[0])];
          return [u[0] + c * t[0] + y * t[2] - z * t[1], u[1] + c * t[1] + z * t[0] - x * t[2], u[2] + c * t[2] + x * t[1] - y * t[0]];
        };
      };
      const l = turn(q, -1)(w);
      const h = turn(q, 1)([0, 3, 6].map((r) => I[r] * l[0] + I[r + 1] * l[1] + I[r + 2] * l[2]));
      h.forEach((x, k) => { L[k] += x; });
    }
    return [...P, ...L];
  };
  run(sim, 0.25);
  const before = about([sim.state.$Rock[0]]);
  sim.state.$now = true;
  sim.program.tick(sim.state, [[]], [[]], () => 0); // the act alone, without moving on
  const after = about(pieces(sim));
  assert.ok(pieces(sim).length > 10);
  before.forEach((v, k) => assert.ok(Math.abs(v - after[k]) < 0.01 * Math.hypot(...before), `${k}: ${v} became ${after[k]}`));
});

test('damage adds up', () => {
  const hits = (n) => {
    const sim = play(`game "Taps" sketch
rate 60 Hz
world { gravity = 0 m/s^2 }
body Block { shape = box(0.4 m, 0.4 m, 0.4 m); material = concrete; pieces = 12 }
state { left = ${n} }
tick { if left > 0 { smash(Block, vec3(0.2 m, 0.2 m, 0.2 m), 60 J); left -= 1 } }`);
    return broken(run(sim, 1), 'Block');
  };
  assert.equal(hits(1), 0);
  assert.ok(hits(12) > 0, 'twelve taps did no more than one');
});

// --- holding up ---------------------------------------------------------------------------------

test('a wall stays up while its foot holds, and what loses its hold falls', () => {
  const at = (y) => run(play(`game "Foot" sketch
rate 120 Hz
body Floor { shape = ground(); material = concrete; fixed = true }
body Wall { shape = box(1.84 m, 1.84 m, 0.2 m); material = brick; pieces = 48; position = vec3(0 m, 0.92 m, 0 m); fixed = true }
tick { if time < 0.5 s and every(1 / 60 Hz) { for i in 0..12 { smash(Wall, vec3(-0.9 m + i * 0.15 m, ${y} m, 0 m), 500 J) } } }`), 3);
  const foot = at(0.05);
  const top = at(1.8);
  assert.ok(broken(foot, 'Wall') > 0.95, `the wall floats: ${broken(foot, 'Wall')}`);
  assert.ok(broken(top, 'Wall') < 0.5, `losing the top brought down ${broken(top, 'Wall')}`);
  const highest = Math.max(...pieces(foot).map((p) => p.$position[1]));
  assert.ok(highest < 1.6, `something still hangs at ${highest} m`);
});

test('a roof falls when the last wall under it goes', () => {
  const sim = play(`game "Roof" sketch
rate 120 Hz
body Floor { shape = ground(); material = concrete; fixed = true }
body Wall[2] { shape = box(0.2 m, 2 m, 2 m); material = concrete; pieces = 16; position = vec3(-1 m + index * 2 m, 1 m, 0 m); fixed = true }
body Roof { shape = box(2.4 m, 0.2 m, 2.4 m); material = concrete; pieces = 20; position = vec3(0 m, 2.1 m, 0 m); fixed = true }
state { hit = 0 }
tick { if hit > 0 { smash(Wall[hit - 1], Wall[hit - 1].position, 1e6 J); clear(Wall[hit - 1]); hit = 0 } }`);
  run(sim, 0.3);
  sim.state.$hit = 1;
  run(sim, 2);
  assert.ok(broken(sim, 'Wall', 0) > 0.9);
  assert.equal(sim.read('Roof.fixed'), true, 'the other wall still holds it');
  sim.state.$hit = 2;
  run(sim, 3);
  const still = sim.state.$Roof[0].$active && sim.state.$Roof[0].$position[1] > 1.5;
  assert.ok(!still, `the roof hangs in the air at ${sim.read('Roof.position.y')}`);
});

test('a thing falls when the game takes away what it stands on', () => {
  const sim = play(`game "Shelf" sketch
rate 120 Hz
body Floor { shape = ground(); material = concrete; fixed = true }
body Leg { shape = box(0.2 m, 1 m, 0.2 m); material = steel; position = vec3(0 m, 0.5 m, 0 m); fixed = true }
body Slab { shape = box(1 m, 0.1 m, 1 m); material = concrete; pieces = 10; position = vec3(0 m, 1.05 m, 0 m); fixed = true }
state { go = false }
tick { if go { Leg.active = false } }`);
  run(sim, 0.5);
  assert.equal(sim.read('Slab.position.y'), 1.05);
  sim.state.$go = true;
  run(sim, 2);
  assert.ok(sim.read('Slab.position.y') < 0.2 || broken(sim, 'Slab') > 0, 'the slab hangs in the air');
});

test('a pane in a frame is held all round, so only what is hit falls out', () => {
  const sim = run(play(`game "Window" sketch
rate 120 Hz
body Sill { shape = box(1.4 m, 0.1 m, 0.1 m); material = oak; position = vec3(0 m, 0.95 m, 0 m); fixed = true }
body Head { shape = box(1.4 m, 0.1 m, 0.1 m); material = oak; position = vec3(0 m, 2.05 m, 0 m); fixed = true }
body Pane { shape = box(1.2 m, 1 m, 6 mm); material = glass; pieces = 40; position = vec3(0 m, 1.5 m, 0 m); fixed = true }
body Pebble { shape = sphere(0.03 m); material = rock; position = vec3(0 m, 1.5 m, 1 m); velocity = vec3(0 m/s, 0.5 m/s, -(9 m/s)) }
tick {}`), 1.5);
  assert.ok(broken(sim, 'Pane') > 0.02 && broken(sim, 'Pane') < 1, `${broken(sim, 'Pane')}`);
  assert.ok(sim.read('Pebble.position.z') < -0.5, 'the pebble bounced off');
});

// --- playing on ------------------------------------------------------------------------------------

test('replays, copies and saves are exact while things break', () => {
  const source = WALL(14);
  const [a, b] = [play(source), play(source)];
  run(a, 0.2);
  run(b, 0.2);
  assert.ok(broken(a, 'Wall') > 0);
  assert.equal(a.hash(), b.hash());
  const copy = a.fork();
  const saved = JSON.parse(JSON.stringify(b.save()));
  run(a, 0.6);
  run(copy, 0.6);
  const loaded = run(loadSim(b.program, saved), 0.6);
  assert.equal(copy.hash(), a.hash(), 'the copy went another way');
  assert.equal(loaded.hash(), a.hash(), 'the save went another way');
  // The pieces are part of the fingerprint, so online play notices when they differ.
  const before = a.hash();
  const p = pieces(a)[0];
  p.$position = [p.$position[0] + 1e-9, p.$position[1], p.$position[2]];
  assert.notEqual(a.hash(), before);
});

test('switching a broken thing on again mends it, and clear takes its pieces away', () => {
  const sim = play(`game "Again" sketch
rate 120 Hz
body Floor { shape = ground(); material = concrete; fixed = true }
body Pot { shape = cylinder(0.08 m, 0.2 m); material = ceramic; pieces = 14; position = vec3(0 m, 1 m, 0 m) }
input { mend, tidy }
tick {
  if time < 0.1 s { smash(Pot, Pot.position, 1e4 J) }
  if tidy.pressed { clear(Pot) }
  if mend.pressed { Pot.active = true; Pot.position = vec3(0 m, 0.1 m, 0 m); Pot.velocity = vec3(0 m/s, 0 m/s, 0 m/s) }
}`);
  run(sim, 1);
  assert.equal(broken(sim, 'Pot') > 0.5, true);
  assert.ok(pieces(sim).length > 5);
  sim.step({ tidy: true });
  assert.equal(pieces(sim).length, 0);
  assert.equal(broken(sim, 'Pot') > 0.5, true, 'cleared is not mended');
  sim.step({ mend: true });
  run(sim, 0.5);
  assert.equal(broken(sim, 'Pot'), 0);
  assert.equal(pieces(sim).length, 0);
  assert.ok(Math.abs(sim.read('Pot.position.y') - 0.1) < 0.01);
});

test('a blast throws things about and breaks what is near', () => {
  const sim = run(play(`game "Bang" sketch
rate 120 Hz
body Floor { shape = ground(); material = concrete; fixed = true }
body Crate[2] { shape = box(0.5 m, 0.5 m, 0.5 m); material = concrete; pieces = 12; position = vec3(1 m + index * 30 m, 0.25 m, 0 m) }
body Ball { shape = sphere(0.2 m); material = rubber; position = vec3(-1 m, 0.2 m, 0 m) }
state { done = false }
tick { if not done { blast(vec3(0 m, 0.3 m, 0 m), 400 kJ); done = true } }`), 0.5);
  assert.ok(broken(sim, 'Crate', 0) > 0.3);
  assert.equal(broken(sim, 'Crate', 1), 0);
  assert.ok(sim.read('Ball.position.x') < -2, `the ball only got to ${sim.read('Ball.position.x')}`);
});

test('the picture shows the pieces, in the colours of what broke', () => {
  const sim = play(WALL(14));
  const whole = sim.scene();
  run(sim, 0.4);
  const { bodies } = sim.scene();
  const shown = bodies.filter((b) => b.shape.kind === 'shard');
  assert.equal(whole.bodies.some((b) => b.shape.kind === 'shard'), false);
  const faces = shown.reduce((s, b) => s + b.shape.faces.length, 0);
  assert.ok(shown.length > 5 && faces > 100, `${shown.length} pieces with ${faces} faces drawn`);
  assert.ok(shown.every((b) => b.material === 'brick' && b.name.startsWith('Wall')));
  assert.equal(bodies.some((b) => b.name === 'Wall[0]' && b.shape.kind === 'box'), false);
  assert.equal(new Set(bodies.map((b) => b.id)).size, bodies.length, 'two things have the same number');
});

test('breaking is checked like the rest of the language', () => {
  const codes = (line, field = 'pieces = 10') => compile(`game "T" sketch
rate 60 Hz
material weak { like = glass; toughness = 5 J/m^2 }
body Box { shape = box(1 m, 1 m, 1 m); ${field}; material = weak }
state { n = 0; b = false }
tick { ${line} }`).diagnostics.map((d) => d.code);
  assert.deepEqual(codes('n = broken(Box); smash(Box, Box.position, 5 J); blast(Box.position, 5 kJ); clear(Box)'), []);
  assert.deepEqual(codes('b = broken(Box) > 0.5'), []);
  assert.ok(codes('smash(Box, Box.position, 5 N)').length > 0);
  assert.ok(codes('Box.pieces = 3').length > 0, 'pieces can not change later');
  assert.ok(codes('', 'pieces = 3 kg').length > 0);
});

test('splinters never fly off faster than what hit them could throw them, even without air', () => {
  // A long splinter that spins fast used to gain speed out of nothing.
  for (const [across, fast] of [[0, 26], [0.2, 34]]) {
    const { program } = compile(`game "Splinters" sketch
rate 60 Hz
world { air = 0 kg/m^3 }
material Bubble { like = glass; friction = 0; bounce = 0.04; stiffness = 1 MPa; rolling = 0 }
body Slope { shape = box(3.2 m, 1.2 m, 30 m); material = walnut; position = vec3(0 m, -0.6 m, 0 m); facing = pitch(-0.22 rad); fixed = true }
body Pane { shape = box(3 m, 2 m, 6 mm); material = oak; position = vec3(0 m, 1.02 m, 0 m); facing = pitch(-0.22 rad); pieces = 36; fixed = true }
body Ball { shape = sphere(0.9 m); material = Bubble; mass = 900 kg; position = vec3(${across} m, 1.65 m, 3 m); velocity = vec3(0 m/s, -(6 m/s), -(${fast} m/s)) }`);
    const sim = createSim(program);
    let top = 0;
    for (let i = 0; i < 50 && top < 1e4; i++) {
      sim.step({});
      for (const o of sim.state.world.bodies) if (o.$active) top = Math.max(top, Math.hypot(...o.$velocity));
    }
    assert.ok(sim.read('Pane.position') && top < fast * 4, `a piece reached ${Math.round(top)} m/s`);
  }
});
