// Learns values from the real world. Film something, write down where it was at each moment,
// and this finds the friction, bounce or drag that makes the game do the same.

import { compile, createSim } from './index.js';

/** Reads a table with a header row. Returns { time: [...], height: [...] }. */
export function readTable(text) {
  const rows = text.trim().split(/\r?\n/).map((r) => r.split(/[,;\t]/).map((c) => c.trim()));
  const [head, ...body] = rows;
  if (!head?.includes('time')) throw new Error('the file needs a column called time, in seconds');
  const table = Object.fromEntries(head.map((h, i) => [h, body.map((r) => (r[i] === '' || r[i] === undefined ? NaN : Number(r[i])))]));
  if (!table.time.length || table.time.some((t) => !Number.isFinite(t))) throw new Error('every row needs a time in seconds');
  return table;
}

/**
 * How far the game is from what was measured: 0 is perfect, 1 is as bad as guessing the average.
 * @param {object} program
 * @param {Map<string, object>} tables measured values by file name
 */
export function distanceFrom(program, tables, { models, seed = 1 } = {}) {
  let sum = 0;
  let count = 0;
  for (const m of program.matches) {
    const table = tables.get(m.file);
    const names = Object.keys(m.columns);
    for (const n of names) if (!table[n]) throw new Error(`${m.file} has no column called ${n}`);
    const spread = names.map((n) => {
      const real = table[n].filter(Number.isFinite);
      const mean = real.reduce((a, b) => a + b, 0) / real.length;
      return Math.sqrt(real.reduce((a, b) => a + (b - mean) ** 2, 0) / real.length) || 1;
    });
    const sim = createSim(program, { seed, models });
    const start = table.time[0];
    let before = names.map((n) => m.columns[n](sim.state));
    table.time.forEach((t, row) => {
      const at = (t - start) * program.rate;
      while (sim.tick < at) {
        before = names.map((n) => m.columns[n](sim.state));
        sim.step();
      }
      const share = sim.tick === 0 ? 1 : 1 - (sim.tick - at);
      names.forEach((n, k) => {
        const real = table[n][row];
        if (!Number.isFinite(real)) return;
        const now = m.columns[n](sim.state);
        const guess = before[k] + (now - before[k]) * share;
        const off = (guess - real) / spread[k];
        sum += Number.isFinite(off) ? Math.min(100, off * off) : 100;
        count++;
      });
    });
  }
  return Math.sqrt(sum / Math.max(1, count));
}

/**
 * Searches for the tuned values that bring the game closest to what was measured.
 * @returns {{ before: number, after: number, values: Record<string, number>, tries: number }}
 */
export function fit(source, tables, { models, tries = 400 } = {}) {
  const make = (tuned) => compile(source, { tuned }).program;
  const base = make();
  if (!base) throw new Error('this game has errors');
  if (!base.tunes.length) throw new Error('nothing to tune: declare a value with tune, such as tune BOUNCE = 0.7 in 0.3..0.95');
  if (!base.matches.length) throw new Error('nothing to match: add match "real.csv" { height = Ball.position.y }');
  const { tunes } = base;
  let used = 0;
  const score = (p) => {
    used++;
    return distanceFrom(make(Object.fromEntries(tunes.map((t, i) => [t.name, t.low + (t.high - t.low) * p[i]]))), tables, { models });
  };
  const n = tunes.length;
  const start = tunes.map((t) => (t.value - t.low) / (t.high - t.low || 1));
  const before = score(start);
  // Look around the whole range first, so that it doesn't settle in the wrong valley.
  const found = [[before, start]];
  const scouts = Math.min(tries / 3, 24 + 16 * n);
  for (let k = 1; k <= scouts; k++) {
    const p = tunes.map((_, i) => {
      const step = [0.6180339887, 0.7548776662, 0.8191725134, 0.8566748838, 0.8812714616][i % 5];
      return (0.5 + k * step) % 1;
    });
    found.push([score(p), p]);
  }
  found.sort((a, b) => a[0] - b[0]);
  // Then walk downhill from the best few with a shrinking simplex (Nelder and Mead).
  let best = found[0];
  for (const [, from] of found.slice(0, 2)) {
    let simplex = [from, ...tunes.map((_, i) => from.map((v, j) => (i === j ? (v > 0.9 ? v - 0.08 : v + 0.08) : v)))].map((p) => [score(p), p]);
    const inside = (p) => p.map((v) => Math.min(1, Math.max(0, v)));
    while (used < tries) {
      simplex.sort((a, b) => a[0] - b[0]);
      if (simplex[n][0] - simplex[0][0] < 1e-7 && Math.max(...simplex[0][1].map((v, i) => Math.abs(v - simplex[n][1][i]))) < 1e-5) break;
      const mid = from.map((_, i) => simplex.slice(0, n).reduce((s, [, p]) => s + p[i], 0) / n);
      const at = (k) => inside(mid.map((v, i) => v + k * (v - simplex[n][1][i])));
      const a = at(1);
      const fa = score(a);
      if (fa < simplex[0][0]) {
        const b = at(2);
        const fb = score(b);
        simplex[n] = fb < fa ? [fb, b] : [fa, a];
      } else if (fa < simplex[n - 1][0]) simplex[n] = [fa, a];
      else {
        const c = at(fa < simplex[n][0] ? 0.5 : -0.5);
        const fc = score(c);
        if (fc < Math.min(fa, simplex[n][0])) simplex[n] = [fc, c];
        else simplex = simplex.map(([s, p], i) => (i ? ((q) => [score(q), q])(p.map((v, j) => (v + simplex[0][1][j]) / 2)) : [s, p]));
      }
    }
    simplex.sort((a, b) => a[0] - b[0]);
    if (simplex[0][0] < best[0]) [best] = simplex;
  }
  return { before, after: best[0], tries: used, values: Object.fromEntries(tunes.map((t, i) => [t.name, Number((t.low + (t.high - t.low) * best[1][i]).toPrecision(5))])) };
}

/** Writes new tuned values into the source. */
export function writeValues(source, program, values) {
  const lines = source.split('\n');
  for (const t of [...program.tunes].sort((a, b) => b.line - a.line || b.col - a.col)) {
    const line = lines[t.line - 1];
    const shown = Number((values[t.name] / t.scale).toPrecision(5));
    lines[t.line - 1] = `${line.slice(0, t.col - 1)}${shown}${t.unit ? ` ${t.unit}` : ''}${line.slice(t.col - 1 + t.len)}`;
  }
  return lines.join('\n');
}
