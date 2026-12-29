// The physics, checked against formulas from any mechanics textbook.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MATERIALS } from '../src/materials.js';
import { about, inverse, rotate, yaw } from '../src/maths.js';
import { SLOTS, createPhysics, surroundings } from '../src/physics.js';
import * as shapes from '../src/shapes.js';

const DT = 1 / 120;
const mat = (name, more = {}) => ({ ...MATERIALS.get(name), ...more });
const body = (shape, material, more = {}) => ({ shape, material: typeof material === 'string' ? mat(material) : material, more });

/** A tiny world for one experiment. */
function lab(things, { links = [], ...env } = {}) {
  const physics = createPhysics(things.map(({ shape, material, more }) => ({ shape, material, mass: more.mass })), links);
  const list = things.map(({ more }) => ({
    $position: more.at ?? [0, 0, 0], $velocity: more.velocity ?? [0, 0, 0], $facing: more.facing ?? [0, 0, 0, 1], $spin: more.spin ?? [0, 0, 0],
    $active: more.active ?? true, $fixed: more.fixed ?? false, $upright: more.upright ?? false, $ghost: more.ghost ?? false,
  }));
  let state = physics.start(list);
  let ticks = 0;
  const world = {
    physics, list,
    get state() { return state; },
    get time() { return ticks * DT; },
    run(seconds, each) {
      for (let i = Math.round(seconds / DT); i > 0; i--) {
        each?.(world);
        physics.step(state, list, surroundings({ air: 0, ...env }, ticks * DT), DT);
        ticks++;
      }
      return world;
    },
    swap(next) { state = next; },
  };
  return world;
}
const close = (value, want, share, what) => assert.ok(Math.abs(value - want) <= Math.abs(want) * share, `${what}: got ${value}, the formula says ${want}`);
/** Height, speed and spin, added up in joules. */
const energy = (w) => w.list.reduce((sum, b, i) => {
  if (b.$fixed) return sum;
  const { mass, solid } = w.physics.bodies[i];
  const spin = rotate(inverse(b.$facing), b.$spin);
  const turning = [0, 1, 2].reduce((t, r) => t + spin[r] * (solid.spread[r * 3] * spin[0] + solid.spread[r * 3 + 1] * spin[1] + solid.spread[r * 3 + 2] * spin[2]), 0);
  return sum + mass * (9.81 * b.$position[1] + (b.$velocity.reduce((t, v) => t + v * v, 0) + turning) / 2);
}, 0);
const floor = () => body(shapes.ground(), 'concrete', { fixed: true });

test('a thrown ball follows the exact curve', () => {
  const w = lab([body(shapes.sphere(0.1), 'steel', { at: [0, 100, 0], velocity: [12, 9, -3] })]).run(3);
  const [x, y, z] = w.list[0].$position;
  assert.ok(Math.abs(x - 36) < 1e-9 && Math.abs(z + 9) < 1e-9);
  assert.ok(Math.abs(y - (100 + 27 - 0.5 * 9.81 * 9)) < 1e-9, `${y}`);
});

test('a falling ball reaches its real terminal speed', () => {
  // v = sqrt(2 m g / (rho Cd A)) for a tennis ball sized sphere
  const w = lab([body(shapes.sphere(0.033), mat('tennis', { density: 380 }), { at: [0, 2000, 0] })], { air: 1.2 }).run(20);
  const { mass } = w.physics.bodies[0];
  close(-w.list[0].$velocity[1], Math.sqrt((2 * mass * 9.81) / (1.2 * 0.47 * Math.PI * 0.033 ** 2)), 0.005, 'terminal speed');
});

test('a spinning ball curves the right way', () => {
  // Thrown towards -z with topspin about -x, it should dip below a ball without spin.
  const go = (spin) => lab([body(shapes.sphere(0.11), 'leather', { mass: 0.43, at: [0, 5, 0], velocity: [0, 0, -25], spin })], { air: 1.2 }).run(0.8).list[0].$position;
  const plain = go([0, 0, 0]);
  assert.ok(go([-50, 0, 0])[1] < plain[1] - 0.2, 'topspin dips');
  assert.ok(go([0, 50, 0])[0] < plain[0] - 0.2, 'sidespin curves left');
});

