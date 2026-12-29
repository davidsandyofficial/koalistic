// Checks names, units and what each block is allowed to do, and annotates the tree
// with the types and references that code generation needs.

import { closest, makeDiagnostic } from './diagnostics.js';
import { MATERIALS, MATERIAL_FIELDS } from './materials.js';
import { BODY_FIELDS, CALLS, JOINT_FIELDS, WORLD_FIELDS, readType, signature, usesOf } from './reference.js';
import { NONE, divDim, formatDim, isPlain, isUnitName, mulDim, parseUnit, powDim, sameDim, unitText } from './units.js';

const S_DIM = parseUnit('s').dim;
const M_DIM = parseUnit('m').dim;
const VEC3_M = { k: 'vec3', dim: M_DIM };
const COLOR = { k: 'color' };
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
  return {
    bool: 'true or false', string: 'text', nothing: 'nothing', entity: `a whole ${t.name}`, color: 'a color', rot: 'a rotation', enum: `a ${t.name}`, row: `a whole row of ${t.name}`,
    shape: 'a shape', material: 'a material', sound: 'a sound', joint: 'a joint', world: 'the world', group: `every ${t.name}`,
    body: 'a body', 'body|group': 'a body or a group of bodies', 'body|world': 'a body or world', 'body|point': 'a body or a point', text: 'text in quotes', fn: 'a function', angle: 'an angle',
  }[t.k] ?? 'something unknown';
};

const isBare = (e) => (e.kind === 'number' && !e.unit) || (e.kind === 'unary' && e.op === '-' && isBare(e.a));
/** A plain zero fits any unit, and so does vec3(0, 0, 0). */
const isZero = (e) => (e.kind === 'number' && e.value === 0 && !e.unit) || (e.kind === 'unary' && e.op === '-' && isZero(e.a))
  || (e.kind === 'call' && (e.name === 'vec2' || e.name === 'vec3') && e.args.length > 0 && e.args.every(isZero));
const isColor = (text) => /^#[0-9a-fA-F]{6}$/.test(text);
const returns = (list) => list.some((s) => (s.kind === 'return' && s.value) || (s.kind === 'if' && s.other && returns(s.then) && returns(s.other)));

