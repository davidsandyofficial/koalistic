import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { EXAMPLE, fullGuide, guide, topics } from '../src/guide.js';
import { compile, runPlaytests } from '../src/index.js';
import { createServer } from '../src/mcp.js';
import { listen, look, open, repair, run } from '../src/agent.js';
import { MATERIALS } from '../src/materials.js';
import { NEW_FUNCTIONS } from '../src/reference.js';

const root = mkdtempSync(join(tmpdir(), 'koalistic-agent-'));
after(() => rmSync(root, { recursive: true, force: true }));
const bin = fileURLToPath(new URL('../bin/koalistic.js', import.meta.url));

const DROP = `game "Drop" sketch
rate 60 Hz
input { jump, move: stick }
state { hits = 0 }
body Floor { shape = ground(); material = concrete; fixed = true }
body Ball { shape = sphere(0.3 m); material = rubber; position = vec3(0 m, 2 m, 0 m) }
tick {
  if jump.pressed { kick(Ball, vec3(0, 4, 0) * Ball.mass * 1 m/s); hits += 1; play(Ping) }
  push(Ball, vec3(move.x, 0, -move.y) * Ball.mass * 5 m/s^2)
}
view { camera(vec3(0 m, 1.5 m, 5 m), vec3(0 m, 0.8 m, 0 m)) }
hud { stat("Hits", hits) }
sound Ping { tone("sine", 880 Hz, 880 Hz, 0.3 s) }
playtest "it falls" { run 1 s; expect Ball.position.y < 1.5 m }
`;
const modern = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1' }, 'io.modelcontextprotocol/clientCapabilities': {} };
const server = createServer({ root, version: '9.9.9' });
let id = 0;
const ask = (method, params = {}) => server.answer({ jsonrpc: '2.0', id: ++id, method, params });
const use = async (name, args) => (await ask('tools/call', { name, arguments: args })).result;

test('the example in the guide compiles in ship mode and passes its playtest', () => {
  const { diagnostics, program } = compile(EXAMPLE, { mode: 'ship' });
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(runPlaytests(program).map((t) => t.ok), [true]);
});

test('the guide names every function and every material', () => {
  const text = fullGuide('1.2.3');
  for (const f of NEW_FUNCTIONS) assert.ok(text.includes(`${f.name}(`), f.name);
  for (const m of MATERIALS.values()) assert.ok(text.includes(`- ${m.name}: `), m.name);
  for (const { name } of topics) assert.ok(guide(name).length > 100, name);
  assert.equal(guide('constructor'), null);
});

test('speaks the newest protocol, where every request stands alone', async () => {
  const found = (await ask('server/discover', { _meta: modern })).result;
  assert.equal(found.resultType, 'complete');
  assert.deepEqual(found.supportedVersions, ['2026-07-28']);
  assert.equal(found._meta['io.modelcontextprotocol/serverInfo'].version, '9.9.9');
  const { tools, resultType, cacheScope } = (await ask('tools/list', { _meta: modern })).result;
  assert.deepEqual([resultType, cacheScope], ['complete', 'public']);
  assert.ok(tools.every((t) => t.inputSchema.type === 'object' && t.description));
  const wrong = await ask('tools/list', { _meta: { ...modern, 'io.modelcontextprotocol/protocolVersion': '1900-01-01' } });
  assert.equal(wrong.error.code, -32022);
  assert.equal(wrong.error.data.requested, '1900-01-01');
  assert.ok(wrong.error.data.supported.includes('2026-07-28'));
});

test('still speaks the older protocol, with a handshake', async () => {
  const hello = (await ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'old', version: '1' } })).result;
  assert.equal(hello.protocolVersion, '2025-06-18');
  assert.equal(hello.serverInfo.name, 'koalistic');
  assert.equal((await ask('initialize', { protocolVersion: '1999-01-01' })).result.protocolVersion, '2025-11-25');
  assert.equal(await server.answer({ jsonrpc: '2.0', method: 'notifications/initialized' }), null);
  assert.equal((await ask('tools/list')).result.resultType, undefined);
});

