import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const cli = (...args) => {
  const r = spawnSync(process.execPath, [join(root, 'bin/koalistic.js'), ...args], { encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } });
  return { code: r.status, out: r.stdout, err: r.stderr };
};
const example = (name) => join(root, 'examples', name);
const temp = () => mkdtempSync(join(tmpdir(), 'koalistic-'));

test('every example compiles cleanly and passes its own playtests', () => {
  for (const file of readdirSync(join(root, 'examples')).filter((f) => f.endsWith('.koala'))) {
    const r = cli('test', example(file));
    assert.equal(r.code, 0, `${file}\n${r.out}${r.err}`);
    assert.doesNotMatch(r.out + r.err, /warning/);
  }
});

test('the clean examples have no bugs the bots can find', () => {
  for (const file of ['bounce.koala', 'gumtree-climb.koala', 'car-drop.koala']) {
    const r = cli('explore', example(file), '--bots', '60');
    assert.equal(r.code, 0, `${file}\n${r.out}`);
  }
});

test('explore saves a replay that replay can reproduce', () => {
  const dir = temp();
  const found = cli('explore', example('leaky-wall.koala'), '--save', dir);
  assert.equal(found.code, 1);
  assert.match(found.out, /stays behind the wall/);
  const [file] = readdirSync(dir);
  assert.match(file, /^stays-behind-the-wall\.replay\.json$/);
  const again = cli('replay', example('leaky-wall.koala'), join(dir, file));
  assert.equal(again.code, 1);
  assert.match(again.out, /reproduced/i);
});

test('replay succeeds once the bug is fixed', () => {
  const dir = temp();
  cli('explore', example('leaky-wall.koala'), '--save', dir);
  const fixed = join(dir, 'fixed.koala');
  writeFileSync(fixed, readFileSync(example('leaky-wall.koala'), 'utf8').replace(' and x < 10 m {', ' {'));
  const r = cli('replay', fixed, join(dir, 'stays-behind-the-wall.replay.json'));
  assert.equal(r.code, 0);
  assert.match(r.out, /fixed/i);
});

test('check prints readable errors, or JSON for tools', () => {
  const file = join(temp(), 'bad.koala');
  writeFileSync(file, 'game "Bad" ship\nstate { y = 0 m; vy = 1 m/s }\ntick { y += vy }\nalways "ok" { true }\n');
  const text = cli('check', file);
  assert.equal(text.code, 1);
  assert.match(text.err, /error\[K201\]/);
  assert.match(text.err, /vy \* dt/);
  const json = JSON.parse(cli('check', file, '--json').out);
  assert.equal(json.ok, false);
  assert.equal(json.diagnostics[0].code, 'K201');
  assert.equal(json.diagnostics[0].line, 3);
});

test('new makes a starter game that works, and never overwrites a file', () => {
  const file = join(temp(), 'mine.koala');
  assert.equal(cli('new', file).code, 0);
  assert.equal(cli('test', file).code, 0);
  const again = cli('new', file);
  assert.equal(again.code, 2);
  assert.match(again.err, /already exists/);
});

test('mistakes on the command line explain themselves', () => {
  assert.equal(cli().code, 0);
  assert.match(cli().out, /Usage/);
  assert.equal(cli('--version').out.trim(), JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version);
  for (const args of [['dance'], ['check'], ['check', 'missing.koala'], ['explore', example('bounce.koala'), '--bots', 'lots'], ['explore', example('bounce.koala'), '--bots'], ['check', example('bounce.koala'), '--what']]) {
    const r = cli(...args);
    assert.equal(r.code, 2, args.join(' '));
    assert.ok(r.err.length > 0);
    assert.doesNotMatch(r.err, /at .*\.js:\d+/, 'no stack traces');
  }
});