// What a function given by name has to look like.
const NAMED = {
  fn: { params: 2, gives: 'num', dim: M_DIM, says: 'a height', like: 'fn hills(x: m, z: m) -> m { return 2 m * noise(x / 20 m, z / 20 m) }' },
  spread: { params: 2, gives: 'num', dim: NONE, says: 'how much of each place is filled, from 0 to 1', like: 'fn forest(x: m, z: m) -> num { return noise(x / 200 m, z / 200 m) }' },
  route: { params: 1, gives: 'vec2', dim: M_DIM, says: 'how far across and how high the road is', like: 'fn road(z: m) -> vec2 m { return vec2(40 m * sin(z / 300 m), 0 m) }' },
};
const VALUES = { dt: num(S_DIM), time: num(S_DIM), PI: num() };
export const FUNCTIONS = [
  'abs', 'min', 'max', 'clamp', 'sign', 'floor', 'ceil', 'round', 'sqrt', 'sin', 'cos', 'tan', 'atan2',
  'lerp', 'mod', 'random', 'vec2', 'vec3', 'length', 'normalize', 'dot', 'cross', 'distance',
];
const CAN_SHADOW = new Set(['approach']);
FUNCTIONS.push('approach');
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
  entity: { what: 'a starting value', state: true, random: true, index: true, early: true },
  body: { what: 'a starting value', state: true, random: true, index: true, early: true, shape: true },
  joint: { what: 'a joint', state: true, index: true, entities: true, joint: true, early: true },
  world: { what: 'the world block', state: true, entities: true, fns: true, ask: true },
  tick: { what: 'tick', state: true, random: true, inputs: true, entities: true, fns: true, write: true, ask: true, act: true },
  action: { what: 'a function', state: true, random: true, inputs: true, entities: true, fns: true, write: true, ask: true, act: true },
  draw: { what: 'draw', state: true, inputs: true, entities: true, fns: true, draw: true, ask: true, me: true },
  view: { what: 'view', state: true, inputs: true, entities: true, fns: true, ask: true, view: true, shape: true, me: true },
  hud: { what: 'hud', state: true, inputs: true, entities: true, fns: true, ask: true, hud: true, me: true },
  fn: { what: 'a function that gives a value back', state: true, entities: true, fns: true, ask: true },
  rule: { what: 'a rule', state: true, entities: true, fns: true, ask: true },
  set: { what: 'a playtest', state: true, entities: true, fns: true, write: true, ask: true },
  sound: { what: 'a sound', sound: true },
};
const HOME = { ask: 'tick, view, hud or a rule', act: 'tick, or a function without ->', shape: 'body or view', joint: 'joint', view: 'view', hud: 'hud', sound: 'sound' };
const USES = ['shape', 'joint', 'view', 'hud', 'sound', 'any', 'ask', 'act'];
const KINDS = ['pine', 'tree', 'bush', 'tussock', 'stone'];
const CLOTH_FIELDS = {
  width: 'm', height: 'm', grid: 'm', position: 'vec3 m', facing: 'rot', material: 'material', color: 'color', weight: 'kg/m^2', pin: 'text',
};
const INSTRUMENTS = ['bass', 'pad', 'pluck', 'bells', 'strings', 'lead', 'flute', 'piano', 'drums'];
const NOTE = /^(?:[A-G][#b]?-?\d(?:\+[A-G][#b]?-?\d)*|[A-G][#b]?(?:m|maj7|m7|7|sus2|sus4|dim)?|\.|-|_|\|)$/;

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
  const enums = new Map();
  const tables = new Map();
  const materials = new Map();
  const sounds = new Map();
  const joints = new Map();
  const reads = new Map(); // which functions look at entities
  const early = []; // calls made while the game is still being set up
  let landAbove = false; // has a body with land been declared yet?
  const asksLand = new Set();
  let players = 1;

  const report = (severity, code, message, help, at, edit) => {
    const same = diagnostics.some((d) => d.code === code && d.line === at.line && d.col === at.col);
    if (!same) diagnostics.push(makeDiagnostic(severity, code, message, help, at, edit));
  };
  const error = (code, message, help, at, edit) => report('error', code, message, help, at, edit);
  const unitProblem = (code, message, help, at, edit) => report(mode === 'ship' ? 'error' : 'warning', code, message, help, at, edit);
  const swap = (at, text) => ({ line: at.line, col: at.col, len: at.len, text });
  const textOf = (n) => (lines[n.line - 1] ?? '').slice(n.col - 1, n.col - 1 + n.len);

  // --- declarations --------------------------------------------------------

  const taken = new Map();
  const freeName = (v, what) => {
    if (isUnitName(v.value)) {
      error('K103', `"${v.value}" is a unit, so it can't be a ${what}`, `try a longer name, such as ${v.value}_value`, v);
    } else if (Object.hasOwn(VALUES, v.value) || v.value === 'index' || (FUNCTIONS.includes(v.value) && !CAN_SHADOW.has(v.value)) || Object.hasOwn(DRAWING, v.value)) {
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
      field.declared = resolve(field.declared);
      expectType(t, field.value, field.declared, `"${field.v.value}"`);
      return field.declared;
    }
    const holds = ['num', 'bool', 'vec2', 'vec3', 'color', 'rot', 'enum', 'unknown'];
    if (!holds.includes(t.k) && !(t.k === 'entity' && what === 'a variable') && !(t.k === 'row' && what === 'a variable' && !field.mutable)) {
      error('K202', `${what} can't hold ${describe(t)}`, t.k === 'string' ? 'a color looks like "#3b7a57"; other text can only go straight into label, stat, message or hint' : 'use a number, true or false, a color, a vector or a rotation', field.value);
      return UNKNOWN;
    }
    return t;
  }

  if (program.players) {
    const n = program.players;
    if (n.kind !== 'number' || n.unit || !Number.isInteger(n.value) || n.value < 1 || n.value > 16) error('K202', 'players has to be a whole number from 1 to 16', 'for example: players 2', n);
    else players = n.value;
  }
  for (const v of program.inputs) {
    declare(v, 'input');
    inputs.set(v.value, { index: inputs.size, kind: v.input ?? 'button' });
  }
  if (inputs.size > 24) error('K202', 'a game can have at most 24 inputs', 'use a stick for directions', program.inputs[24]);
  // Register names first, so that using something too early gives a clear message.
  for (const e of program.enums) {
    declare(e.v, 'list of names');
    enums.set(e.v.value, e.values.map((v) => v.value));
    e.values.forEach((v, i) => {
      if (e.values.findIndex((x) => x.value === v.value) !== i) error('K102', `"${v.value}" is in ${e.v.value} twice`, 'remove one', v);
    });
  }
  for (const t of program.tables) {
    declare(t.v, 'table');
    const columns = new Map();
    for (const c of t.columns) {
      if (columns.has(c.v.value) || c.v.value === 'size') error('K102', `"${c.v.value}" ${c.v.value === 'size' ? 'is how many rows a table has' : 'is in this table twice'}`, 'pick another name', c.v);
      c.type = resolve(c.type);
      if (!['num', 'enum', 'bool', 'color', 'unknown'].includes(c.type.k)) error('K202', `a column can't hold ${describe(c.type)}`, 'use a unit, num, bool, color or the name of an enum', c.v);
      columns.set(c.v.value, c.type);
    }
    tables.set(t.v.value, { file: t.file, columns });
  }
  for (const m of program.materials) {
    declare(m.v, 'material');
    materials.set(m.v.value, m);
  }
  for (const x of [...program.sounds, ...program.music]) {
    declare(x.v, 'sound');
    sounds.set(x.v.value, x);
  }
  for (const e of [...program.entities, ...program.cloths]) declare(e.v, 'entity');
  for (const j of program.joints) {
    declare(j.v, 'joint');
    joints.set(j.v.value, j);
  }
  if (players > 1) {
    const own = program.entities.find((e) => e.v.value === 'Player');
    if (!own) program.entities.unshift({ v: { value: 'Player', line: 1, col: 1, len: 1 }, size: players, single: false, body: false, fields: [] });
    else if (own.size !== players) error('K202', `this game has ${players} players, but there are ${own.size} of Player`, `write ${own.body ? 'body' : 'entity'} Player[${players}] { ... }`, own.v);
  }
  for (const f of program.fns) {
    declare(f.v, 'function');
    fns.set(f.v.value, f);
    calls.set(f.v.value, new Set());
  }
  for (const c of program.consts) {
    declare(c.v, c.low ? 'tuned value' : 'const');
    const t = initialise(c, context('const'), 'a const');
    if (c.low) {
      for (const end of [c.low, c.high]) expectType(infer(end, context('const')), end, t, `the range of "${c.v.value}"`);
      if (t.k !== 'num' && t.k !== 'unknown') error('K202', 'only a number can be tuned', 'use const instead', c.v);
    }
    consts.set(c.v.value, t);
  }
  for (const m of program.materials) {
    for (const f of m.fields) known(f, MATERIAL_FIELDS, context('const'), `a material`);
  }
  for (const f of program.state) {
    declare(f.v, 'state value');
    f.type = initialise(f, context('init'), 'state');
    state.set(f.v.value, f.type);
  }
  for (const v of program.keep) if (!state.has(v.value)) unknown(v, v.value, [...state.keys()], 'a state value');
  for (const e of program.entities) {
    const fields = new Map();
    if (e.body) for (const [name, spec] of Object.entries(BODY_FIELDS)) fields.set(name, readType(spec.type));
    const seen = new Set();
    for (const f of e.fields) {
      const { value } = f.v;
      const built = e.body && Object.hasOwn(BODY_FIELDS, value);
      if (seen.has(value) || value === 'index' || (players > 1 && e.v.value === 'Player' && (inputs.has(value) || value === 'here'))) error('K102', `"${value}" already exists on ${e.v.value}`, 'pick another name', f.v);
      seen.add(value);
      if (built) {
        const want = readType(BODY_FIELDS[value].type);
        wants(f.value, want, context('body'), `"${value}"`);
        f.type = want;
      } else {
        f.type = initialise(f, context(e.body ? 'body' : 'entity'), 'an entity');
        fields.set(value, f.type);
      }
    }
    if (e.body && !seen.has('shape')) error('K202', `${e.v.value} needs a shape`, 'for example: shape = box(1 m, 1 m, 1 m)', e.v);
    entities.set(e.v.value, { size: e.size, fields, single: e.single, body: e.body });
    landAbove ||= e.fields.some((f) => f.v.value === 'shape' && ['landscape', 'terrain', 'ground'].includes(f.value.name));
  }
  for (const c of program.cloths) {
    for (const f of c.fields) known(f, CLOTH_FIELDS, context('body'), 'a cloth');
    for (const need of ['width', 'height', 'position']) if (!c.fields.some((f) => f.v.value === need)) error('K202', `${c.v.value} needs a ${need}`, `for example: ${need} = ${need === 'position' ? 'vec3(0 m, 3 m, 0 m)' : '2 m'}`, c.v);
    const pin = c.fields.find((f) => f.v.value === 'pin');
    if (pin?.value.kind === 'string' && !['top', 'left', 'corners', 'none'].includes(pin.value.value)) error('K202', `"${pin.value.value}" is not a way to pin cloth`, 'use "top", "left", "corners" or "none"', pin.value);
  }
  for (const j of program.joints) {
    const t = infer(j.value, context('joint'));
    if (t.k !== 'joint' && t.k !== 'unknown') error('K202', `${j.v.value} needs a joint, but this is ${describe(t)}`, 'use ball, hinge, weld, slider, rope, spring or wheel', j.value);
  }
  for (const f of program.world ?? []) {
    const spec = WORLD_FIELDS[f.v.value];
    if (spec?.or && infer(f.value, context('world')).k === 'vec3') expectType(f.value.type, f.value, readType(spec.or), `"${f.v.value}"`);
    else known(f, Object.fromEntries(Object.entries(WORLD_FIELDS).map(([k, v]) => [k, v.type])), context('world'), 'the world');
  }
  for (const x of program.sounds) {
    if (!x.layers.length) error('K202', `${x.v.value} is silent`, 'add a layer such as tone("sine", 440 Hz, 440 Hz, 0.3 s)', x.v);
    for (const layer of x.layers) {
      const t = infer(layer, context('sound'));
      if (t.k !== 'nothing' && t.k !== 'unknown') error('K202', 'a sound is made of layers', 'use tone, strike, hiss, engine, pause or file', layer);
    }
  }
  for (const x of program.music) checkMusic(x);

  // --- blocks --------------------------------------------------------------

  for (const f of program.fns) {
    if (f.result) f.result = resolve(f.result);
    for (const x of f.params) x.type = resolve(x.type);
  }
  for (const f of program.fns) {
    const ctx = context(f.result ? 'fn' : 'action', { fn: f });
    for (const { v, type } of f.params) {
      freeName(v, 'parameter');
      if (ctx.locals.has(v.value)) error('K102', `there are two parameters called "${v.value}"`, 'rename one', v);
      ctx.locals.set(v.value, { type, mutable: false, param: true });
    }
    statements(f.body, ctx);
    if (f.result && !returns(f.body)) error('K202', `${f.v.value} doesn't always return a value`, 'add a return at the end', f.v);
  }
  if (program.tick) statements(program.tick, context('tick'));
  for (const kind of ['draw', 'view', 'hud']) if (program[kind]) statements(program[kind], context(kind));
  for (const r of [...program.rules, ...program.goals]) condition(r.value, context('rule'), 'a rule');
  for (const test of program.playtests) {
    for (const s of test.steps) {
      if (s.kind === 'run' || s.kind === 'hold') seconds(s.seconds);
      if (s.kind === 'hold') {
        for (const { v, player, value } of s.inputs) {
          const found = inputs.get(v.value);
          if (!found) unknown(v, v.value, [...inputs.keys()], 'an input');
          else if (players > 1 && !player) error('K305', `whose ${v.value}?`, `write hold Player[0].${v.value} for 1 s`, v, swap(v, `Player[0].${v.value}`));
          else if (player && player.value >= players) error('K104', `there ${players === 1 ? 'is only 1 player' : `are only ${players} players`}, counted from 0`, null, player);
          else if (found.kind === 'button' && value) error('K202', `${v.value} is a button, so it is just held`, `write: hold ${v.value} for 1 s`, v);
          else if (found.kind !== 'button' && !value) error('K202', `${v.value} is a ${found.kind}, so say where it points`, `write: hold ${v.value} = vec2(0, 1) for 1 s`, v);
          else if (value) expectType(infer(value, context('const')), value, { k: 'vec2', dim: NONE }, `"${v.value}"`);
        }
      }
      if (s.kind === 'assign') assign(s, context('set'));
      if (s.kind === 'expect') {
        condition(s.value, context('rule'), 'expect');
        if (s.within) seconds(s.within);
      }
    }
  }
  for (const m of program.matches) {
    for (const c of m.columns) {
      const t = infer(c.value, context('rule'));
      if (t.k !== 'num' && t.k !== 'unknown') error('K202', `a column needs a number, but this is ${describe(t)}`, 'use one part, such as Ball.position.y', c.value);
    }
  }
  for (const o of program.explore) {
    if (o.kind === 'time') seconds(o.value);
    else expectType(infer(o.value, context('const')), o.value, num(), 'bots');
  }
  if (program.rate) {
    const r = program.rate;
    if (r.kind !== 'number' || !sameDim(r.dim, parseUnit('Hz').dim) || r.value < 1 || r.value > 1000) {
      error('K202', 'rate has to be from 1 Hz to 1000 Hz', 'for example: rate 60 Hz', r);
    }
  }
  recursion();
  for (const { name, at, landAbove: ready } of early) {
    if (ready === false && looksAtEntities(name, new Set(), asksLand)) error('K303', `${name} asks about the land, and there is none yet`, 'put the body with the land above this one', at);
    if (looksAtEntities(name, new Set())) error('K303', `${name} looks at entities, which don't exist yet while the game is being set up`, 'give it plain values instead', at);
  }
  if (mode === 'ship' && !program.rules.length && !program.playtests.length) {
    error('K401', 'ship mode needs at least one always rule or playtest', 'say what must stay true: always "on the map" { x > 0 m }', program.modeAt ?? { line: 1, col: 1, len: 1 });
  }
  diagnostics.sort((a, b) => a.line - b.line || a.col - b.col);
  return { diagnostics, mode, players };

  // --- helpers -------------------------------------------------------------

  function context(kind, extra) {
    return { ...BLOCKS[kind], kind, locals: new Map(), ...extra };
  }
  function resolve(t) {
    if (t.k !== 'named') return t;
    if (enums.has(t.v.value)) return { k: 'enum', name: t.v.value };
    if (program.entities.some((e) => e.v.value === t.v.value) || joints.has(t.v.value)) return { k: joints.has(t.v.value) ? 'joint' : 'entity', name: t.v.value };
    return unknown(t.v, t.v.value, ['num', 'bool', 'color', 'rot', 'vec2', 'vec3', ...enums.keys(), ...program.entities.map((e) => e.v.value)], 'a type');
  }
  function looksAtEntities(name, seen, among = reads) {
    if (among.has(name)) return true;
    seen.add(name);
    return [...calls.get(name) ?? []].some((n) => !seen.has(n) && looksAtEntities(n, seen, among));
  }
  /** Checks a field whose name and type are built in. */
  function known(f, table, ctx, what) {
    const { value } = f.v;
    if (!Object.hasOwn(table, value)) return void unknown(f.v, value, Object.keys(table), `anything about ${what}`);
    wants(f.value, readType(table[value]), ctx, `"${value}"`);
    return undefined;
  }
  function checkMusic(x) {
    if (!x.lines.some((l) => l.what === 'part')) error('K202', `${x.v.value} has no notes`, 'add a part such as: piano "C4 E4 G4 ."', x.v);
    for (const l of x.lines) {
      if (l.what === 'part') {
        if (!INSTRUMENTS.includes(l.at.value)) unknown(l.at, l.at.value, INSTRUMENTS, 'an instrument');
        else if (l.at.value === 'drums') {
          if (!/^[xotk.\s|-]*$/.test(l.notes.value)) error('K202', 'drums use k (kick), o (snare), x (hat), t (tom) and . (rest)', 'for example: drums "k.x.o.x."', l.notes);
        } else {
          const bad = l.notes.value.split(/\s+/).filter(Boolean).find((n) => !NOTE.test(n));
          if (bad) error('K202', `"${bad}" is not a note I know`, 'write notes like C4 or F#3, chords like Am or C4+E4+G4, . for a rest and _ to hold', l.notes);
        }
      } else if (l.value) expectType(infer(l.value, context('const')), l.value, num(), l.what);
    }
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
    error('K101', `I don't know ${what} called "${name}"`, near ? `did you mean ${near}?` : options.length && options.length < 16 ? `there is ${options.join(', ')}` : null, at, near ? swap(at, near) : null);
    return UNKNOWN;
  }

  function unitHelp(want, got, e) {
    const fix = (help, text) => [help, swap(e, text)];
    if (isBare(e)) return fix(`write ${textOf(e)} ${unitText(want)}`, `${textOf(e)} ${unitText(want)}`);
    if (sameDim(want, mulDim(got, S_DIM))) return fix(`multiply by dt: ${wrapText(e)} * dt`, `${wrapText(e)} * dt`);
    if (sameDim(want, divDim(got, S_DIM))) return fix(`divide by dt: ${wrapText(e)} / dt`, `${wrapText(e)} / dt`);
    if (isPlain(want)) return [`divide by 1 ${unitText(got)} to get a plain number`];
    if (isPlain(got)) return [`multiply by 1 ${unitText(want)} to give it a unit`];
    return ['check which value belongs here'];
  }
  function wrapText(e) {
    return e.kind === 'binary' || e.kind === 'choose' ? `(${textOf(e)})` : textOf(e);
  }

  /** Reports a mismatch between a value and the type that is wanted. */
  function expectType(got, e, want, what) {
    if (got.k === 'unknown' || want.k === 'unknown') return true;
    if (got.k !== want.k || (got.k === 'enum' && got.name !== want.name) || (got.k === 'entity' && got.name !== want.name)) {
      error('K202', `${what} needs ${describe(want)}, but this is ${describe(got)}`, want.k === 'color' ? 'a color looks like "#3b7a57"' : null, e);
      return false;
    }
    if (!hasDim(want) || want.dim === null || sameDim(got.dim, want.dim) || isZero(e)) return true;
    const [help, edit] = vectorHelp(want, got, e) ?? unitHelp(want.dim, got.dim, e);
    unitProblem('K201', `${what} is in ${formatDim(want.dim)}, but this is in ${formatDim(got.dim)}`, help, e, edit);
    return false;
  }

  /** vec3(1, 2, 3) where metres are needed: put the unit on each number. */
  function vectorHelp(want, got, e) {
    if (e.kind !== 'call' || !isVec(want) || !isPlain(got.dim) || !e.args.every(isBare)) return null;
    const text = `${e.name}(${e.args.map((a) => (isZero(a) ? '0' : `${textOf(a)} ${unitText(want.dim)}`)).join(', ')})`;
    return [`write ${text}`, swap(e, text)];
  }

  /** Checks a value against one of the types in reference.js. */
  function wants(e, want, ctx, what) {
    if (want.k === 'text') {
      e.type = STRING;
      return e.kind === 'string' || void error('K202', `${what} needs text in quotes`, null, e);
    }
    if (want.k === 'words') return expectType(infer(e, ctx), e, STRING, what);
    if (NAMED[want.k]) {
      const f = e.kind === 'name' && fns.get(e.name);
      const { params, gives, dim, says, like } = NAMED[want.k];
      const fits = f && f.result && f.params.length === params && f.params.every((x) => x.type.k === 'num' && x.type.dim && sameDim(x.type.dim, M_DIM)) && f.result.k === gives && f.result.dim && sameDim(f.result.dim, dim);
      if (!fits) return void error('K202', `${what} needs the name of a function that gives ${says}`, `for example: ${like}`, e);
      early.push({ name: e.name, at: e });
      e.type = want;
      e.ref = { in: 'fnref' };
      return true;
    }
    if (want.k === 'body|group' && e.kind === 'name' && !ctx.locals.has(e.name) && entities.has(e.name) && !entities.get(e.name).single) {
      if (!entities.get(e.name).body) return void error('K202', `${e.name} has no bodies to touch`, 'declare it with body instead of entity', e);
      e.type = { k: 'group', name: e.name };
      e.ref = { in: 'group' };
      return true;
    }
    const got = infer(e, ctx);
    if (got.k === 'unknown') return true;
    if (want.k === 'angle') {
      if (isBare(e) && !isZero(e)) {
        unitProblem('K203', 'is this angle in degrees or radians?', `write ${textOf(e)} deg or ${textOf(e)} rad`, e, swap(e, `${textOf(e)} deg`));
        return false;
      }
      return expectType(got, e, num(), what);
    }
    if (want.k.startsWith('body')) {
      if (got.k === 'entity' && entities.get(got.name)?.body) return true;
      if (want.k === 'body|world' && got.k === 'world') return true;
      if (want.k === 'body|point' && got.k === 'vec3') return expectType(got, e, VEC3_M, what);
      return void error('K202', `${what} needs ${describe(want)}, but this is ${describe(got)}`, got.k === 'entity' ? `declare ${got.name} with body instead of entity` : null, e);
    }
    return expectType(got, e, want, what);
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
      return void ctx.locals.set(s.v.value, { type, mutable: s.mutable, at: s });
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
      if (!ctx.fn.result) return s.value ? error('K202', `${ctx.fn.v.value} doesn't say what it gives back`, `write -> and a type after its (...), such as -> num`, s) : undefined;
      if (!s.value) return error('K202', `${ctx.fn.v.value} has to give back ${describe(ctx.fn.result)}`, null, s);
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
    if (target.ref?.once) return error('K301', `${textOf(target)} is fixed once the game starts`, null, target);
    const fixed = target.kind === 'name' && (target.ref.in === 'const' || target.ref.in === 'input' || target.ref.in === 'value');
    if (fixed || !root || target.kind === 'index' || target.kind === 'pick' || type.k === 'entity' || type.k === 'joint' || (target.kind === 'field' && target.ref.in !== 'part' && target.ref.in !== 'entity')) {
      return error('K301', `${textOf(target)} can't be changed`, 'only state, entity fields and var values can change', target);
    }
    if (root.ref?.in === 'const') return error('K301', `${root.name} is a const, so it can't change`, 'move it into state if it should change', target);
    if (place === 'local' && !local.mutable) {
      return error('K301', `${root.name} can't be changed`, local.param ? 'copy it into a var first' : 'declare it with var instead of let', target, local.at?.kind === 'local' ? { line: local.at.line, col: local.at.col, len: 3, text: 'var' } : null);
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
    if (e.kind === 'index' || e.kind === 'pick') return e.entity;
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
      case 'string': return isColor(e.value) ? COLOR : STRING;
      case 'name': return nameType(e, ctx);
      case 'field': return fieldType(e, ctx);
      case 'index': return indexType(e, ctx);
      case 'pick': return pickType(e, ctx);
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
        if (e.op === 'sum') {
          const t = infer(e.body, body);
          if (hasDim(t)) return t;
          if (t.k !== 'unknown') error('K202', `sum needs a number, but this is ${describe(t)}`, null, e.body);
          return UNKNOWN;
        }
        condition(e.body, body, e.op);
        return e.op === 'count' ? num() : BOOL;
      }
    }
  }

  function entityType(v, ctx) {
    if (tables.has(v.value)) return { k: 'row', name: v.value };
    if (!ctx.entities) return notHere(v, 'an entity', ctx);
    if (ctx.fn) reads.set(ctx.fn.v.value, true);
    if (joints.has(v.value)) return { k: 'joint', name: v.value };
    if (!entities.has(v.value)) return unknown(v, v.value, [...entities.keys(), ...joints.keys()], 'an entity');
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
    if (name === 'me') {
      if (!ctx.me) return notHere(e, 'me', ctx, 'me is the player at this screen, so only view, hud and draw know it');
      return (e.ref = { in: 'me' }), num();
    }
    if (inputs.has(name)) {
      if (players > 1) {
        error('K305', `whose ${name}? This game has ${players} players`, `write Player[0].${name}, or p.${name} inside for p in Player { }`, e);
        return UNKNOWN;
      }
      if (!ctx.inputs) return notHere(e, `the input ${name}`, ctx, 'read inputs in tick, and store what you need in state');
      const { index, kind } = inputs.get(name);
      return (e.ref = { in: 'input', index }), kind === 'button' ? BOOL : { k: 'vec2', dim: NONE };
    }
    const alone = entities.get(name) ?? joints.get(name);
    if (alone?.single) {
      const t = entityType({ value: name, line: e.line, col: e.col, len: e.len }, ctx);
      if (t.k !== 'unknown') e.ref = { in: 'single' };
      return t;
    }
    if (enums.has(name)) {
      error('K202', `${name} is a list of names, not one value`, `pick one, such as ${name}.${enums.get(name)[0] ?? 'First'}`, e);
      return UNKNOWN;
    }
    if (tables.has(name)) {
      error('K202', `${name} is a table, not one value`, `pick a row and a column: ${name}[0].${[...tables.get(name).columns.keys()][0]}`, e);
      return UNKNOWN;
    }
    if (joints.has(name) || entities.has(name) || program.entities.some((x) => x.v.value === name)) {
      error('K202', `${name} is a group of entities, not one value`, `use ${name}[0], or: for c in ${name} { }`, e);
      return UNKNOWN;
    }
    if (materials.has(name) || MATERIALS.has(name)) return (e.ref = { in: 'material' }), { k: 'material' };
    if (sounds.has(name)) return (e.ref = { in: 'sound' }), { k: 'sound' };
    if (name === 'world' && ctx.joint) return (e.ref = { in: 'world' }), { k: 'world' };
    if (fns.has(name) || FUNCTIONS.includes(name) || usesOf(name).length) {
      error('K202', `${name} is a function`, `call it: ${name}(...)`, e);
      return UNKNOWN;
    }
    return unknown(e, name, [...ctx.locals.keys(), ...consts.keys(), ...(ctx.state ? state.keys() : []), ...(ctx.inputs ? inputs.keys() : []), ...Object.keys(VALUES), ...enums.keys(), ...materials.keys(), ...sounds.keys(), ...entities.keys(), ...joints.keys(), ...(program.entities.some((x) => x.body) ? MATERIALS.keys() : [])]);
  }

  function indexType(e, ctx) {
    const v = { value: e.entity.name, line: e.line, col: e.col, len: e.entity.len };
    const t = entityType(v, ctx);
    const { size } = entities.get(t.name) ?? joints.get(t.name) ?? {};
    if (e.index >= size) {
      error('K104', `${t.name} only has ${size}, so the last one is ${t.name}[${size - 1}]`, null, e.indexAt);
      return UNKNOWN;
    }
    return t;
  }

  function pickType(e, ctx) {
    expectType(infer(e.index, ctx), e.index, num(), 'the number in [ ]');
    return entityType({ value: e.entity.name, line: e.line, col: e.col, len: e.entity.len }, ctx);
  }

  function buttonPart(e, at, pressedOf, index) {
    if (e.field !== 'pressed' && e.field !== 'released') return unknown(at, e.field, ['pressed', 'released'], 'an input field');
    e.ref = { in: e.field, index, of: pressedOf };
    return BOOL;
  }

  function fieldType(e, ctx) {
    const at = e.fieldAt;
    if (e.a.kind === 'name' && enums.has(e.a.name) && !ctx.locals.has(e.a.name)) {
      const value = enums.get(e.a.name).indexOf(e.field);
      if (value < 0) return unknown(at, e.field, enums.get(e.a.name), `anything in ${e.a.name}`);
      e.ref = { in: 'enum', value };
      return { k: 'enum', name: e.a.name };
    }
    if (e.a.kind === 'name' && inputs.has(e.a.name) && !ctx.locals.has(e.a.name)) {
      const got = infer(e.a, ctx);
      if (got.k === 'unknown') return UNKNOWN;
      if (got.k === 'bool') return buttonPart(e, at, null, inputs.get(e.a.name).index);
    }
    if (e.a.kind === 'name' && tables.has(e.a.name) && e.field === 'size' && !ctx.locals.has(e.a.name)) {
      e.ref = { in: 'rows', table: e.a.name };
      return num();
    }
    const t = infer(e.a, ctx);
    if (t.k === 'row') {
      const { columns } = tables.get(t.name);
      if (!columns.has(e.field)) return unknown(at, e.field, [...columns.keys()], `any column in ${t.name}`);
      e.ref = { in: 'row' };
      return columns.get(e.field);
    }
    if (e.a.ref?.in === 'playerInput' && t.k === 'bool') return buttonPart(e, at, e.a.a, e.a.ref.index);
    if (t.k === 'joint') {
      if (e.field === 'index') return (e.ref = { in: 'number' }), num();
      if (!Object.hasOwn(JOINT_FIELDS, e.field)) return unknown(at, e.field, Object.keys(JOINT_FIELDS), `anything on ${t.name}`);
      e.ref = { in: 'joint' };
      return readType(JOINT_FIELDS[e.field].type);
    }
    if (t.k === 'entity') {
      if (e.field === 'index') return (e.ref = { in: 'number' }), num();
      const { fields, body } = entities.get(t.name);
      if (players > 1 && t.name === 'Player') {
        if (e.field === 'here') return (e.ref = { in: 'here' }), BOOL;
        if (inputs.has(e.field)) {
          if (!ctx.inputs) return notHere(e, `the input ${e.field}`, ctx, 'read inputs in tick, and store what you need in state');
          const { index, kind } = inputs.get(e.field);
          e.ref = { in: 'playerInput', index };
          return kind === 'button' ? BOOL : { k: 'vec2', dim: NONE };
        }
      }
      if (!fields.has(e.field)) return unknown(at, e.field, [...fields.keys(), 'index'], `anything on ${t.name}`);
      if (body && (e.field === 'shape' || e.field === 'material')) return error('K303', `${e.field} can only be set, not read`, null, at), UNKNOWN;
      e.ref = { in: body && e.field === 'mass' ? 'mass' : 'entity', once: body && BODY_FIELDS[e.field]?.once };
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
    const same = op === '==' || op === '!=';
    if (same && a.k === b.k && ['bool', 'color', 'joint'].includes(a.k)) return BOOL;
    if (same && a.k === b.k && (a.k === 'enum' || a.k === 'entity') && a.name === b.name) return BOOL;
    const fine = a.k === b.k && (a.k === 'num' || (isVec(a) && !e.compare));
    const verb = e.compare ? 'compare' : op === '+' ? 'add' : 'subtract';
    if (!fine) {
      error('K202', `can't ${verb} ${describe(a)} and ${describe(b)}`, isVec(a) && e.compare ? 'compare length(v), or one part such as v.x' : null, e);
      return e.compare ? BOOL : UNKNOWN;
    }
    if (!sameDim(a.dim, b.dim) && !isZero(e.a) && !isZero(e.b)) {
      const [help, edit] = isBare(e.a) ? unitHelp(b.dim, a.dim, e.a) : unitHelp(a.dim, b.dim, e.b);
      unitProblem('K201', `can't ${verb} ${formatDim(a.dim)} and ${formatDim(b.dim)}`, help, e, edit);
    }
    if (e.compare) return BOOL;
    return isZero(e.a) ? b : a;
  }

  function productType(e, a, b) {
    if (e.op === '*' && a.k === 'rot' && (b.k === 'rot' || b.k === 'vec3')) return b;
    if (e.op === '*' && a.k === 'vec3' && b.k === 'rot') {
      error('K202', 'a rotation goes in front of the vector it turns', `write ${textOf(e.b)} * ${textOf(e.a)}`, e, swap(e, `${textOf(e.b)} * ${textOf(e.a)}`));
      return a;
    }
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
      const f = fns.get(name);
      if (!ctx.fns && !(ctx.early && f.result)) return args.forEach((x) => infer(x, ctx)), notHere(e, `the function ${name}`, ctx);
      if (!ctx.fns) early.push({ name, at: e, landAbove });
      if (!f.result && !ctx.act) return args.forEach((x) => infer(x, ctx)), notHere(e, `${name} changes the game, so it`, ctx, 'call it from tick, or give it -> and a type if it only works something out');
      if (ctx.fn) calls.get(ctx.fn.v.value).add(name);
      e.ref = { in: 'fn' };
      if (countArgs(e, f.params.length)) args.forEach((x, i) => expectType(infer(x, ctx), x, f.params[i].type, `"${f.params[i].v.value}"`));
      return f.result ?? NOTHING;
    }
    const uses = usesOf(name);
    if (uses.length && !(ctx.draw && Object.hasOwn(DRAWING, name))) {
      const use = USES.find((u) => uses.includes(u) && (u === 'any' || ctx[u]));
      if (name === 'land_height' && ctx.fn) asksLand.add(ctx.fn.v.value);
      if (name === 'land_height' && ctx.early) {
        if (!landAbove) error('K303', 'there is no land yet to ask about', 'put the body with the land above this one', e);
        return newCall(e, CALLS.get('ask:land_height'), ctx);
      }
      if (use) return newCall(e, CALLS.get(`${use}:${name}`), ctx);
      if (!Object.hasOwn(DRAWING, name)) return args.forEach((x) => infer(x, ctx)), notHere(e, name, ctx, `${name} belongs in ${uses.map((u) => HOME[u]).join(' or ')}`);
    }
    const types = args.map((x) => infer(x, ctx));
    if (Object.hasOwn(DRAWING, name)) return drawType(e, types, ctx);
    if (!FUNCTIONS.includes(name)) return unknown(e.nameAt, name, [...fns.keys(), ...FUNCTIONS, ...(ctx.draw ? Object.keys(DRAWING) : []), ...[...CALLS.values()].filter((c) => c.use === 'any' || ctx[c.use]).map((c) => c.name)], 'a function');
    if (name === 'random' && !ctx.random) return notHere(e, 'random', ctx, 'pick the number in tick or state, so replays stay exact');
    e.ref = { in: 'builtin' };
    return types.some((t) => t.k === 'unknown') ? UNKNOWN : builtinType(e, types);
  }

  /** A call to one of the functions in reference.js. */
  function newCall(e, f, ctx) {
    const { args } = e;
    e.ref = { in: f.use };
    const least = f.list.filter((a) => !a.optional).length;
    if (args.length < least || (args.length > f.list.length && !f.more)) {
      args.forEach((x) => infer(x, ctx));
      error('K202', `${f.name} takes ${least === f.list.length ? least : `${least} to ${f.list.length}`} value${f.list.length === 1 ? '' : 's'}, but got ${args.length}`, signature(f), e);
      return f.result;
    }
    args.forEach((x, i) => {
      const spec = f.list[i];
      if (spec) return void wants(x, spec.type, ctx, `${spec.name} in ${f.name}`);
      if (f.name === 'compound') return void wants(x, i % 2 ? VEC3_M : { k: 'shape' }, ctx, 'a part of compound');
      const t = infer(x, ctx);
      if (!['num', 'bool', 'vec2', 'vec3', 'string', 'color', 'enum', 'unknown'].includes(t.k)) error('K202', `${f.name} can't show ${describe(t)}`, null, x);
      if (t.k === 'enum') x.names = enums.get(t.name);
      return undefined;
    });
    if (f.name === 'compound' && args.length % 2) error('K202', 'every shape in compound needs an offset after it', 'compound(box(1 m, 1 m, 1 m), vec3(0 m, 0 m, 0 m), ...)', e);
    if (f.name === 'scatter' && args[0].kind === 'string' && !KINDS.includes(args[0].value)) unknown(args[0], args[0].value, KINDS, 'something to scatter');
    if (f.name === 'tone' && args[0].kind === 'string' && !['sine', 'triangle', 'square', 'saw'].includes(args[0].value)) unknown(args[0], args[0].value, ['sine', 'triangle', 'square', 'saw'], 'a wave');
    if (f.gives === 'joint') return { k: 'joint' };
    return f.result;
  }

  function countArgs(e, n) {
    if (e.args.length === n) return true;
    error('K202', `${e.name} takes ${n} value${n === 1 ? '' : 's'}, but got ${e.args.length}`, null, e);
    return false;
  }

  function drawType(e, types, ctx) {
    if (!ctx.draw) return notHere(e, e.name, ctx, usesOf(e.name).length ? `${e.name} belongs in ${usesOf(e.name).map((u) => HOME[u]).join(' or ')} for 3D, or draw for 2D` : 'move it into the draw block');
    e.ref = { in: 'draw' };
    const spec = DRAWING[e.name];
    const wants = spec ?? ['length', 'length', ...types.slice(2).map(() => null)];
    if (spec ? !countArgs(e, spec.length) : types.length < 3 && !countArgs(e, 3)) return NOTHING;
    wants.forEach((want, i) => {
      if (want) expectType(want === 'string' && types[i].k === 'color' ? STRING : types[i], e.args[i], want === 'length' ? num(M_DIM) : STRING, e.name);
      else if (!['num', 'bool', 'vec2', 'vec3', 'string', 'color', 'enum', 'unknown'].includes(types[i].k)) error('K202', `label can't show ${describe(types[i])}`, null, e.args[i]);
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
    const sizes = { abs: 1, sign: 1, floor: 1, ceil: 1, round: 1, sqrt: 1, sin: 1, cos: 1, tan: 1, length: 1, normalize: 1, clamp: 3, lerp: 3, vec3: 3, approach: 3 };
    if (!countArgs(e, sizes[name] ?? 2)) return UNKNOWN;
    switch (name) {
      case 'abs': return number(0) ? t[0] : UNKNOWN;
      case 'sign': return number(0) ? num() : UNKNOWN;
      case 'floor': case 'ceil': case 'round': return plain(0), num();
      case 'min': case 'max': case 'mod': case 'random': return number(0) && number(1) ? alike(0, 1) : UNKNOWN;
      case 'clamp': return number(0) && number(1) && number(2) ? alike(0, 1, 2) : UNKNOWN;
      case 'lerp':
        plain(2);
        if (t[0].k === 'color' || t[0].k === 'rot') return alike(0, 1);
        return hasDim(t[0]) ? alike(0, 1) : (number(0), UNKNOWN);
      case 'approach':
        if (!hasDim(t[0])) return number(0), UNKNOWN;
        if (alike(0, 1).k !== 'unknown' && number(2)) expectType(t[2], args[2], num(isZero(args[0]) ? t[1].dim : t[0].dim), 'the step of approach');
        return isZero(args[0]) ? t[1] : t[0];
      case 'sqrt': {
        if (!number(0)) return UNKNOWN;
        if (t[0].dim.every((v) => v % 2 === 0)) return num(t[0].dim.map((v) => v / 2));
        unitProblem('K201', `the square root of ${formatDim(t[0].dim)} is not a real unit`, 'check the formula', args[0]);
        return UNKNOWN;
      }
      case 'sin': case 'cos': case 'tan':
        if (isBare(args[0]) && !isZero(args[0])) {
          unitProblem('K203', `is this angle in degrees or radians?`, `write ${name}(${textOf(args[0])} deg) or ${name}(${textOf(args[0])} rad)`, args[0], swap(args[0], `${textOf(args[0])} deg`));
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