test('a block on a slope slides exactly when friction says so', () => {
  const slope = (degrees) => {
    const angle = (degrees * Math.PI) / 180;
    const tilt = about([0, 0, 1], -angle);
    const m = mat('oak', { friction: 0.5, bounce: 0 });
    const up = [Math.sin(angle), Math.cos(angle)];
    const w = lab([body(shapes.ground(), m, { fixed: true, facing: tilt }), body(shapes.box(0.4, 0.2, 0.4), m, { at: [up[0] * 0.1, up[1] * 0.1, 0], facing: tilt })]).run(1);
    return Math.hypot(...w.list[1].$velocity);
  };
  assert.ok(slope(25) < 0.01, 'tan 25 deg is less than 0.5, so it holds');
  const angle = Math.PI / 6;
  close(slope(30), 9.81 * (Math.sin(angle) - 0.5 * Math.cos(angle)), 0.03, 'speed after 1 s at 30 degrees');
});

test('a ball rolls down a slope at five sevenths of the frictionless rate', () => {
  const angle = (20 * Math.PI) / 180;
  const m = mat('rubber', { roll: 0, bounce: 0 });
  const tilt = about([0, 0, 1], -angle);
  const w = lab([body(shapes.ground(), m, { fixed: true, facing: tilt }), body(shapes.sphere(0.2), m, { at: [Math.sin(angle) * 0.2, Math.cos(angle) * 0.2, 0] })]).run(1.5);
  close(Math.hypot(...w.list[1].$velocity), (5 / 7) * 9.81 * Math.sin(angle) * 1.5, 0.01, 'rolling speed');
});

test('a dropped ball bounces to e squared of its height', () => {
  const m = mat('rubber', { bounce: 0.8 });
  const w = lab([body(shapes.ground(), m, { fixed: true }), body(shapes.sphere(0.1), m, { at: [0, 2.1, 0] })]);
  let top = 0;
  w.run(0.7);
  w.run(1, () => { top = Math.max(top, w.list[1].$position[1] - 0.1); });
  close(top, 0.64 * 2, 0.03, 'bounce height');
});

test('a pendulum keeps time', () => {
  const L = 2;
  const swing = 0.3;
  const w = lab([body(shapes.sphere(0.05), 'steel', { at: [L * Math.sin(swing), 5 - L * Math.cos(swing), 0] })], { links: [{ kind: 'rope', a: 0, b: -1, point: [0, 5, 0], length: L }] });
  const crossings = [];
  let before = 1;
  w.run(15, () => {
    const x = w.list[0].$position[0];
    if (before > 0 && x <= 0) crossings.push(w.time);
    before = x;
  });
  const period = (crossings.at(-1) - crossings[0]) / (crossings.length - 1);
  close(period, 2 * Math.PI * Math.sqrt(L / 9.81) * (1 + swing ** 2 / 16), 0.01, 'period');
});

test('a mass on a spring keeps time', () => {
  const k = 200;
  const w = lab([body(shapes.sphere(0.05), 'steel', { mass: 2, at: [0, 0.7, 0] })], { gravity: 0, links: [{ kind: 'spring', a: 0, b: -1, point: [0, 2, 0], length: 1, stiffness: k, damping: 0 }] });
  const crossings = [];
  let before = -1;
  w.run(4, () => {
    const off = 2 - w.list[0].$position[1] - 1;
    if (before > 0 && off <= 0) crossings.push(w.time);
    before = off;
  });
  close((crossings.at(-1) - crossings[0]) / (crossings.length - 1), 2 * Math.PI * Math.sqrt(2 / k), 0.02, 'period');
});

test('two balls that collide keep their momentum and most of their energy', () => {
  const m = mat('steel', { bounce: 1, friction: 0 });
  const w = lab([body(shapes.sphere(0.1), m, { mass: 1, at: [-1, 0, 0], velocity: [3, 0, 0] }), body(shapes.sphere(0.1), m, { mass: 3, at: [0, 0.05, 0] })], { gravity: 0 }).run(1);
  const [a, b] = w.list.map((o) => o.$velocity);
  assert.ok(Math.abs(a[0] + 3 * b[0] - 3) < 1e-9 && Math.abs(a[1] + 3 * b[1]) < 1e-9, 'momentum');
  close(0.5 * (a[0] ** 2 + a[1] ** 2) + 1.5 * (b[0] ** 2 + b[1] ** 2), 4.5, 0.01, 'energy');
});

