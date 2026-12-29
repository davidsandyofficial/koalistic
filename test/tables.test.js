// Tables: lists of numbers that a game reads from a .csv file, such as the pieces of its levels.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { open, run } from '../src/agent.js';
import { buildPage } from '../src/build.js';
import { compile, createSim } from '../src/index.js';
import { addTable } from '../src/tables.js';

const GAME = `game "Steps" sketch
rate 60 Hz
enum Kind { Wood, Ice }
table Step = "steps.csv" { x: m; high: cm; turn: deg; kind: Kind; lit: bool }
state { level = 0; top = 0 m }
keep { level }
body Slab[3] {
  shape = box(2 m, 0.2 m, 2 m)
  material = if Step[index].kind == Kind.Ice then ice else oak
  position = vec3(Step[index].x, Step[index].high, level * 1 m)
  facing = yaw(Step[index].turn)
  fixed = true
  active = index < Step.size
}
tick { top = Step[Step.size - 1].high }`;
const FILE = 'kind, x, high, turn, lit\n0, 1.5, 20, 90, 1\n1, 3, 40, 0, 0\n';

test('a table gives typed rows, with units and names from the game', () => {
  addTable('steps.csv', FILE);
  const { program, diagnostics } = compile(GAME);
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(program.files, ['steps.csv']);
  const sim = createSim(program, { kept: { level: 4 } });
  sim.step({});
  assert.deepEqual(sim.read('Slab[0].position'), [1.5, 0.2, 4], 'what was kept is known when bodies are made');
  assert.equal(sim.read('Slab[1].position.x'), 3);
  assert.equal(sim.read('Slab[2].active'), false);
  assert.ok(Math.abs(sim.read('Slab[0].facing')[1] - Math.SQRT1_2) < 1e-12);
  assert.equal(sim.read('top'), 0.4);
  assert.deepEqual(sim.state.$Slab.map((s) => s.$material), ['oak', 'ice', 'ice'], 'the last row stands in for the missing third');
});

test('mistakes in tables are explained', () => {
  const first = (source) => compile(source).diagnostics[0];
  assert.match(first(GAME.replace('Step[index].x,', 'Step[index].wide,')).message, /wide/);
  assert.match(first(GAME.replace('Step[index].x,', 'Step[index].turn,')).message, /m/);
  assert.match(first(GAME.replace('top = Step[Step.size - 1].high', 'Step[0].high = 2 m')).message, /table|change/);
  assert.match(first(GAME.replace('top = Step[Step.size - 1].high', 'let q = Step')).message, /table/);
  const { program } = compile(GAME.replaceAll('steps.csv', 'other.csv'));
  assert.throws(() => createSim(program), /other\.csv/);
  addTable('other.csv', 'x,high,turn,kind\n1,2,3,0\n');
  assert.throws(() => createSim(program), /no column called lit/);
  addTable('other.csv', 'x,high,turn,kind,lit\n1,2,oops,0,1\n');
  assert.throws(() => createSim(program), /oops.*row 1|row 1.*oops/);
});

test('a row can be given a name for a moment, but not changed or kept', () => {
  addTable('steps.csv', FILE);
  const named = GAME.replace('top = Step[Step.size - 1].high', 'let last = Step[Step.size - 1]; for s_ in Slab { let step_ = Step[s_.index]; top = max(top, step_.high + last.x * 0) }');
  const { program, diagnostics } = compile(named);
  assert.deepEqual(diagnostics, []);
  const sim = createSim(program);
  sim.step({});
  assert.equal(sim.read('top'), 0.4);
  const first = (source) => compile(source).diagnostics[0].message;
  assert.match(first(GAME.replace('top = Step[Step.size - 1].high', 'var last = Step[0]')), /row of Step/);
  assert.match(first(GAME.replace('level = 0;', 'level = 0; one = Step[0];')), /row of Step/);
  assert.match(first(GAME.replace('top = Step[Step.size - 1].high', 'let last = Step[0]; last.high = 2 m')), /change|table/);
});

test('an index past the end takes the last row, on every computer alike', () => {
  addTable('steps.csv', FILE);
  const { program } = compile(GAME.replace('top = Step[Step.size - 1].high', 'top = Step[99 + level].high + Step[-(3)].high'));
  const sim = createSim(program);
  sim.step({});
  assert.ok(Math.abs(sim.read('top') - 0.6) < 1e-12);
});

test('lines that begin with # are notes, unless it is a colour', () => {
  addTable('steps.csv', '# made by hand\npaint,x\n#aa3311,1\n#\n# another note\n#00ff00,2\n');
  const { program } = compile('game "Paint" sketch\ntable Step = "steps.csv" { x: m; paint: color }\nstate { n = 0; c = "#000000" }\ntick { n = Step.size; c = Step[1].paint }');
  const sim = createSim(program);
  sim.step({});
  assert.deepEqual([sim.read('n'), sim.read('c')], [2, '#00ff00']);
});

test('files are found next to the game, and go into a one-page build', () => {
  const folder = mkdtempSync(join(tmpdir(), 'koala-'));
  writeFileSync(join(folder, 'steps.csv'), FILE);
  const game = open(GAME, { folder });
  assert.equal(run(game, { seconds: 0.1, watch: ['top'] }).rows.at(-1).top, 0.4);
  const page = buildPage(game.program, { folder });
  assert.ok(page.includes(Buffer.from(FILE).toString('base64')));
});
