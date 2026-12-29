// Writes the checked tree out as plain JavaScript. Every name from the game gets a prefix,
// so a variable called constructor or __proto__ is just a variable.
//
//   S  the game state      I / P  every player's inputs now / on the previous tick
//   C  consts              R      random numbers      T   values chosen by tuning
//   M  maths               W      bodies and joints   G   shapes and joint makers
//   D  2D drawing          V      the 3D view         H   words on the screen     K  sounds

import { BODY_FIELDS } from './reference.js';

const DEFAULTS = {
  shape: 'null', material: '"plastic"', position: '[0, 0, 0]', velocity: '[0, 0, 0]', facing: '[0, 0, 0, 1]', spin: '[0, 0, 0]',
  steep: 'null', high: 'null', snowline: '1e9', mass: 'null', pieces: '0', fixed: 'false', upright: 'false', ghost: 'false', active: 'true', visible: 'true', color: 'null',
};
const WATCHED = ['position', 'velocity', 'facing', 'spin', 'active', 'fixed'];

export function generate(program, players = 1, land = null) {
  const rate = program.rate?.value ?? 60;
  const dt = `(1/${rate})`;
  const own = (name) => `["$${name}"]`;
  const local = (name) => `l$${name}`;
  const isVec = (e) => e.type.k === 'vec2' || e.type.k === 'vec3';
  const text = JSON.stringify;

  const expr = (e) => {
    switch (e.kind) {
      case 'number': return `(${e.value})`;
      case 'bool': return String(e.value);
      case 'string': return text(e.value);
      case 'name': return name(e);
      case 'index': return tables.has(e.entity.name) && e.type.k === 'row' ? row(e.entity.name, e.index) : `S${own(e.entity.name)}[${e.index}]`;
      case 'pick': return tables.has(e.entity.name) && e.type.k === 'row' ? row(e.entity.name, expr(e.index)) : `W.at(S${own(e.entity.name)}, ${expr(e.index)}, ${text(e.entity.name)})`;
      case 'field': return field(e);
      case 'call': return call(e);
      case 'unary': {
        if (e.op === 'not') return `(!${expr(e.a)})`;
        return isVec(e) ? `M.scale(${expr(e.a)}, -1)` : `(-${expr(e.a)})`;
      }
      case 'power': return `M.power(${expr(e.a)}, ${e.n})`;
      case 'binary': return binary(e);
      case 'choose': return `(${expr(e.cond)} ? ${expr(e.a)} : ${expr(e.b)})`;
      default: {
        const list = `S${own(e.entity.value)}`;
        const v = local(e.v.value);
        if (e.op === 'sum') {
          if (!isVec(e)) return `${list}.reduce((total, ${v}) => total + ${expr(e.body)}, 0)`;
          return `${list}.reduce((total, ${v}) => M.add(total, ${expr(e.body)}), ${e.type.k === 'vec2' ? '[0, 0]' : '[0, 0, 0]'})`;
        }
        const test = `(${v}) => ${expr(e.body)}`;
        if (e.op === 'count') return `${list}.filter(${test}).length`;
        return `${list}.${e.op === 'all' ? 'every' : 'some'}(${test})`;
      }
    }
  };

  const tables = new Map(program.tables.map((t, i) => [t.v.value, { i, file: text(t.file) }]));
  const row = (name, index) => `M.rowOf(${tables.get(name).file}, COLUMNS[${tables.get(name).i}], ${index})`;
  function field(e) {
    const { ref } = e;
    if (ref.in === 'row') return `${expr(e.a)}.${e.field}`;
    if (ref.in === 'rows') return `M.tableOf(${tables.get(ref.table).file}, COLUMNS[${tables.get(ref.table).i}]).length`;
    if (ref.in === 'enum') return `(${ref.value})`;
    if (ref.in === 'pressed' || ref.in === 'released') {
      const who = ref.of ? `${expr(ref.of)}.i` : '0';
      const [now, before] = [`I[${who}][${ref.index}]`, `P[${who}][${ref.index}]`];
      return ref.in === 'pressed' ? `(${now} && !${before})` : `(!${now} && ${before})`;
    }
    if (ref.in === 'here') return `I[${expr(e.a)}.i].here`;
    if (ref.in === 'playerInput') return `I[${expr(e.a)}.i][${ref.index}]`;
    if (ref.in === 'number') return `${expr(e.a)}.i`;
    if (ref.in === 'part') return `${expr(e.a)}[${ref.part}]`;
    if (ref.in === 'mass') return `W.mass(S, ${expr(e.a)})`;
    if (ref.in === 'joint') return `W.jointValue(S, ${expr(e.a)}, ${text(e.field)})`;
    return `${expr(e.a)}${own(e.field)}`;
  }

  function name(e) {
    if (e.ref.in === 'local') return local(e.name);
    if (e.ref.in === 'const') return `C${own(e.name)}`;
    if (e.ref.in === 'state') return `S${own(e.name)}`;
    if (e.ref.in === 'input') return `I[0][${e.ref.index}]`;
    if (e.ref.in === 'single') return `S${own(e.name)}[0]`;
    if (e.ref.in === 'group') return `S${own(e.name)}`;
    if (e.ref.in === 'material' || e.ref.in === 'sound') return text(e.name);
    if (e.ref.in === 'world') return 'null';
    if (e.ref.in === 'fnref') return `f$${e.name}`;
    if (e.ref.in === 'me') return 'ME';
    return { dt, time: `(S.t*${dt})`, PI: 'Math.PI', index: 'index' }[e.name];
  }

  function call(e) {
    const args = e.args.map((a) => (a.names ? `${text(a.names)}[${expr(a)}]` : expr(a)));
    const all = args.join(', ');
    const home = e.ref.in;
    if (home === 'fn') return `f$${e.name}(${all})`;
    if (home === 'draw') return `D.${e.name}(${all})`;
    if (home === 'shape' && e.name === 'landscape') return `Object.assign(G.landscape(${all}), { source: LAND })`;
    if (home === 'any') return `M.${e.name === 'turn' ? 'about' : e.name}(${all})`;
    if (home === 'shape' || home === 'joint') return `G.${home === 'joint' ? 'joints.' : ''}${e.name}(${all})`;
    if (home === 'view') return `V.${e.name}(${all})`;
    if (home === 'hud') return `H.${e.name}(${all})`;
    if (home === 'sound') return `K.${e.name}(${all})`;
    if (e.name === 'every' && home === 'ask') return `(S.t % Math.max(1, Math.round(${all} * ${rate})) === 0)`;
    if (home === 'ask' || home === 'act') return `W.${e.name}(${['S', ...args].join(', ')})`;
    return `${e.name === 'random' ? 'R' : `M.${e.name}`}(${all})`;
  }

  const combine = (op, a, b, aVec, bVec) => {
    if (!aVec && !bVec) return `(${a} ${op} ${b})`;
    if (op === '+') return `M.add(${a}, ${b})`;
    if (op === '-') return `M.sub(${a}, ${b})`;
    if (op === '/') return `M.shrink(${a}, ${b})`;
    return aVec ? `M.scale(${a}, ${b})` : `M.scale(${b}, ${a})`;
  };

  function binary(e) {
    if (e.a.type.k === 'rot' && e.op === '*') return `M.${isVec(e.b) ? 'rotate' : 'join'}(${expr(e.a)}, ${expr(e.b)})`;
    const js = { and: '&&', or: '||', '==': '===', '!=': '!==' }[e.op] ?? e.op;
    return combine(js, expr(e.a), expr(e.b), isVec(e.a), isVec(e.b));
  }

  function assign(s) {
    const { target } = s;
    let value = expr(s.value);
    if (s.op !== '=') value = combine(s.op[0], expr(target), value, isVec(target), isVec(s.value));
    if (target.kind === 'field' && target.ref.in === 'part') {
      const whole = expr(target.a);
      return `${whole} = M.part(${whole}, ${target.ref.part}, ${value});`;
    }
    return `${expr(target)} = ${value};`;
  }

  const block = (list) => `{ ${(list ?? []).map(statement).join('\n')} }`;

  function statement(s) {
    switch (s.kind) {
      case 'assign': return assign(s);
      case 'local': return `${s.mutable ? 'let' : 'const'} ${local(s.v.value)} = ${expr(s.value)};`;
      case 'if': return `if (${expr(s.cond)}) ${block(s.then)}${s.other ? ` else ${block(s.other)}` : ''}`;
      case 'forRange': {
        const i = local(s.v.value);
        return `for (let ${i} = ${s.from}; ${i} < ${s.to}; ${i}++) ${block(s.body)}`;
      }
      case 'forEntity': return `for (const ${local(s.v.value)} of S${own(s.entity.value)}) ${block(s.body)}`;
      case 'return': return s.value ? `return ${expr(s.value)};` : 'return;';
      default: return `${expr(s.call)};`;
    }
  }

  const visit = (owner, type, path) => {
    const parts = { vec2: 2, vec3: 3, rot: 4 }[type.k];
    if (parts) return ['x', 'y', 'z', 'w'].slice(0, parts).map((p, i) => `see(${owner}[${i}], ${path} + ".${p}");`).join(' ');
    if (type.k === 'color') return `see(M.colour_number(${owner}), ${path});`;
    return type.k === 'bool' ? `see(${owner} ? 1 : 0, ${path});` : `see(${owner}, ${path});`;
  };
  const types = { position: { k: 'vec3' }, velocity: { k: 'vec3' }, facing: { k: 'rot' }, spin: { k: 'vec3' }, active: { k: 'bool' }, fixed: { k: 'bool' } };
  const watched = (e) => {
    const mine = e.fields.filter((f) => !(e.body && Object.hasOwn(BODY_FIELDS, f.v.value))).map((f) => [f.v.value, f.type]);
    return [...mine, ...(e.body ? WATCHED.map((n) => [n, types[n]]) : [])];
  };
  const test = (value) => `(S_) => { S = S_; return ${expr(value)}; }`;
  const conditions = (list) => `[${list.map((r) => `{ label: ${text(r.label)}, test: ${test(r.value)} }`).join(', ')}]`;

  const step = (s) => {
    if (s.kind === 'run') return `{ op: "run", seconds: ${expr(s.seconds)} }`;
    if (s.kind === 'hold') {
      const held = s.inputs.map(({ v, player, value }) => `{ player: ${player?.value ?? 0}, input: ${program.inputs.findIndex((i) => i.value === v.value)}, value: ${value ? expr(value) : 'true'} }`);
      return `{ op: "hold", held: [${held.join(', ')}], seconds: ${expr(s.seconds)} }`;
    }
    if (s.kind === 'assign') return `{ op: "set", apply: (S_) => { S = S_; ${assign(s)} } }`;
    return `{ op: "expect", text: ${text(s.text)}, line: ${s.line}, within: ${s.within ? expr(s.within) : 0}, test: ${test(s.value)} }`;
  };
  const option = (kind) => {
    const found = program.explore.findLast((o) => o.kind === kind);
    return found ? expr(found.value) : 'null';
  };
  const table = (fields) => `{ ${fields.map((f) => `${f.v.value}: ${expr(f.value)}`).join(', ')} }`;
  const enter = (extra = '') => `S = S_; I = I_; P = P_; ${extra}`;

  const makeEntity = (e) => {
    const given = new Set(e.fields.map((f) => f.v.value));
    const defaults = e.body ? Object.entries(DEFAULTS).filter(([n]) => !given.has(n)).map(([n, v]) => `o${own(n)} = ${v};`) : [];
    return `S${own(e.v.value)} = [];
    for (let index = 0; index < ${e.size}; index++) {
      const o = Object.create(null);
      o.i = index;
      ${e.body ? `o.group = ${text(e.v.value)};` : ''}
      ${defaults.join(' ')}
      ${e.fields.map((f) => `o${own(f.v.value)} = ${expr(f.value)};`).join('\n      ')}
      S${own(e.v.value)}.push(o);
    }`;
  };

  return `"use strict";
let S, I, P, R, D, V, H, ME = 0;
const C = Object.create(null);
const COLUMNS = [${program.tables.map((t) => `{ ${t.columns.map((c) => `${text(c.v.value)}: ${['bool', 'color'].includes(c.type.k) ? text(c.type.k) : c.scale}`).join(', ')} }`).join(', ')}];
${program.consts.map((c) => `C${own(c.v.value)} = ${c.low ? `T[${text(c.v.value)}] ?? ` : ''}${expr(c.value)};`).join('\n')}
${land?.code ? `const LAND = { surveys: ${text(land.surveys)}, sites: ${text(land.sites)}, text: [${land.consts.map((c) => `M.constant(${text(c)}, C${own(c)})`).join(', ')}].join("\\n") + ${text(`
${land.code}`)} };` : ''}
${program.fns.map((f) => `function f$${f.v.value}(${f.params.map((x) => local(x.v.value)).join(', ')}) ${block(f.body)}`).join('\n')}
return {
  rate: ${rate},
  players: ${players},
  controls: ${text(program.inputs.map((v) => ({ name: v.value, kind: v.input ?? 'button' })))},
  bodyGroups: ${text(program.entities.filter((e) => e.body).map((e) => e.v.value))},
  jointGroups: ${text(program.joints.map((j) => ({ name: j.v.value, size: j.size })))},
  enums: ${text(Object.fromEntries(program.enums.map((e) => [e.v.value, e.values.map((v) => v.value)])))},
  keep: ${text(program.keep.map((v) => v.value))},
  materials: { ${program.materials.map((m) => `${text(m.v.value)}: ${table(m.fields)}`).join(', ')} },
  tunes: [${program.consts.filter((c) => c.low).map((c) => `{ name: ${text(c.v.value)}, value: C${own(c.v.value)}, low: ${expr(c.low)}, high: ${expr(c.high)}, line: ${c.value.line}, col: ${c.value.col}, len: ${c.value.len}, scale: ${c.value.kind === 'number' && c.value.unit ? c.value.value / Number(c.value.text.replaceAll('_', '')) || 1 : 1}, unit: ${text(c.value.unit ?? '')} }`).join(', ')}],
  matches: [${program.matches.map((m) => `{ file: ${text(m.file)}, columns: { ${m.columns.map((c) => `${text(c.v.value)}: ${test(c.value)}`).join(', ')} } }`).join(', ')}],
  init(R_, kept) {
    R = R_;
    S = Object.create(null);
    S.t = 0;
    S.dt = 1 / ${rate};
    S.events = [];
    ${program.state.map((f) => `S${own(f.v.value)} = ${expr(f.value)};`).join('\n    ')}
    kept?.(S);
    ${program.entities.map(makeEntity).join('\n    ')}
    return S;
  },
  joints(S_) {
    S = S_;
    return [${program.joints.map((j) => `Array.from({ length: ${j.size} }, (_, index) => (${expr(j.value)}))`).join(', ')}];
  },
  cloths(S_) {
    S = S_;
    const index = 0;
    void index;
    return [${program.cloths.map((c) => `{ name: ${text(c.v.value)}, ${table(c.fields).slice(1)}`).join(', ')}];
  },
  world(S_) {
    S = S_;
    return ${table(program.world ?? [])};
  },
  tick(S_, I_, P_, R_) { ${enter('R = R_;')} ${(program.tick ?? []).map(statement).join('\n')} },
  draw: ${program.draw ? `(S_, I_, P_, D_, me) => { ${enter('D = D_; ME = me;')} ${program.draw.map(statement).join('\n')} }` : 'null'},
  view: ${program.view ? `(S_, I_, P_, V_, me) => { ${enter('V = V_; ME = me;')} ${program.view.map(statement).join('\n')} }` : 'null'},
  hud: ${program.hud ? `(S_, I_, P_, H_, me) => { ${enter('H = H_; ME = me;')} ${program.hud.map(statement).join('\n')} }` : 'null'},
  sounds: { ${program.sounds.map((s) => `${text(s.v.value)}: [${s.layers.map(expr).join(', ')}]`).join(', ')} },
  music: { ${program.music.map((m) => `${text(m.v.value)}: { ${m.lines.filter((l) => l.what !== 'part').map((l) => (l.value ? `${l.what}: ${expr(l.value)}` : `${l.what}: true`)).concat(`parts: ${text(m.lines.filter((l) => l.what === 'part').map((l) => ({ instrument: l.at.value, notes: l.notes.value })))}`).join(', ')} }`).join(', ')} },
  visit(S, see) {
    ${program.state.map((f) => visit(`S${own(f.v.value)}`, f.type, text(f.v.value))).join('\n    ')}
    ${program.entities.map((e) => `for (const o of S${own(e.v.value)}) { const at = ${text(`${e.v.value}[`)} + o.i + "]"; ${watched(e).map(([n, t]) => visit(`o${own(n)}`, t, `at + ${text(`.${n}`)}`)).join(' ')} }`).join('\n    ')}
  },
  rules: ${conditions(program.rules)},
  goals: ${conditions(program.goals)},
  playtests: [${program.playtests.map((t) => `{ label: ${text(t.label)}, steps: [${t.steps.map(step).join(', ')}] }`).join(', ')}],
  explore: { bots: ${option('bots')}, seconds: ${option('time')} },
};`;
}