test('a spinning T-handle flips over in free fall, as it does on the space station', () => {
  const w = lab([body(shapes.box(0.4, 0.1, 0.2), 'steel', { spin: [0.01, 0.01, 12] })], { gravity: 0 });
  const { I } = w.physics.bodies[0];
  const energy = () => {
    const [x, y, z, q] = w.list[0].$facing;
    const back = (v) => {
      const t = [2 * (-y * v[2] + z * v[1]), 2 * (-z * v[0] + x * v[2]), 2 * (-x * v[1] + y * v[0])];
      return [v[0] + q * t[0] - y * t[2] + z * t[1], v[1] + q * t[1] - z * t[0] + x * t[2], v[2] + q * t[2] - x * t[1] + y * t[0]];
    };
    const l = back(w.list[0].$spin);
    return 0.5 * (I[0] * l[0] ** 2 + I[4] * l[1] ** 2 + I[8] * l[2] ** 2);
  };
  const before = energy();
  let low = 1;
  w.run(20, () => {
    const [x, y] = w.list[0].$facing;
    low = Math.min(low, 1 - 2 * (x * x + y * y)); // which way its own z axis points
  });
  // For a box this shape z is the middle axis, so it cannot stay put.
  assert.ok(I[0] < I[8] === I[8] < I[4], 'z is the middle axis');
  assert.ok(low < -0.9, `it should flip, got ${low}`);
  close(energy(), before, 0.01, 'energy after 20 s');
});

test('a tower of ten boxes stands still and falls asleep', () => {
  const things = [floor()];
  for (let i = 0; i < 10; i++) things.push(body(shapes.box(0.5, 0.5, 0.5), 'oak', { at: [0, 0.25 + i * 0.5, 0], facing: yaw(i * 0.05) }));
  const w = lab(things).run(5);
  const top = w.list[10].$position;
  assert.ok(Math.abs(top[1] - 4.75) < 0.02 && Math.hypot(top[0], top[2]) < 0.02, `top box is at ${top}`);
  assert.ok(w.state.group[10] >= 0, 'it sleeps');
  const before = w.list[10].$position;
  w.run(1);
  assert.equal(w.list[10].$position, before);
});

test('a heap of capsules and cylinders does not sink or explode', () => {
  const things = [floor()];
  for (let i = 0; i < 12; i++) things.push(body(i % 2 ? shapes.capsule(0.15, 0.7) : shapes.cylinder(0.2, 0.4), 'pine', { at: [(i % 4) * 0.35, 0.6 + i * 0.35, (i % 3) * 0.3], facing: about([1, 0.3, 0], i) }));
  const w = lab(things);
  // Knocks and friction use energy up, and nothing here can add any.
  let before = energy(w);
  for (let i = 0; i < 80; i++) {
    const now = energy(w.run(0.1));
    assert.ok(now < before * 1.004 + 0.05, `energy rose from ${before} J to ${now} J after ${w.time.toFixed(1)} s`);
    before = now;
  }
  for (const b of w.list.slice(1)) assert.ok(b.$position[1] > 0.13, `sank to ${b.$position}`);
});

test('nothing gains energy, whatever falls on whatever', () => {
  const kinds = [shapes.box(0.5, 0.3, 0.7), shapes.sphere(0.25), shapes.capsule(0.12, 0.8), shapes.cylinder(0.1, 0.9), shapes.cone(0.3, 0.7), shapes.compound(shapes.box(0.6, 0.1, 0.1), [0, 0, 0], shapes.box(0.1, 0.6, 0.1), [0.25, 0.2, 0])];
  for (const material of ['steel', 'rubber', 'pine']) {
    const things = [floor()];
    kinds.forEach((shape, i) => things.push(body(shape, material, { at: [(i % 2) * 0.4, 1 + i * 0.9, (i % 3) * 0.3], facing: about([1, 2, 3], i + 0.5), spin: [i, 3 - i, 2] })));
    const w = lab(things);
    let before = energy(w);
    for (let i = 0; i < 60; i++) {
      const now = energy(w.run(0.1));
      assert.ok(now < before * 1.004 + 0.05, `${material}: energy rose from ${before} J to ${now} J after ${w.time.toFixed(1)} s`);
      before = now;
    }
  }
});

test('a fast bullet does not pass through a thin wall', () => {
  for (const shape of [shapes.sphere(0.02), shapes.box(0.03, 0.03, 0.03), shapes.capsule(0.01, 0.05)]) {
    const w = lab([body(shapes.box(0.05, 3, 3), 'steel', { fixed: true }), body(shape, 'steel', { at: [-3, 0.1, 0.2], velocity: [250, 0, 0] })], { gravity: 0 }).run(0.5);
    assert.ok(w.list[1].$position[0] < 0, `${shape.kind} got through to ${w.list[1].$position}`);
  }
});

