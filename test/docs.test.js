import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { compile, explore, runPlaytests } from '../src/index.js';

const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const plain = (html) => html.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');

test('every full example in the docs compiles, passes and survives the bots', () => {
  const blocks = [
    ...[...read('llms.txt').matchAll(/```koala\n([\s\S]*?)```/g)].map((m) => ['llms.txt', m[1]]),
    ...['guide.html', 'measure.html'].flatMap((page) => [...read(page).matchAll(/<pre data-check>([\s\S]*?)<\/pre>/g)].map((m) => [page, plain(m[1])])),
  ];
  assert.equal(blocks.length, 5);
  for (const [where, source] of blocks) {
    const { diagnostics, program } = compile(source);
    assert.deepEqual(diagnostics, [], where);
    for (const t of runPlaytests(program)) assert.equal(t.ok, true, `${where}: ${t.label}: ${t.message}`);
    const { bugs, goals } = explore(program, program.bodyGroups.length ? { bots: 40, seconds: 12 } : { bots: 100 });
    assert.deepEqual(bugs, [], where);
    for (const g of goals) assert.ok(g.reached > 0, `${where}: nobody reached "${g.label}"`);
  }
});

test('every shorter piece of code in the guide compiles too', () => {
  const pieces = [...read('guide.html').matchAll(/<pre data-in="(\w+)">([\s\S]*?)<\/pre>/g)].map((m) => [m[1], plain(m[2])]);
  assert.ok(pieces.length >= 10);
  for (const [where, code] of pieces) {
    const source = `game "Piece" ship
input { jump, move: stick }
state { score = 0; power = 0.5; heading = 0 }
body Ground { shape = ground(); material = grass; fixed = true }
body Hero { shape = capsule(0.35 m, 1.7 m); material = leather; upright = true; position = vec3(0, 1 m, 0) }
always "x" { true }
${where === 'top' ? code : `${where} { ${code} }`}
`;
    assert.deepEqual(compile(source).diagnostics, [], code);
  }
});

test('the land in the reference compiles and holds things up', async () => {
  const { LAND_EXAMPLE } = await import('../src/guide.js');
  const { diagnostics, program } = compile(`game "Piece" ship
${LAND_EXAMPLE}
body Ball { shape = sphere(0.5 m); material = rubber; position = vec3(road(0 m).x, land_height(road(0 m).x, 0 m) + 1 m, 0 m) }
always "it stays on top" { Ball.position.y > land_height(Ball.position.x, Ball.position.z) }
`);
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(explore(program, { bots: 2, seconds: 5 }).bugs, []);
});

test('the wall in the reference compiles and breaks', async () => {
  const { BREAK_EXAMPLE } = await import('../src/guide.js');
  const { diagnostics, program } = compile(`game "Piece" ship
body Floor { shape = ground(); material = asphalt; fixed = true }
${BREAK_EXAMPLE}
tick {}
always "x" { true }
playtest "it breaks" { run 2 s; expect broken(Wall) > 0.02 }
`);
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(runPlaytests(program).map((t) => [t.ok, t.message]), [[true, null]]);
});

test('everything the guide says about files, weather and commands exists', async () => {
  const { guide } = await import('../src/guide.js');
  for (const topic of ['breaking', 'weather', 'assets', 'film', 'studio']) {
    const text = guide(topic);
    for (const [, name] of text.matchAll(/`(\w+)\(/g)) assert.ok(read('src/reference.js').includes(`'${name}'`), `${topic} mentions ${name}()`);
  }
});

test('the generated docs are up to date', async () => {
  const { written } = await import('../scripts/write-docs.js');
  for (const [name, text] of Object.entries(written())) assert.ok(read(name) === text, `${name} is out of date. Run npm run docs`);
});

test('the guide and the example file hold the same game', async () => {
  const { EXAMPLE } = await import('../src/guide.js');
  assert.equal(read('examples/crate-climb.koala').replaceAll('\r', ''), EXAMPLE);
});

test('the README example has the bug it says it has', () => {
  const source = /```koala\n([\s\S]*?)```/.exec(read('README.md'))[1];
  const { program } = compile(source);
  assert.deepEqual(explore(program).bugs[0].replay.tape, [['right+boost', 25]]);
});

test('structured data is valid JSON and matches the questions on the page', () => {
  const page = read('index.html');
  const data = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(page)[1]);
  const faq = data['@graph'].find((x) => x['@type'] === 'FAQPage');
  const text = page.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<[^>]+>/g, '');
  for (const q of faq.mainEntity) {
    const answer = q.acceptedAnswer.text.split('. ')[0];
    assert.ok(text.includes(answer.slice(0, 60)), `not on the page: ${answer}`);
  }
  for (const other of ['guide.html', 'reference.html', 'measure.html']) JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(read(other))[1]);
});

test('local links in the pages and README point at real files', () => {
  for (const file of ['index.html', 'guide.html', 'reference.html', 'measure.html', 'play.html', 'README.md', 'AGENTS.md']) {
    const links = [...read(file).matchAll(/(?:href|src)="([^"#]+)"|\]\(([^)#]+)\)/g)].map((m) => m[1] ?? m[2]);
    for (const link of links) {
      if (/^(https?:|data:|\.\/)/.test(link)) continue;
      assert.ok(existsSync(new URL(`../${link.split('?')[0]}`, import.meta.url)), `${file} links to ${link}`);
      const game = /\?game=(.+)$/.exec(link);
      if (game) assert.ok(existsSync(new URL(`../examples/${game[1]}.koala`, import.meta.url)), `${file} links to the game ${game[1]}`);
    }
  }
});

test('every page shares one version number', () => {
  const { version } = JSON.parse(read('package.json'));
  assert.ok(read('index.html').includes(`"version": "${version}"`));
  assert.ok(read('llms.txt').includes(`Version ${version}`));
  assert.ok(read('CITATION.cff').includes(`version: ${version}`));
});
