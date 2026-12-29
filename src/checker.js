// Checks names, units and what each block is allowed to do, and annotates the tree
// with the types and references that code generation needs.

import { closest, makeDiagnostic } from './diagnostics.js';
import { NONE, divDim, formatDim, isPlain, isUnitName, mulDim, powDim, sameDim, unitText } from './units.js';

const S_DIM = [0, 0, 1, 0];
const num = (dim = NONE) => ({ k: 'num', dim });
const BOOL = { k: 'bool' };
const STRING = { k: 'string' };
const NOTHING = { k: 'nothing' };
const UNKNOWN = { k: 'unknown' };
const isVec = (t) => t.k === 'vec2' || t.k === 'vec3';
const hasDim = (t) => t.k === 'num' || isVec(t);

const describe = (t) => {
  if (t.k === 'num') return formatDim(t.dim);
  if (isVec(t)) return isPlain(t.dim) ? `a ${t.k} of plain numbers` : `a ${t.k} in ${formatDim(t.dim)}`;
  return { bool: 'true or false', string: 'text', nothing: 'nothing', entity: `a whole ${t.name}` }[t.k] ?? 'something unknown';
};

const isBare = (e) => (e.kind === 'number' && !e.unit) || (e.kind === 'unary' && e.op === '-' && isBare(e.a));
const isZero = (e) => (e.kind === 'number' && e.value === 0 && !e.unit) || (e.kind === 'unary' && e.op === '-' && isZero(e.a));
const returns = (list) => list.some((s) => s.kind === 'return' || (s.kind === 'if' && s.other && returns(s.then) && returns(s.other)));

const VALUES = { dt: num(S_DIM), time: num(S_DIM), PI: num() };
export const FUNCTIONS = [
  'abs', 'min', 'max', 'clamp', 'sign', 'floor', 'ceil', 'round', 'sqrt', 'sin', 'cos', 'tan', 'atan2',
  'lerp', 'mod', 'random', 'vec2', 'vec3', 'length', 'normalize', 'dot', 'cross', 'distance',
];
export const DRAWING = {
  background: ['string'],
  camera: ['length', 'length', 'length'],
  circle: ['length', 'length', 'length', 'string'],
  box: ['length', 'length', 'length', 'length', 'string'],
  line: ['length', 'length', 'length', 'length', 'length', 'string'],
  label: null,
};

// What each kind of block may use.
const BLOCKS = {
  const: { what: 'a const' },
  init: { what: 'a starting value', state: true, random: true },
  entity: { what: 'a starting value', state: true, random: true, index: true },
  tick: { what: 'tick', state: true, random: true, inputs: true, entities: true, fns: true, write: true },
  draw: { what: 'draw', state: true, inputs: true, entities: true, fns: true, draw: true },
  fn: { what: 'a function', state: true, entities: true, fns: true },
  rule: { what: 'a rule', state: true, entities: true, fns: true },
  set: { what: 'a playtest', state: true, entities: true, fns: true, write: true },
};