test('oak floats with as much under water as its density says, and steel sinks', () => {
  const w = lab([body(shapes.box(1, 0.4, 1), 'oak', { at: [0, 0.5, 0] }), body(shapes.sphere(0.2), 'steel', { at: [5, 0, 0] })], { water: 0 }).run(12);
  const under = 0.2 - w.list[0].$position[1];
  close(under / 0.4, 0.72, 0.03, 'share under water');
  assert.ok(w.list[1].$position[1] < -5);
});

test('hinges, welds and motors hold together', () => {
  const door = lab([body(shapes.box(1, 2, 0.05), 'oak', { at: [0.5, 1, 0], velocity: [0, 0, 1], spin: [0, -2, 0] })], { gravity: 9.81, links: [{ kind: 'hinge', a: 0, b: -1, at: [0, 1, 0], axis: [0, 1, 0] }] }).run(5);
  const [x, y, z] = door.list[0].$position;
  assert.ok(Math.abs(Math.hypot(x, z) - 0.5) < 0.005 && Math.abs(y - 1) < 0.005, `door hangs at ${door.list[0].$position}`);
  assert.ok(Math.abs(door.list[0].$facing[0]) < 0.003 && Math.abs(door.list[0].$facing[2]) < 0.003, 'door stays upright');

  const beam = lab([body(shapes.box(0.2, 0.2, 0.2), 'steel', { fixed: true, at: [0, 2, 0] }), body(shapes.box(1, 0.1, 0.1), 'oak', { at: [0.6, 2, 0] })], { links: [{ kind: 'weld', a: 0, b: 1, at: [0.1, 2, 0] }] }).run(3);
  assert.ok(Math.abs(beam.list[1].$position[1] - 2) < 0.01, `beam sags to ${beam.list[1].$position}`);

  const fan = lab([body(shapes.box(1, 0.1, 0.1), 'oak', { at: [0, 0, 0] })], { links: [{ kind: 'hinge', a: 0, b: -1, at: [0, 0, 0], axis: [0, 0, 1] }] });
  fan.physics.control(fan.state, 0, SLOTS.speed, -5);
  fan.physics.control(fan.state, 0, SLOTS.power, 50);
  fan.run(3);
  close(Math.abs(fan.list[0].$spin[2]), 5, 0.01, 'motor speed');
});

test('a car drives, turns and stops at a distance real tyres would need', () => {
  const wheels = [[-0.8, -0.3, -1.3], [0.8, -0.3, -1.3], [-0.8, -0.3, 1.3], [0.8, -0.3, 1.3]];
  const car = body(shapes.box(1.8, 0.5, 4.2), 'steel', { mass: 1400, at: [0, 0.9, 0] });
  const road = body(shapes.ground(), 'asphalt', { fixed: true });
  const links = wheels.map((at) => ({ kind: 'wheel', a: 1, b: -1, at, radius: 0.33, travel: 0.25, stiffness: 45000, damping: 3500, weight: 20, share: 4 }));
  const w = lab([road, car], { links, air: 1.2 }).run(1.5);
  const set = (i, slot, value) => w.physics.control(w.state, i, slot, value);
  const settle = w.list[1].$position[1];
  assert.ok(Math.hypot(...w.list[1].$velocity) < 0.02, `parked car creeps at ${w.list[1].$velocity}`);
  assert.ok(settle > 0.5 && settle < 0.95, `rides at ${settle}`);
  w.run(8, () => { for (const i of [2, 3]) set(i, SLOTS.drive, 500); });
  const speed = -w.list[1].$velocity[2];
  assert.ok(speed > 12 && speed < 22, `drives at ${speed}`);
  const from = w.list[1].$position[2];
  w.run(6, () => { for (let i = 0; i < 4; i++) { set(i, SLOTS.drive, 0); set(i, SLOTS.brake, 4000); } });
  assert.ok(Math.hypot(...w.list[1].$velocity) < 0.1, 'stops');
  const grip = Math.sqrt(1.1 * 0.85) * 1.05;
  close(from - w.list[1].$position[2], speed ** 2 / (2 * grip * 9.81), 0.35, 'braking distance');
});

