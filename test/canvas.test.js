import test from 'node:test';
import assert from 'node:assert/strict';
import { compile, createSim, createSurface } from '../src/index.js';

const fakeContext = () => {
  const calls = [];
  const record = (name) => (...args) => calls.push([name, ...args.map((a) => (typeof a === 'number' ? Math.round(a * 100) / 100 : a))]);
  return new Proxy({ calls }, {
    get: (t, k) => (k in t ? t[k] : record(k)),
    set: (t, k, v) => ((t[k] = v), true),
  });
};

test('the camera puts its centre in the middle, with y pointing up', () => {
  const ctx = fakeContext();
  const surface = createSurface(ctx, 200, 100);
  surface.camera(5, 2, 20); // 20 m across 200 px, so 10 px per metre
  surface.circle(5, 2, 1, '#fff');
  surface.box(6, 3, 2, 4, '#fff');
  assert.deepEqual(ctx.calls.find(([n]) => n === 'arc').slice(1, 4), [100, 50, 10]);
  assert.deepEqual(ctx.calls.filter(([n]) => n === 'fillRect').at(-1).slice(1), [100, 20, 20, 40]);
});

test('a game draws itself on a surface without changing', () => {
  const { program } = compile(`game "d" ship
state { x = 1 m; score = 3 }
draw { background("#000"); camera(0 m, 0 m, 10 m); circle(x, 0 m, 1 m, "red"); label(0 m, 1 m, "Score", score) }
always "ok" { true }`);
  const sim = createSim(program);
  const ctx = fakeContext();
  const before = sim.hash();
  sim.draw(createSurface(ctx, 100, 100));
  assert.equal(sim.hash(), before);
  assert.equal(ctx.calls.find(([n]) => n === 'fillText')[1], 'Score 3');
});