test('answers protocol mistakes with protocol errors and tool mistakes with results', async () => {
  assert.equal((await ask('nope')).error.code, -32601);
  assert.equal((await ask('tools/call', { name: 'nope' })).error.code, -32602);
  assert.equal((await server.answer([])).error.code, -32600);
  for (const [name, args, words] of [
    ['check', {}, /either file or source/], ['check', { source: DROP, extra: 1 }, /I don't know "extra"/], ['listen', { source: DROP }, /"name" is missing/],
    ['run', { source: DROP, seconds: 'two' }, /has to be a number/], ['run', { source: 'game' }, /mistakes/], ['run', { source: DROP, inputs: [{ for: 1, fly: true }] }, /no input called "fly"/],
    ['run', { source: DROP, inputs: [{ jump: true }] }, /needs "for"/], ['run', { source: DROP, watch: ['Bal.position'] }, /nothing called "Bal.position"/], ['listen', { source: DROP, name: 'Pong' }, /no sound called "Pong"/],
  ]) {
    const r = await use(name, args);
    assert.equal(r.isError, true, name);
    assert.match(r.content[0].text, words);
  }
});

test('stays inside its folder', async () => {
  const outside = mkdtempSync(join(tmpdir(), 'koalistic-outside-'));
  writeFileSync(join(outside, 'secret.koala'), DROP);
  const files = ['../secret.koala', join(outside, 'secret.koala')];
  try {
    symlinkSync(join(outside, 'secret.koala'), join(root, 'link.koala'));
    files.push('link.koala');
  } catch { /* Windows only allows links for administrators */ }
  for (const file of files) {
    const r = await use('check', { file });
    assert.match(r.content[0].text, /outside the folder/, file);
  }
  writeFileSync(join(root, 'drop.koala'), DROP);
  assert.match((await use('build', { file: 'drop.koala', out: '../evil.html' })).content[0].text, /outside the folder/);
  rmSync(join(root, 'link.koala'), { force: true });
  rmSync(outside, { recursive: true });
});

test('fixes a file, then checks, runs, tests and explores it', async () => {
  const file = 'broken.koala';
  writeFileSync(join(root, file), DROP.replace('2 m, 0 m)', '2, 0 m)').replace('Ball.mass * 5', 'Ball.mas * 5'));
  const { ok, diagnostics } = (await use('check', { file })).structuredContent;
  assert.equal(ok, false);
  assert.equal(diagnostics.length, 2);
  const fixed = await use('fix', { file });
  assert.equal(fixed.structuredContent.used, 2);
  assert.equal(readFileSync(join(root, file), 'utf8'), DROP);
  const played = (await use('run', { file, inputs: [{ for: 1.5 }, { for: 0.1, jump: true }, { for: 0.4 }], watch: ['Ball.position.y', 'hits'] })).structuredContent;
  assert.equal(played.rows.at(-1).hits, 1);
  assert.equal(played.sounds.Ping, 1);
  assert.equal(played.seconds, 2);
  assert.match((await use('test', { file })).content[0].text, /pass {2}it falls/);
  assert.match((await use('explore', { file, bots: 4, seconds: 2 })).content[0].text, /No broken rules/);
});

test('shows a picture and plays a sound', async () => {
  const seen = await use('look', { source: DROP, width: 64, height: 36, samples: 2 });
  const png = Buffer.from(seen.content[0].data, 'base64');
  assert.deepEqual([seen.content[0].mimeType, png.subarray(1, 4).toString(), png.readUInt32BE(16), png.readUInt32BE(20)], ['image/png', 'PNG', 64, 36]);
  assert.match(seen.content[1].text, /"Hits"/);
  const heard = await use('listen', { source: DROP, name: 'Ping' });
  assert.equal(Buffer.from(heard.content[0].data, 'base64').subarray(0, 4).toString(), 'RIFF');
  assert.ok(Math.abs(heard.structuredContent.pitch - 880) < 20);
});

test('draws 2D games too', async () => {
  const flat = open('game "Flat" sketch\nstate { x = 0 m }\ntick { x += 1 m/s * dt }\ndraw { camera(0 m, 0 m, 10 m)\n background("#ff0000")\n circle(0 m, 0 m, 1 m, "#00ff00")\n label(0 m, 3 m, "Score", x) }');
  const { png, labels } = await look(flat, { at: 1, width: 100, height: 100 });
  assert.equal(labels[0], 'Score 1');
  assert.equal(png.readUInt32BE(16), 100);
});

test('the same script always gives the same answer', () => {
  const game = open(DROP);
  const script = { inputs: [{ for: 1, move: [0.5, 1] }, { for: 0.2, jump: true }], seconds: 3 };
  const [a, b] = [run(game, script), run(game, script)];
  assert.equal(a.sim.hash(), b.sim.hash());
  assert.deepEqual(a.rows, b.rows);
});

test('a repair never makes things worse', () => {
  const awful = 'game "X" sketch\nstate { a = 3 m + 2 s }\ntick { b = }';
  const r = repair(awful);
  assert.ok(r.diagnostics.length <= compile(awful).diagnostics.length);
  assert.throws(() => listen(open(DROP), 'constructor'), /no sound called/);
});

test('offers ready-made requests, and says what is missing', async () => {
  const { prompts } = (await ask('prompts/list')).result;
  assert.deepEqual(prompts.map((p) => p.name), ['make_a_game', 'change_a_game', 'make_a_trailer']);
  assert.ok(prompts.every((p) => p.write === undefined && p.arguments.length));
  const got = await ask('prompts/get', { name: 'make_a_game', arguments: { idea: 'a penguin race' } });
  assert.match(got.result.messages[0].content.text, /a penguin race[\s\S]*Brief/);
  assert.equal((await ask('prompts/get', { name: 'make_a_game' })).error.code, -32602);
  assert.equal((await ask('prompts/get', { name: 'cook' })).error.code, -32602);
});

test('a film is refused with a reason when it can\'t be made', async () => {
  const wrong = async (more) => (await ask('tools/call', { name: 'film', arguments: { file: 'drop.koala', out: 'a.mp4', ...more } })).result.content[0].text;
  assert.match(await wrong({ out: 'a.gif' }), /\.mp4/);
  assert.match(await wrong({ out: '../a.mp4' }), /outside/);
  assert.match(await wrong({ width: 333 }), /even/);
  assert.match(await wrong({ fps: 7 }), /24, 25, 30/);
  assert.match(await wrong({ seconds: 1000 }), /180/);
});

test('runs as a real process over standard input and output', async () => {
  const child = spawn(process.execPath, [bin, 'mcp'], { cwd: root });
  const lines = [];
  let rest = '';
  let noise = '';
  child.stdout.on('data', (d) => {
    rest += d;
    const all = rest.split('\n');
    rest = all.pop();
    lines.push(...all.map((l) => JSON.parse(l)));
  });
  child.stderr.on('data', (d) => { noise += d; });
  const send = (m) => child.stdin.write(`${JSON.stringify(m)}\n`);
  send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } });
  send({ jsonrpc: '2.0', method: 'notifications/initialized' });
  child.stdin.write('this is not JSON\n');
  send({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'build', arguments: { file: 'drop.koala', out: 'web/drop.html' } } });
  child.stdin.end();
  const code = await new Promise((done) => child.on('close', done));
  assert.equal(code, 0);
  assert.equal(noise, '');
  assert.deepEqual(lines.map((l) => l.id), [1, null, 2]);
  assert.equal(lines[1].error.code, -32700);
  assert.equal(lines[2].result.isError, false);
  assert.ok(existsSync(join(root, 'web/drop.html')));
});