test('slim round things rock and come to rest, whichever way round they are listed', () => {
  // With four support points a round base gained energy from its own wobble, and fell over.
  for (const first of ['floor', 'pin']) {
    for (const [r, h, tilt] of [[0.03, 0.38, 3], [0.03, 0.38, 5], [0.05, 0.2, 8], [0.3, 0.9, 12]]) {
      const pin = body(shapes.cylinder(r, h), 'oak', { at: [0, h / 2 + r * Math.sin((tilt * Math.PI) / 180), 0], facing: [0, 0, Math.sin((tilt * Math.PI) / 360), Math.cos((tilt * Math.PI) / 360)] });
      const base = body(shapes.box(4, 0.2, 4), 'oak', { at: [0, -0.1, 0], fixed: true });
      const w = lab(first === 'floor' ? [base, pin] : [pin, base], { air: 1.2 }).run(6);
      const o = w.list[first === 'floor' ? 1 : 0];
      const up = 1 - 2 * (o.$facing[0] ** 2 + o.$facing[2] ** 2);
      const note = `${first} first, radius ${r}, ${tilt} degrees`;
      assert.ok(up > 0.9995, `${note}: leans ${(Math.acos(Math.min(1, up)) * 57.3).toFixed(2)} degrees`);
      assert.ok(Math.hypot(...o.$spin) < 0.02, `${note}: still turns at ${Math.hypot(...o.$spin)}`);
    }
  }
});

test('a barrel on its side rolls to a stop, sooner on sand than on steel', () => {
  const roll = (ground) => {
    const w = lab([body(shapes.box(200, 0.2, 200), ground, { at: [0, -0.1, 0], fixed: true }), body(shapes.cylinder(0.3, 0.9), 'oak', { at: [0, 0.3, 0], facing: [0, 0, Math.SQRT1_2, Math.SQRT1_2], velocity: [0, 0, -2], spin: [-2 / 0.3, 0, 0] })], { air: 1.2 }).run(12);
    return -w.list[1].$position[2];
  };
  const [sand, steel] = [roll('sand'), roll('steel')];
  assert.ok(sand > 0.3 && sand < 4, `rolled ${sand} m on sand`);
  assert.ok(steel > sand * 2, `rolled ${steel} m on steel and ${sand} m on sand`);
});

test('the same start gives the same bits, and a copy carries on identically', () => {
  const things = [floor()];
  for (let i = 0; i < 20; i++) things.push(body(i % 3 ? shapes.box(0.3, 0.4, 0.5) : shapes.sphere(0.25), 'pine', { at: [(i % 3) * 0.4, 1 + i * 0.5, (i % 2) * 0.3], spin: [i, 1, 2] }));
  const a = lab(things).run(2);
  const b = lab(things).run(2);
  assert.deepEqual(a.list, b.list);
  const saved = a.physics.copy(a.state);
  const bodies = a.list.map((o) => ({ ...o }));
  a.run(2);
  b.swap(saved);
  b.list.splice(0, b.list.length, ...bodies);
  b.run(2);
  assert.deepEqual(a.list, b.list);
});

test('balls stay on top of hilly land', () => {
  const height = (x, z) => 1.5 * Math.sin(x * 0.3) * Math.cos(z * 0.3);
  const land = shapes.terrain(height, 60, 1);
  const things = [body(land, 'grass', { fixed: true })];
  for (let i = 0; i < 8; i++) things.push(body(i % 2 ? shapes.sphere(0.4) : shapes.box(0.8, 0.8, 0.8), 'rubber', { at: [i * 3 - 12, 5, i * 2 - 8] }));
  const w = lab(things).run(10);
  for (const b of w.list.slice(1)) {
    const [x, y, z] = b.$position;
    if (Math.abs(x) < 29 && Math.abs(z) < 29) assert.ok(y - height(x, z) > 0.3, `fell through at ${b.$position}`);
  }
});

test('rays report what they hit', () => {
  const w = lab([floor(), body(shapes.sphere(1), 'steel', { at: [0, 1, -5] }), body(shapes.box(1, 1, 1), 'oak', { at: [5, 0.5, 0] }), body(shapes.capsule(0.5, 3), 'oak', { at: [-5, 1.5, 0] })]);
  const ray = (from, dir) => w.physics.ray(w.list, from, dir, 100);
  assert.ok(Math.abs(ray([0, 1, 0], [0, 0, -1]).distance - 4) < 1e-9);
  assert.ok(Math.abs(ray([0, 0.5, 0], [1, 0, 0]).distance - 4.5) < 1e-9);
  assert.ok(Math.abs(ray([0, 1.4, 0], [-1, 0, 0]).distance - 4.5) < 1e-9);
  assert.equal(ray([0, 3, 0], [0, -1, 0]).body, 0);
  assert.equal(ray([0, 3, 0], [0, 1, 0]).body, -1);
});
