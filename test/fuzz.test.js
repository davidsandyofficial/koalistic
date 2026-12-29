import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { compile, createSim } from '../src/index.js';
import { randomizer } from '../src/runtime.js';

// Scrambles real games. The compiler must answer with diagnostics or a program that runs,
// and never with an exception.
test('scrambled programs never crash the compiler', () => {
  const folder = new URL('../examples/', import.meta.url);
  const games = readdirSync(folder).map((f) => readFileSync(new URL(f, folder), 'utf8'));
  const pieces = [...new Set(games.join(' ').match(/\w+|[^\s\w]+/g))];
  const next = randomizer(Number(process.env.FUZZ_SEED ?? 1));
  const pick = (list) => list[Math.floor(next() * list.length)];
  const rounds = Number(process.env.FUZZ_ROUNDS ?? 1500);
  let ran = 0;
  for (let i = 0; i < rounds; i++) {
    const words = pick(games).split(/(\s+|\b)/);
    for (let edits = 1 + Math.floor(next() * 3); edits > 0; edits--) {
      const at = Math.floor(next() * words.length);
      const kind = next();
      if (kind < 0.3) words.splice(at, 1);
      else if (kind < 0.8) words[at] = pick(pieces);
      else words.splice(at, 0, ` ${pick(pieces)} `);
    }
    const source = words.join('');
    try {
      const { ok, program, diagnostics } = compile(source);
      assert.equal(typeof ok, 'boolean');
      if (!ok) assert.ok(diagnostics.length > 0 && diagnostics.every((d) => d.line >= 1 && d.col >= 1));
      if (ok) {
        const sim = createSim(program);
        for (let t = 0; t < 5; t++) sim.stepMask(t);
        sim.problem();
        ran++;
      }
    } catch (e) {
      e.message = `${e.message}\n--- round ${i} ---\n${source}`;
      throw e;
    }
  }
  assert.ok(ran > 0);
});
