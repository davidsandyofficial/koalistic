import test from 'node:test';
import assert from 'node:assert/strict';
import { compile, formatDiagnostic } from '../src/index.js';

const game = (body, extra = '') => `game "Test" ship
input { left, jump }
const GRAVITY = 9.81 m/s^2
state {
  y = 3 m
  vy = 0 m/s
  alive = true
}
tick {
${body}
}
always "above the floor" { y >= -1000 m }
${extra}`;

const codes = (src) => compile(src).diagnostics.map((d) => d.code);
const first = (src) => compile(src).diagnostics[0];

test('a correct game compiles with no diagnostics', () => {
  const r = compile(game('vy -= GRAVITY * dt\ny += vy * dt'));
  assert.deepEqual(r.diagnostics, []);
  assert.equal(r.ok, true);
});

test('forgetting dt is a unit error that names the fix', () => {
  const d = first(game('vy -= GRAVITY'));
  assert.equal(d.code, 'K201');
  assert.equal(d.line, 10);
  assert.match(d.message, /m\/s.*m\/s\^2/);
  assert.match(d.help, /dt/);
});

test('a length cannot be stored in a speed', () => {
  assert.deepEqual(codes(game('vy = y')), ['K201']);
});

test('comparing different units is an error', () => {
  assert.deepEqual(codes(game('if y > vy { y = 1 m }')), ['K201']);
});

test('a bare number needs a unit, but zero fits any unit', () => {
  assert.deepEqual(codes(game('y = 5')), ['K201']);
  assert.match(first(game('y = 5')).help, /5 m/);
  assert.deepEqual(codes(game('y = 0')), []);
});

test('literals are converted, so centimetres and metres can mix', () => {
  assert.deepEqual(codes(game('y += 50 cm')), []);
});

test('sketch mode turns unit mistakes into warnings', () => {
  const r = compile(game('vy -= GRAVITY').replace('ship', 'sketch'));
  assert.equal(r.ok, true);
  assert.equal(r.diagnostics[0].severity, 'warning');
});

test('mode can be forced from outside the file', () => {
  const src = game('vy -= GRAVITY').replace('ship', 'sketch');
  assert.equal(compile(src, { mode: 'ship' }).ok, false);
});

test('an angle without a unit is flagged', () => {
  assert.deepEqual(codes(game('let a = sin(30)')), ['K203']);
  assert.deepEqual(codes(game('let a = sin(30 deg)')), []);
});

test('drawing cannot change the game', () => {
  const r = codes(game('y += vy * dt', 'draw { y = 0 m }'));
  assert.deepEqual(r, ['K301']);
});

test('functions cannot change the game either', () => {
  assert.deepEqual(codes(game('y += vy * dt', 'fn f(a: m) -> m { y = a\nreturn a }')), ['K301']);
});

test('recursion is rejected so a tick always finishes', () => {
  assert.ok(codes(game('y = f(y)', 'fn f(a: m) -> m { return f(a) }')).includes('K302'));
});

test('random numbers belong in state and tick only', () => {
  assert.deepEqual(codes(game('y = random(0 m, 2 m)')), []);
  assert.deepEqual(codes(game('y = 1 m', 'always "x" { random(0, 1) > 2 }')), ['K303']);
});

test('unknown names suggest the closest match', () => {
  const d = first(game('y += vyy * dt'));
  assert.equal(d.code, 'K101');
  assert.match(d.help, /vy/);
});

test('unknown units suggest a real one', () => {
  const d = first(game('y = 5 mtr'));
  assert.equal(d.code, 'K001');
  assert.match(d.message, /mtr/);
});

test('unit names cannot be reused as variables', () => {
  assert.deepEqual(codes(game('let m = 1')), ['K103']);
});

test('ship mode asks for at least one rule or playtest', () => {
  assert.deepEqual(codes('game "x" ship\nstate { y = 0 m }\ntick { y += 1 m }'), ['K401']);
});

test('function arguments and results are unit checked', () => {
  const fn = 'fn spring(gap: m, k: N/m) -> N { return gap * k }';
  assert.deepEqual(codes(game('let f = spring(y, 20 N/m)', fn)), []);
  assert.deepEqual(codes(game('let f = spring(vy, 20 N/m)', fn)), ['K201']);
  assert.deepEqual(codes(game('y = y', 'fn half(a: m) -> m/s { return a }')), ['K201']);
});

test('a function has to return on every path', () => {
  assert.deepEqual(codes(game('y = y', 'fn half(a: m) -> m { if a > 0 m { return a } }')), ['K202']);
});

test('vectors keep their units', () => {
  const src = `game "v" ship
state { pos = vec3(0 m, 1 m, 2 m)
vel = vec3(1 m/s, 0 m/s, 0 m/s) }
tick { pos += vel * dt
pos.y = 2 m }
always "fast" { length(vel) < 10 m/s }`;
  assert.deepEqual(codes(src), []);
  assert.deepEqual(codes(src.replace('vel * dt', 'vel')), ['K201']);
});

test('entities can be looped over and checked together', () => {
  const src = `game "e" ship
entity Crate[4] { x = index * 2 m
hp = 3 }
tick { for c in Crate { c.x += 1 m/s * dt } }
always "alive" { all c in Crate: c.hp > 0 }`;
  assert.deepEqual(codes(src), []);
  assert.deepEqual(codes(src.replace('c.x +=', 'c.z +=')), ['K101']);
});

test('constant entity indexes are bounds checked', () => {
  const src = `game "e" ship
entity Crate[4] { x = 0 m }
tick { Crate[4].x = 1 m }
always "ok" { true }`;
  assert.deepEqual(codes(src), ['K104']);
});

test('names from JavaScript internals are ordinary names', () => {
  const src = `game "p" ship
state { constructor = 1 m
__proto__ = 2 m
toString = 3 m }
tick { constructor += toString * 0.5 }
always "ok" { __proto__ > 0 m }`;
  assert.deepEqual(codes(src), []);
});

test('syntax errors point at the right place', () => {
  const d = first('game "x"\nstate { y = }\n');
  assert.equal(d.code, 'K001');
  assert.equal(d.line, 2);
});

test('diagnostics print the line with a caret under it', () => {
  const src = game('vy -= GRAVITY');
  const text = formatDiagnostic(first(src), src, 'demo.koala');
  assert.match(text, /demo\.koala:10:/);
  assert.match(text, /vy -= GRAVITY/);
  assert.match(text, /\^/);
});

test('empty and non-text input gives a diagnostic, not a crash', () => {
  assert.equal(compile('').ok, false);
  assert.equal(compile('\u0000\u0001').ok, false);
});

test('absurdly long or deep code gets a diagnostic, not a crash', () => {
  const wrap = (e) => `game "n" ship\nstate { x = 0 }\ntick { x = ${e} }\nalways "ok" { true }`;
  const sources = [
    wrap('('.repeat(50000) + '1' + ')'.repeat(50000)),
    wrap(Array(30000).fill('1').join(' + ')),
    wrap(`${'-'.repeat(50000)}1`),
    wrap(`x${'.x'.repeat(50000)}`),
    `game "n" ship\nstate { x = 0 }\ntick { if x == 1 { x = 1 }${' else if x == 1 { x = 1 }'.repeat(5000)} }\nalways "ok" { true }`,
    wrap('1e999'),
  ];
  for (const source of sources) assert.deepEqual(codes(source), ['K001']);
  assert.equal(compile(wrap(Array(200).fill('1').join(' + '))).ok, true);
});
