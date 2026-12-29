// Turns tokens into a syntax tree. Stops at the first syntax error.

import { SyntaxStop, makeDiagnostic } from './diagnostics.js';
import { tokenize } from './lexer.js';
import { NONE, parseUnit } from './units.js';

const PRECEDENCE = [
  ['or', '||'],
  ['and', '&&'],
  ['==', '!=', '<', '<=', '>', '>='],
  ['+', '-'],
  ['*', '/'],
];
const LONGEST_CHAIN = 400;
const ALIAS = { '||': 'or', '&&': 'and' };

export function parse(source) {
  const tokens = tokenize(source);
  let p = 0;
  let depth = 0; // newlines are ignored inside ( ) and [ ]
  let nesting = 0;

  const peek = () => {
    while (depth > 0 && tokens[p].type === 'newline') p++;
    return tokens[p];
  };
  const next = () => {
    const t = peek();
    if (t.type !== 'end') p++;
    return t;
  };
  const is = (value) => {
    const t = peek();
    return (t.type === 'symbol' || t.type === 'keyword') && t.value === value;
  };
  const show = (t) => (t.type === 'newline' ? 'the end of the line' : t.type === 'end' ? t.value : `"${t.value}"`);
  const fail = (message, help, t = peek()) => {
    throw new SyntaxStop(makeDiagnostic('error', 'K001', message, help, t));
  };
  const accept = (value) => (is(value) ? next() : null);
  const expect = (value, help) => accept(value) ?? fail(`expected "${value}" but found ${show(peek())}`, help);
  const name = (what) => {
    const t = peek();
    if (t.type === 'name') return next();
    return fail(
      `expected ${what} but found ${show(t)}`,
      t.type === 'keyword' ? `"${t.value}" is a Koalistic word, so pick another name` : null,
    );
  };
  const string = (what) => (peek().type === 'string' ? next().value : fail(`expected ${what} in quotes`, 'for example "stays above the floor"'));
  const skipBreaks = () => {
    while (peek().type === 'newline' || is(';')) p++;
  };
  const endOfItem = () => {
    if (is('}') || peek().type === 'end') return;
    if (peek().type === 'newline' || is(';')) return skipBreaks();
    fail(`expected a new line but found ${show(peek())}`, 'put each statement on its own line, or separate them with ;');
  };
  const guard = (fn) => {
    if (++nesting > 200) fail('this is nested too deeply', 'split it into smaller pieces');
    const out = fn();
    nesting--;
    return out;
  };
  const wrap = (open, close, fn) => {
    expect(open);
    depth++;
    const out = fn();
    skipInner();
    expect(close);
    depth--;
    return out;
  };
  const skipInner = () => peek();
  const block = (item) => {
    expect('{');
    const saved = depth;
    depth = 0;
    const items = [];
    skipBreaks();
    while (!is('}')) {
      if (peek().type === 'end') fail('a { is never closed', 'add a } to close it');
      items.push(item());
      endOfItem();
    }
    next();
    depth = saved;
    return items;
  };
  const commaList = (close, item) => {
    const items = [];
    while (!is(close)) {
      items.push(item());
      if (!accept(',')) break;
    }
    return items;
  };

  // --- types ---------------------------------------------------------------

  function type() {
    const t = peek();
    if (t.type !== 'name') fail(`expected a type but found ${show(t)}`, 'a type is a unit such as m or m/s, or num, bool, vec2 m, vec3 m/s');
    if (t.value === 'num') return next(), { k: 'num', dim: NONE };
    if (t.value === 'bool') return next(), { k: 'bool' };
    if (t.value === 'vec2' || t.value === 'vec3') {
      const k = next().value;
      if (peek().type !== 'name') return { k, dim: NONE };
      if (peek().value === 'num') return next(), { k, dim: NONE };
      return { k, dim: unitType() };
    }
    return { k: 'num', dim: unitType() };
  }

  function unitType() {
    const start = peek();
    let text = next().value;
    const power = () => {
      if (!is('^')) return;
      next();
      const minus = accept('-') ? '-' : '';
      const n = next();
      if (n.type !== 'number' || n.unit) fail('expected a whole number after ^', null, n);
      text += `^${minus}${n.text}`;
    };
    power();
    while (is('*') || is('/')) {
      text += next().value + name('a unit').value;
      power();
    }
    const unit = parseUnit(text);
    if (!unit) fail(`"${text}" is not a unit I know`, 'try m, m/s, m/s^2, kg, N, s, px, num or bool', start);
    return unit.dim;
  }

  // --- expressions ---------------------------------------------------------

  const node = (kind, at, props) => ({ kind, line: at.line, col: at.col, len: at.len, ...props });
  const span = (a, b) => (a.line === b.line ? { ...a, len: Math.max(1, b.col + b.len - a.col) } : a);

  const expression = () => guard(() => {
    const t = peek();
    if (is('if')) {
      next();
      const cond = expression();
      expect('then', 'write: if hurt then 1 else 0');
      const a = expression();
      expect('else', 'a value needs both parts: if hurt then 1 else 0');
      return node('choose', t, { cond, a, b: expression() });
    }
    if (is('all') || is('any') || is('count')) {
      next();
      const v = name('a name for each entity');
      expect('in');
      const entity = name('an entity name');
      expect(':', 'write: all c in Crate: c.y > 0 m');
      return node('each', t, { op: t.value, v, entity, body: expression() });
    }
    return binary(0);
  });

  function binary(level) {
    if (level === PRECEDENCE.length) return unary();
    let left = level === 2 && is('not') ? unary() : binary(level + 1);
    for (let links = 0; PRECEDENCE[level].some(is); links++) {
      if (links > LONGEST_CHAIN) fail('this expression is too long', 'split it up with let');
      const op = next();
      while (peek().type === 'newline') p++;
      const right = binary(level + 1);
      const at = span(left, right);
      if (level === 2 && left.kind === 'binary' && left.compare && !left.grouped) {
        fail('comparisons cannot be chained', 'write a < b and b < c', op);
      }
      left = node('binary', at, { op: ALIAS[op.value] ?? op.value, a: left, b: right, compare: level === 2, opAt: op });
    }
    return left;
  }

  const unary = () => guard(() => {
    const t = peek();
    if (is('not') || is('!')) {
      next();
      const a = t.value === 'not' ? binary(2) : unary();
      return node('unary', span(t, a), { op: 'not', a });
    }
    if (is('-')) {
      next();
      const a = unary();
      return node('unary', span(t, a), { op: '-', a });
    }
    return power();
  });

  function power() {
    const base = postfix();
    if (!is('^')) return base;
    next();
    const minus = accept('-');
    const n = next();
    if (n.type !== 'number' || n.unit || !Number.isInteger(n.value) || n.value > 8) {
      fail('a power has to be a whole number up to 8', 'for square roots, use sqrt(x)', n);
    }
    return node('power', span(base, n), { a: base, n: minus ? -n.value : n.value });
  }

  function postfix() {
    let e = primary();
    for (let links = 0; ; links++) {
      if (links > LONGEST_CHAIN) fail('this expression is too long', 'split it up with let');
      if (is('.')) {
        next();
        const field = name('a field name');
        e = node('field', span(e, field), { a: e, field: field.value, fieldAt: field });
      } else if (is('[') && e.kind === 'name') {
        const index = wrap('[', ']', () => {
          const n = next();
          if (n.type !== 'number' || n.unit || !Number.isInteger(n.value)) {
            fail('an entity index has to be a whole number', 'use a for loop to visit every one', n);
          }
          return n;
        });
        e = node('index', span(e, index), { entity: e, index: index.value, indexAt: index });
      } else return e;
    }
  }

  function primary() {
    const t = peek();
    if (t.type === 'number') return next(), node('number', t, { value: t.value, unit: t.unit, dim: t.dim, text: t.text });
    if (t.type === 'string') return next(), node('string', t, { value: t.value });
    if (is('true') || is('false')) return next(), node('bool', t, { value: t.value === 'true' });
    if (is('time')) return next(), node('name', t, { name: 'time' });
    if (is('(')) {
      const e = wrap('(', ')', expression);
      return { ...e, grouped: true };
    }
    if (t.type === 'name') {
      next();
      if (tokens[p].type === 'symbol' && tokens[p].value === '(') {
        const args = wrap('(', ')', () => commaList(')', expression));
        const last = tokens[p - 1];
        return node('call', span(t, last), { name: t.value, args, nameAt: t });
      }
      return node('name', t, { name: t.value });
    }
    return fail(`expected a value but found ${show(t)}`, null);
  }

  // --- statements ----------------------------------------------------------

  const statement = () => guard(() => {
    const t = peek();
    if (is('let') || is('var')) {
      next();
      const v = name('a variable name');
      const declared = accept(':') ? type() : null;
      expect('=');
      return node('local', t, { v, declared, mutable: t.value === 'var', value: expression() });
    }
    if (is('if')) return ifStatement();
    if (is('for')) {
      next();
      const v = name('a loop variable');
      expect('in');
      const first = peek();
      if (first.type === 'number') {
        const from = next();
        expect('..', 'write a range such as 0..10');
        const to = next();
        for (const n of [from, to]) {
          if (n.type !== 'number' || n.unit || !Number.isInteger(n.value) || n.value > 100000) {
            fail('a range needs two whole numbers', 'for example: for i in 0..10', n);
          }
        }
        return node('forRange', t, { v, from: from.value, to: to.value, body: block(statement) });
      }
      const entity = name('an entity name or a range');
      return node('forEntity', t, { v, entity, body: block(statement) });
    }
    if (is('return')) return next(), node('return', t, { value: expression() });
    const target = postfix();
    for (const op of ['=', '+=', '-=', '*=', '/=']) {
      if (accept(op)) return node('assign', target, { target, op, value: expression() });
    }
    if (target.kind === 'call') return node('callStatement', target, { call: target });
    return fail(`expected = but found ${show(peek())}`, 'a line should change something, such as y += speed * dt');
  });

  const ifStatement = () => guard(() => {
    const t = expect('if');
    const cond = expression();
    const then = block(statement);
    let other = null;
    const mark = p;
    skipBreaks();
    if (accept('else')) other = is('if') ? [ifStatement()] : block(statement);
    else p = mark;
    return node('if', t, { cond, then, other });
  });

  const field = () => {
    const v = name('a name');
    const declared = accept(':') ? type() : null;
    expect('=', `give ${v.value} a starting value, such as ${v.value} = 0 m`);
    return { v, declared, value: expression() };
  };

  const step = () => {
    const t = peek();
    if (accept('run')) return node('run', t, { seconds: expression() });
    if (accept('hold')) {
      const inputs = [name('an input name')];
      while (accept(',')) inputs.push(name('an input name'));
      expect('for', 'write: hold jump for 0.2 s');
      return node('hold', t, { inputs, seconds: expression() });
    }
    if (accept('set')) {
      const target = postfix();
      expect('=');
      return node('assign', target, { target, op: '=', value: expression() });
    }
    if (accept('expect')) {
      const from = peek();
      const value = expression();
      const last = tokens[p - 1];
      const text = source.split('\n')[from.line - 1].slice(from.col - 1, from.line === last.line ? last.col + last.len - 1 : undefined).trim();
      return node('expect', t, { value, text, within: accept('within') ? expression() : null });
    }
    return fail(`expected a playtest step but found ${show(t)}`, 'steps are run, hold, set and expect');
  };

  const option = () => {
    const t = peek();
    if (accept('bots')) return node('bots', t, { value: expression() });
    if (accept('time')) return node('time', t, { value: expression() });
    return fail(`expected bots or time but found ${show(t)}`, 'for example: explore { bots 200; time 30 s }');
  };

  // --- top level -----------------------------------------------------------

  const program = {
    name: 'Untitled', mode: 'sketch', modeAt: null, rate: null, inputs: [], consts: [], state: [],
    entities: [], fns: [], tick: null, draw: null, rules: [], goals: [], playtests: [], explore: [],
  };
  const once = (key, t, value) => {
    if (program[key]) fail(`there can only be one ${key} block`, 'move everything into the first one', t);
    program[key] = value;
  };

  skipBreaks();
  if (peek().type === 'end') fail('this file has no game in it', 'start with: game "My Game" sketch');
  while (peek().type !== 'end') {
    const t = next();
    const item = t.type === 'keyword' ? t.value : null;
    if (item === 'game') {
      program.name = string('the name of your game');
      if (is('sketch') || is('ship')) {
        program.modeAt = next();
        program.mode = program.modeAt.value;
      }
    } else if (item === 'rate') program.rate = expression();
    else if (item === 'input') program.inputs.push(...wrap('{', '}', () => commaList('}', () => name('an input name'))));
    else if (item === 'const') program.consts.push(field());
    else if (item === 'state') program.state.push(...block(field));
    else if (item === 'entity') {
      const v = name('an entity name');
      const size = wrap('[', ']', next);
      if (size.type !== 'number' || size.unit || !Number.isInteger(size.value) || size.value < 1 || size.value > 10000) {
        fail('an entity needs a count from 1 to 10000', 'for example: entity Crate[10] { x = 0 m }', size);
      }
      program.entities.push({ v, size: size.value, fields: block(field) });
    } else if (item === 'fn') {
      const v = name('a function name');
      const params = wrap('(', ')', () => commaList(')', () => {
        const param = name('a parameter name');
        expect(':', `give ${param.value} a type, such as ${param.value}: m`);
        return { v: param, type: type() };
      }));
      expect('->', 'say what the function gives back, such as -> m/s');
      program.fns.push({ v, params, result: type(), body: block(statement) });
    } else if (item === 'tick') once('tick', t, block(statement));
    else if (item === 'draw') once('draw', t, block(statement));
    else if (item === 'always' || item === 'goal') {
      const label = string('a name for this rule');
      const body = block(expression);
      if (body.length !== 1) fail(`${item} needs exactly one condition`, 'join conditions with and', t);
      program[item === 'always' ? 'rules' : 'goals'].push({ label, value: body[0], at: t });
    } else if (item === 'playtest') program.playtests.push({ label: string('a name for this playtest'), steps: block(step), at: t });
    else if (item === 'explore') program.explore.push(...block(option));
    else {
      fail(`${show(t)} cannot start a section`, 'a file is made of game, input, const, state, entity, fn, tick, draw, always, goal, playtest and explore', t);
    }
    endOfItem();
    if (is('}')) fail('there is an extra }', 'remove it');
  }
  return program;
}
