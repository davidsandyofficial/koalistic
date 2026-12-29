import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { compile, explore, runPlaytests } from '../src/index.js';

const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
const plain = (html) => html.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');

test('every full example in the docs compiles, passes and survives the bots', () => {
  const blocks = [
    ...[...read('llms.txt').matchAll(/```koala\n([\s\S]*?)```/g)].map((m) => ['llms.txt', m[1]]),
    ...[...read('guide.html').matchAll(/<pre data-check>([\s\S]*?)<\/pre>/g)].map((m) => ['guide.html', plain(m[1])]),
  ];
  assert.equal(blocks.length, 3);
  for (const [where, source] of blocks) {
    const { diagnostics, program } = compile(source);
    assert.deepEqual(diagnostics, [], where);
    for (const t of runPlaytests(program)) assert.equal(t.ok, true, `${where}: ${t.label}: ${t.message}`);
    const { bugs, goals } = explore(program, { bots: 100 });
    assert.deepEqual(bugs, [], where);
    for (const g of goals) assert.ok(g.reached > 0, `${where}: nobody reached "${g.label}"`);
  }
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
  JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(read('guide.html'))[1]);
});

test('local links in the pages and README point at real files', () => {
  for (const file of ['index.html', 'guide.html', 'README.md']) {
    const links = [...read(file).matchAll(/(?:href|src)="([^"#]+)"|\]\(([^)#]+)\)/g)].map((m) => m[1] ?? m[2]);
    for (const link of links) {
      if (/^(https?:|\.\/$)/.test(link)) continue;
      assert.ok(existsSync(new URL(`../${link}`, import.meta.url)), `${file} links to ${link}`);
    }
  }
});

test('every page shares one version number', () => {
  const { version } = JSON.parse(read('package.json'));
  assert.ok(read('index.html').includes(`"version": "${version}"`));
  assert.ok(read('llms.txt').includes(`Version ${version}`));
  assert.ok(read('CITATION.cff').includes(`version: ${version}`));
});