export function check(program, source, forcedMode) {
  const mode = forcedMode ?? program.mode;
  const diagnostics = [];
  const lines = source.split('\n');
  const consts = new Map();
  const state = new Map();
  const inputs = new Map();
  const entities = new Map();
  const fns = new Map();
  const calls = new Map();

  const report = (severity, code, message, help, at) => {
    const same = diagnostics.some((d) => d.code === code && d.line === at.line && d.col === at.col);
    if (!same) diagnostics.push(makeDiagnostic(severity, code, message, help, at));
  };
  const error = (code, message, help, at) => report('error', code, message, help, at);
  const unitProblem = (code, message, help, at) => report(mode === 'ship' ? 'error' : 'warning', code, message, help, at);
  const textOf = (n) => (lines[n.line - 1] ?? '').slice(n.col - 1, n.col - 1 + n.len);

  // --- declarations --------------------------------------------------------

  const taken = new Map();
  const freeName = (v, what) => {
    if (isUnitName(v.value)) {
      error('K103', `"${v.value}" is a unit, so it can't be a ${what}`, `try a longer name, such as ${v.value}_value`, v);
    } else if (Object.hasOwn(VALUES, v.value) || v.value === 'index' || FUNCTIONS.includes(v.value) || Object.hasOwn(DRAWING, v.value)) {
      error('K103', `"${v.value}" is built into Koalistic`, 'pick another name', v);
    } else if (taken.has(v.value)) {
      error('K102', `"${v.value}" already exists on line ${taken.get(v.value).line}`, 'pick another name', v);
    }
  };
  const declare = (v, what) => {
    freeName(v, what);
    taken.set(v.value, v);
  };

  function initialise(field, ctx, what) {
    const t = infer(field.value, ctx);
    if (field.declared) {
      expectType(t, field.value, field.declared, `"${field.v.value}"`);
      return field.declared;
    }
    if (t.k === 'entity' || t.k === 'nothing' || t.k === 'string') {
      error('K202', `${what} can't hold ${describe(t)}`, 'use a number, true or false, or a vector', field.value);
      return UNKNOWN;
    }
    return t;
  }

  for (const v of program.inputs) {
    declare(v, 'input');
    inputs.set(v.value, inputs.size);
  }
  // Register names first, so that using something too early gives a clear message.
  for (const e of program.entities) declare(e.v, 'entity');
  for (const f of program.fns) {
    declare(f.v, 'function');
    fns.set(f.v.value, f);
    calls.set(f.v.value, new Set());
  }
  for (const c of program.consts) {
    declare(c.v, 'const');
    const t = initialise(c, context('const'), 'a const');
    consts.set(c.v.value, t);
  }
  for (const f of program.state) {
    declare(f.v, 'state value');
    f.type = initialise(f, context('init'), 'state');
    state.set(f.v.value, f.type);
  }
  for (const e of program.entities) {
    const fields = new Map();
    for (const f of e.fields) {
      if (fields.has(f.v.value) || f.v.value === 'index') error('K102', `"${f.v.value}" already exists on ${e.v.value}`, 'pick another name', f.v);
      f.type = initialise(f, context('entity'), 'an entity');
      fields.set(f.v.value, f.type);
    }
    entities.set(e.v.value, { size: e.size, fields });
  }

  // --- blocks --------------------------------------------------------------

  for (const f of program.fns) {
    const ctx = context('fn', { fn: f });
    for (const { v, type } of f.params) {
      freeName(v, 'parameter');
      if (ctx.locals.has(v.value)) error('K102', `there are two parameters called "${v.value}"`, 'rename one', v);
      ctx.locals.set(v.value, { type, mutable: false, param: true });
    }
    statements(f.body, ctx);
    if (!returns(f.body)) error('K202', `${f.v.value} doesn't always return a value`, 'add a return at the end', f.v);
  }
  if (program.tick) statements(program.tick, context('tick'));
  if (program.draw) statements(program.draw, context('draw'));
  for (const r of [...program.rules, ...program.goals]) condition(r.value, context('rule'), 'a rule');
  for (const test of program.playtests) {
    for (const s of test.steps) {
      if (s.kind === 'run' || s.kind === 'hold') seconds(s.seconds);
      if (s.kind === 'hold') {
        for (const v of s.inputs) if (!inputs.has(v.value)) unknown(v, v.value, [...inputs.keys()], 'an input');
      }
      if (s.kind === 'assign') assign(s, context('set'));
      if (s.kind === 'expect') {
        condition(s.value, context('rule'), 'expect');
        if (s.within) seconds(s.within);
      }
    }
  }
  for (const o of program.explore) {
    if (o.kind === 'time') seconds(o.value);
    else expectType(infer(o.value, context('const')), o.value, num(), 'bots');
  }
  if (program.rate) {
    const r = program.rate;
    if (r.kind !== 'number' || !sameDim(r.dim, [0, 0, -1, 0]) || r.value < 1 || r.value > 1000) {
      error('K202', 'rate has to be from 1 Hz to 1000 Hz', 'for example: rate 60 Hz', r);
    }
  }
  recursion();
  if (mode === 'ship' && !program.rules.length && !program.playtests.length) {
    error('K401', 'ship mode needs at least one always rule or playtest', 'say what must stay true: always "on the map" { x > 0 m }', program.modeAt ?? { line: 1, col: 1, len: 1 });
  }
  diagnostics.sort((a, b) => a.line - b.line || a.col - b.col);
  return { diagnostics, mode };

  // --- helpers -------------------------------------------------------------

  function context(kind, extra) {
    return { ...BLOCKS[kind], kind, locals: new Map(), ...extra };
  }
  function inner(ctx) {
    return { ...ctx, locals: new Map(ctx.locals) };
  }
  function seconds(e) {
    expectType(infer(e, context('const')), e, num(S_DIM), 'a length of time');
  }
  function condition(e, ctx, what) {
    const t = infer(e, ctx);
    if (t.k !== 'bool' && t.k !== 'unknown') error('K202', `${what} needs something that is true or false, but this is ${describe(t)}`, 'compare it with something, such as y > 0 m', e);
  }
  function notHere(at, what, ctx, help) {
    error('K303', `${what} can't be used in ${ctx.what}`, help, at);
    return UNKNOWN;
  }
  function unknown(at, name, options, what = 'a name') {
    const near = closest(name, options);
    error('K101', `I don't know ${what} called "${name}"`, near ? `did you mean ${near}?` : null, at);
    return UNKNOWN;
  }

  function unitHelp(want, got, e) {
    if (isBare(e)) return `write ${textOf(e)} ${unitText(want)}`;
    if (sameDim(want, mulDim(got, S_DIM))) return `multiply by dt: ${wrapText(e)} * dt`;
    if (sameDim(want, divDim(got, S_DIM))) return `divide by dt: ${wrapText(e)} / dt`;
    if (isPlain(want)) return `divide by 1 ${unitText(got)} to get a plain number`;
    if (isPlain(got)) return `multiply by 1 ${unitText(want)} to give it a unit`;
    return 'check which value belongs here';
  }
  function wrapText(e) {
    return e.kind === 'binary' || e.kind === 'choose' ? `(${textOf(e)})` : textOf(e);
  }

  /** Reports a mismatch between a value and the type that is wanted. */
  function expectType(got, e, want, what) {
    if (got.k === 'unknown' || want.k === 'unknown') return true;
    if (got.k !== want.k) {
      error('K202', `${what} needs ${describe(want)}, but this is ${describe(got)}`, null, e);
      return false;
    }
    if (!hasDim(want) || sameDim(got.dim, want.dim) || isZero(e)) return true;
    unitProblem('K201', `${what} is in ${formatDim(want.dim)}, but this is in ${formatDim(got.dim)}`, unitHelp(want.dim, got.dim, e), e);
    return false;
  }

  // --- statements ----------------------------------------------------------

  function statements(list, ctx) {
    for (const s of list) statement(s, ctx);
  }

  function statement(s, ctx) {
    if (s.kind === 'assign') return assign(s, ctx);
    if (s.kind === 'local') {
      freeName(s.v, 'variable');
      if (ctx.locals.has(s.v.value)) error('K102', `"${s.v.value}" already exists here`, s.mutable ? 'leave out var to change it' : 'pick another name', s.v);
      const type = initialise(s, ctx, 'a variable');
      return void ctx.locals.set(s.v.value, { type, mutable: s.mutable });
    }
    if (s.kind === 'if') {
      condition(s.cond, ctx, 'if');
      statements(s.then, inner(ctx));
      if (s.other) statements(s.other, inner(ctx));
      return undefined;
    }
    if (s.kind === 'forRange' || s.kind === 'forEntity') {
      const body = inner(ctx);
      freeName(s.v, 'loop variable');
      if (ctx.locals.has(s.v.value)) error('K102', `"${s.v.value}" already exists here`, 'pick another name', s.v);
      body.locals.set(s.v.value, { type: s.kind === 'forRange' ? num() : entityType(s.entity, ctx), mutable: false });
      return statements(s.body, body);
    }
    if (s.kind === 'return') {
      if (!ctx.fn) return error('K202', 'return only works inside a function', null, s);
      return void expectType(infer(s.value, ctx), s.value, ctx.fn.result, `the result of ${ctx.fn.v.value}`);
    }
    const name = s.call.name;
    const t = infer(s.call, ctx);
    if (t.k !== 'nothing' && t.k !== 'unknown') error('K202', `calling ${name} here does nothing with its result`, `store it: let result = ${name}(...)`, s);
    return undefined;
  }

  function assign(s, ctx) {
    const { target } = s;
    const root = rootOf(target);
    const local = root && ctx.locals.get(root.name);
    const place = local ? local.type.k === 'entity' ? 'game' : 'local' : 'game';
    const type = infer(target, ctx);
    if (type.k === 'unknown') return void infer(s.value, ctx);
    const fixed = target.kind === 'name' && (target.ref.in === 'const' || target.ref.in === 'input' || target.ref.in === 'value');
    if (fixed || !root || (target.kind === 'field' && target.ref.in !== 'part' && target.ref.in !== 'entity')) {
      return error('K301', `${textOf(target)} can't be changed`, 'only state, entity fields and var values can change', target);
    }
    if (root.ref?.in === 'const') return error('K301', `${root.name} is a const, so it can't change`, 'move it into state if it should change', target);
    if (place === 'local' && !local.mutable) {
      return error('K301', `${root.name} can't be changed`, local.param ? 'copy it into a var first' : 'declare it with var instead of let', target);
    }
    if (place === 'game' && !ctx.write) {
      return error('K301', `${ctx.what} can't change the game`, 'move this into tick, so replays stay exact', target);
    }
    const value = infer(s.value, ctx);
    const what = `"${textOf(target)}"`;
    if (s.op === '=') return void expectType(value, s.value, type, what);
    if (!hasDim(type)) return error('K202', `${s.op} needs a number, but ${what} is ${describe(type)}`, null, target);
    if (s.op === '+=' || s.op === '-=') return void expectType(value, s.value, type, what);
    return void expectType(value, s.value, num(), `the number after ${s.op}`);
  }

  function rootOf(e) {
    if (e.kind === 'name') return e;
    if (e.kind === 'index') return e.entity;
    return e.kind === 'field' ? rootOf(e.a) : null;
  }

  function recursion() {
    const seen = new Set();
    const visit = (name, path) => {
      if (path.includes(name)) {
        const loop = [...path.slice(path.indexOf(name)), name].join(' -> ');
        return error('K302', `${name} ends up calling itself (${loop})`, 'use a for loop, so every tick is sure to finish', fns.get(name).v);
      }
      if (seen.has(name)) return undefined;
      for (const callee of calls.get(name)) visit(callee, [...path, name]);
      return void seen.add(name);
    };
    for (const name of fns.keys()) visit(name, []);
  }

  // --- expressions ---------------------------------------------------------

  function infer(e, ctx) {
    e.type = inferKind(e, ctx);
    return e.type;
  }

  function inferKind(e, ctx) {
    switch (e.kind) {
      case 'number': return num(e.dim);
      case 'bool': return BOOL;
      case 'string': return STRING;
      case 'name': return nameType(e, ctx);
      case 'field': return fieldType(e, ctx);
      case 'index': return indexType(e, ctx);
      case 'call': return callType(e, ctx);
      case 'unary': return unaryType(e, ctx);
      case 'binary': return binaryType(e, ctx);
      case 'power': {
        const t = infer(e.a, ctx);
        if (t.k === 'num') return num(powDim(t.dim, e.n));
        if (t.k !== 'unknown') error('K202', `only a number can have a power, but this is ${describe(t)}`, null, e.a);
        return UNKNOWN;
      }
      case 'choose': {
        condition(e.cond, ctx, 'if');
        const a = infer(e.a, ctx);
        const b = infer(e.b, ctx);
        if (isZero(e.a)) return b;
        expectType(b, e.b, a, 'the else part');
        return a;
      }
      default: {
        const type = entityType(e.entity, ctx);
        const body = inner(ctx);
        freeName(e.v, 'loop variable');
        body.locals.set(e.v.value, { type, mutable: false });
        condition(e.body, body, e.op);
        return e.op === 'count' ? num() : BOOL;
      }
    }
  }

  function entityType(v, ctx) {
    if (!ctx.entities) return notHere(v, 'an entity', ctx);
    if (!entities.has(v.value)) return unknown(v, v.value, [...entities.keys()], 'an entity');
    return { k: 'entity', name: v.value };
  }

  function nameType(e, ctx) {
    const { name } = e;
    const local = ctx.locals.get(name);
    if (local) return (e.ref = { in: 'local' }), local.type;
    if (Object.hasOwn(VALUES, name)) return (e.ref = { in: 'value' }), VALUES[name];
    if (name === 'index') {
      if (!ctx.index) return notHere(e, 'index', ctx, 'inside a loop, use c.index');
      return (e.ref = { in: 'value' }), num();
    }
    if (consts.has(name)) return (e.ref = { in: 'const' }), consts.get(name);
    if (state.has(name)) {
      if (!ctx.state) return notHere(e, `state such as ${name}`, ctx);
      return (e.ref = { in: 'state' }), state.get(name);
    }
    if (inputs.has(name)) {
      if (!ctx.inputs) return notHere(e, `the input ${name}`, ctx, 'read inputs in tick, and store what you need in state');
      return (e.ref = { in: 'input', index: inputs.get(name) }), BOOL;
    }
    if (entities.has(name) || program.entities.some((x) => x.v.value === name)) {
      error('K202', `${name} is a group of entities, not one value`, `use ${name}[0], or: for c in ${name} { }`, e);
      return UNKNOWN;
    }
    if (fns.has(name) || FUNCTIONS.includes(name)) {
      error('K202', `${name} is a function`, `call it: ${name}(...)`, e);
      return UNKNOWN;
    }
    return unknown(e, name, [...ctx.locals.keys(), ...consts.keys(), ...(ctx.state ? state.keys() : []), ...(ctx.inputs ? inputs.keys() : []), ...Object.keys(VALUES)]);
  }

  function indexType(e, ctx) {
    const v = { value: e.entity.name, line: e.line, col: e.col, len: e.entity.len };
    const t = entityType(v, ctx);
    if (t.k === 'entity' && e.index >= entities.get(t.name).size) {
      const { size } = entities.get(t.name);
      error('K104', `${t.name} only has ${size}, so the last one is ${t.name}[${size - 1}]`, null, e.indexAt);
      return UNKNOWN;
    }
    return t;
  }

  function fieldType(e, ctx) {
    const at = e.fieldAt;
    if (e.a.kind === 'name' && inputs.has(e.a.name) && !ctx.locals.has(e.a.name)) {
      infer(e.a, ctx);
      if (e.field !== 'pressed') return unknown(at, e.field, ['pressed'], 'an input field');
      e.ref = { in: 'pressed', index: inputs.get(e.a.name) };
      return e.a.type.k === 'unknown' ? UNKNOWN : BOOL;
    }
    const t = infer(e.a, ctx);
    if (t.k === 'entity') {
      if (e.field === 'index') return (e.ref = { in: 'number' }), num();
      const { fields } = entities.get(t.name);
      if (!fields.has(e.field)) return unknown(at, e.field, [...fields.keys(), 'index'], `anything on ${t.name}`);
      e.ref = { in: 'entity' };
      return fields.get(e.field);
    }
    if (isVec(t)) {
      const part = ['x', 'y', 'z'].indexOf(e.field);
      if (part < 0 || (part === 2 && t.k === 'vec2')) return unknown(at, e.field, [], `a part of a ${t.k}`);
      e.ref = { in: 'part', part };
      return num(t.dim);
    }
    if (t.k !== 'unknown') error('K202', `${textOf(e.a)} is ${describe(t)}, so it has no .${e.field}`, null, at);
    return UNKNOWN;
  }

  function unaryType(e, ctx) {
    const t = infer(e.a, ctx);
    if (t.k === 'unknown') return t;
    if (e.op === 'not') return condition(e.a, ctx, 'not'), BOOL;
    if (hasDim(t)) return t;
    error('K202', `- needs a number, but this is ${describe(t)}`, null, e.a);
    return UNKNOWN;
  }

  function binaryType(e, ctx) {
    const { op } = e;
    if (op === 'and' || op === 'or') {
      condition(e.a, ctx, op);
      condition(e.b, ctx, op);
      return BOOL;
    }
    const a = infer(e.a, ctx);
    const b = infer(e.b, ctx);
    if (a.k === 'unknown' || b.k === 'unknown') return e.compare ? BOOL : UNKNOWN;
    if (op === '*' || op === '/') return productType(e, a, b);
    if ((op === '==' || op === '!=') && a.k === 'bool' && b.k === 'bool') return BOOL;
    const fine = a.k === b.k && (a.k === 'num' || (isVec(a) && !e.compare));
    const verb = e.compare ? 'compare' : op === '+' ? 'add' : 'subtract';
    if (!fine) {
      error('K202', `can't ${verb} ${describe(a)} and ${describe(b)}`, isVec(a) && e.compare ? 'compare length(v), or one part such as v.x' : null, e);
      return e.compare ? BOOL : UNKNOWN;
    }
    if (!sameDim(a.dim, b.dim) && !isZero(e.a) && !isZero(e.b)) {
      const help = isBare(e.a) ? unitHelp(b.dim, a.dim, e.a) : unitHelp(a.dim, b.dim, e.b);
      unitProblem('K201', `can't ${verb} ${formatDim(a.dim)} and ${formatDim(b.dim)}`, help, e);
    }
    if (e.compare) return BOOL;
    return isZero(e.a) ? b : a;
  }

  function productType(e, a, b) {
    if (e.op === '*' && hasDim(a) && hasDim(b) && !(isVec(a) && isVec(b))) {
      return { k: isVec(a) ? a.k : b.k, dim: mulDim(a.dim, b.dim) };
    }
    if (e.op === '/' && hasDim(a) && b.k === 'num') return { k: a.k, dim: divDim(a.dim, b.dim) };
    const help = isVec(a) && isVec(b) ? 'use dot(a, b) or cross(a, b)' : null;
    error('K202', `can't ${e.op === '*' ? 'multiply' : 'divide'} ${describe(a)} ${e.op === '*' ? 'and' : 'by'} ${describe(b)}`, help, e);
    return UNKNOWN;
  }

  function callType(e, ctx) {
    const { name, args } = e;
    if (fns.has(name)) {
      if (!ctx.fns) return args.forEach((x) => infer(x, ctx)), notHere(e, `the function ${name}`, ctx);
      if (ctx.fn) calls.get(ctx.fn.v.value).add(name);
      e.ref = { in: 'fn' };
      const f = fns.get(name);
      if (countArgs(e, f.params.length)) args.forEach((x, i) => expectType(infer(x, ctx), x, f.params[i].type, `"${f.params[i].v.value}"`));
      return f.result;
    }
    const types = args.map((x) => infer(x, ctx));
    if (Object.hasOwn(DRAWING, name)) return drawType(e, types, ctx);
    if (!FUNCTIONS.includes(name)) return unknown(e.nameAt, name, [...fns.keys(), ...FUNCTIONS, ...(ctx.draw ? Object.keys(DRAWING) : [])], 'a function');
    if (name === 'random' && !ctx.random) return notHere(e, 'random', ctx, 'pick the number in tick or state, so replays stay exact');
    e.ref = { in: 'builtin' };
    return types.some((t) => t.k === 'unknown') ? UNKNOWN : builtinType(e, types);
  }

  function countArgs(e, n) {
    if (e.args.length === n) return true;
    error('K202', `${e.name} takes ${n} value${n === 1 ? '' : 's'}, but got ${e.args.length}`, null, e);
    return false;
  }

  function drawType(e, types, ctx) {
    if (!ctx.draw) return notHere(e, e.name, ctx, 'move it into the draw block');
    e.ref = { in: 'draw' };
    const spec = DRAWING[e.name];
    const wants = spec ?? ['length', 'length', ...types.slice(2).map(() => null)];
    if (spec ? !countArgs(e, spec.length) : types.length < 3 && !countArgs(e, 3)) return NOTHING;
    wants.forEach((want, i) => {
      if (want) expectType(types[i], e.args[i], want === 'length' ? num([1, 0, 0, 0]) : STRING, e.name);
      else if (types[i].k === 'entity') error('K202', `label can't show ${describe(types[i])}`, null, e.args[i]);
    });
    return NOTHING;
  }

  function builtinType(e, t) {
    const { name, args } = e;
    const number = (i) => {
      if (t[i].k === 'num') return true;
      error('K202', `${name} needs a number, but this is ${describe(t[i])}`, null, args[i]);
      return false;
    };
    const plain = (i) => number(i) && expectType(t[i], args[i], num(), name);
    const alike = (...list) => {
      const lead = list.find((i) => !isZero(args[i])) ?? list[0];
      const ok = list.every((i) => expectType(t[i], args[i], t[lead], `the rest of ${name}`));
      return ok ? t[lead] : UNKNOWN;
    };
    const vec = (i) => {
      if (isVec(t[i])) return true;
      error('K202', `${name} needs a vector, but this is ${describe(t[i])}`, 'make one with vec2(x, y) or vec3(x, y, z)', args[i]);
      return false;
    };
    const sizes = { abs: 1, sign: 1, floor: 1, ceil: 1, round: 1, sqrt: 1, sin: 1, cos: 1, tan: 1, length: 1, normalize: 1, clamp: 3, lerp: 3, vec3: 3 };
    if (!countArgs(e, sizes[name] ?? 2)) return UNKNOWN;
    switch (name) {
      case 'abs': return number(0) ? t[0] : UNKNOWN;
      case 'sign': return number(0) ? num() : UNKNOWN;
      case 'floor': case 'ceil': case 'round': return plain(0), num();
      case 'min': case 'max': case 'mod': case 'random': return number(0) && number(1) ? alike(0, 1) : UNKNOWN;
      case 'clamp': return number(0) && number(1) && number(2) ? alike(0, 1, 2) : UNKNOWN;
      case 'lerp': return plain(2), hasDim(t[0]) ? alike(0, 1) : (number(0), UNKNOWN);
      case 'sqrt': {
        if (!number(0)) return UNKNOWN;
        if (t[0].dim.every((v) => v % 2 === 0)) return num(t[0].dim.map((v) => v / 2));
        unitProblem('K201', `the square root of ${formatDim(t[0].dim)} is not a real unit`, 'check the formula', args[0]);
        return UNKNOWN;
      }
      case 'sin': case 'cos': case 'tan':
        if (isBare(args[0]) && !isZero(args[0])) {
          unitProblem('K203', `is this angle in degrees or radians?`, `write ${name}(${textOf(args[0])} deg) or ${name}(${textOf(args[0])} rad)`, args[0]);
        } else plain(0);
        return num();
      case 'atan2': return number(0) && number(1) && alike(0, 1), num();
      case 'vec2': case 'vec3': {
        const all = args.map((_, i) => i);
        if (!all.every(number)) return UNKNOWN;
        const part = alike(...all);
        return part.k === 'num' ? { k: name, dim: part.dim } : UNKNOWN;
      }
      case 'length': return vec(0) ? num(t[0].dim) : UNKNOWN;
      case 'normalize': return vec(0) ? { k: t[0].k, dim: NONE } : UNKNOWN;
      case 'distance': return vec(0) && vec(1) && alike(0, 1).k !== 'unknown' ? num(t[0].dim) : UNKNOWN;
      default: {
        if (!vec(0) || !vec(1)) return UNKNOWN;
        if (t[0].k !== t[1].k || (name === 'cross' && t[0].k !== 'vec3')) {
          error('K202', name === 'cross' ? 'cross needs two vec3 values' : 'dot needs two vectors of the same size', null, e);
          return UNKNOWN;
        }
        const dim = mulDim(t[0].dim, t[1].dim);
        return name === 'dot' ? num(dim) : { k: 'vec3', dim };
      }
    }
  }
}
