// Writes the checked tree out as plain JavaScript. Every name from the game gets a prefix,
// so a variable called constructor or __proto__ is just a variable.
//
//   S  the game state      I / P  inputs held now / on the previous tick
//   C  consts              R      random numbers      D  drawing      M  maths

export function generate(program) {
  const rate = program.rate?.value ?? 60;
  const dt = `(1/${rate})`;
  const own = (name) => `["$${name}"]`;
  const local = (name) => `l$${name}`;
  const isVec = (e) => e.type.k === 'vec2' || e.type.k === 'vec3';

  const expr = (e) => {
    switch (e.kind) {
      case 'number': return `(${e.value})`;
      case 'bool': return String(e.value);
      case 'string': return JSON.stringify(e.value);
      case 'name': return name(e);
      case 'index': return `S${own(e.entity.name)}[${e.index}]`;
      case 'field': {
        if (e.ref.in === 'pressed') return `(I[${e.ref.index}] && !P[${e.ref.index}])`;
        if (e.ref.in === 'number') return `${expr(e.a)}.i`;
        if (e.ref.in === 'part') return `${expr(e.a)}[${e.ref.part}]`;
        return `${expr(e.a)}${own(e.field)}`;
      }
      case 'call': return call(e);
      case 'unary': {
        if (e.op === 'not') return `(!${expr(e.a)})`;
        return isVec(e) ? `M.scale(${expr(e.a)}, -1)` : `(-${expr(e.a)})`;
      }
      case 'power': return `M.power(${expr(e.a)}, ${e.n})`;
      case 'binary': return binary(e);
      case 'choose': return `(${expr(e.cond)} ? ${expr(e.a)} : ${expr(e.b)})`;
      default: {
        const test = `(${local(e.v.value)}) => ${expr(e.body)}`;
        const list = `S${own(e.entity.value)}`;
        if (e.op === 'count') return `${list}.filter(${test}).length`;
        return `${list}.${e.op === 'all' ? 'every' : 'some'}(${test})`;
      }
    }
  };

  function name(e) {
    if (e.ref.in === 'local') return local(e.name);
    if (e.ref.in === 'const') return `C${own(e.name)}`;
    if (e.ref.in === 'state') return `S${own(e.name)}`;
    if (e.ref.in === 'input') return `I[${e.ref.index}]`;
    return { dt, time: `(S.t*${dt})`, PI: 'Math.PI', index: 'index' }[e.name];
  }

  function call(e) {
    const args = e.args.map(expr);
    if (e.ref.in === 'fn') return `f$${e.name}(${['S', ...args].join(', ')})`;
    if (e.ref.in === 'draw') return `D.${e.name}(${args.join(', ')})`;
    return `${e.name === 'random' ? 'R' : `M.${e.name}`}(${args.join(', ')})`;
  }

  const combine = (op, a, b, aVec, bVec) => {
    if (!aVec && !bVec) return `(${a} ${op} ${b})`;
    if (op === '+') return `M.add(${a}, ${b})`;
    if (op === '-') return `M.sub(${a}, ${b})`;
    if (op === '/') return `M.shrink(${a}, ${b})`;
    return aVec ? `M.scale(${a}, ${b})` : `M.scale(${b}, ${a})`;
  };

  function binary(e) {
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

  const block = (list) => `{ ${list.map(statement).join('\n')} }`;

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
      case 'return': return `return ${expr(s.value)};`;
      default: return `${expr(s.call)};`;
    }
  }

  const label = JSON.stringify;
  const visit = (owner, type, path) => {
    if (type.k === 'vec2' || type.k === 'vec3') {
      return ['x', 'y', 'z'].slice(0, type.k === 'vec2' ? 2 : 3).map((p, i) => `see(${owner}[${i}], ${path} + ".${p}");`).join(' ');
    }
    return type.k === 'bool' ? `see(${owner} ? 1 : 0, ${path});` : `see(${owner}, ${path});`;
  };
  const conditions = (list) => `[${list.map((r) => `{ label: ${label(r.label)}, test: (S) => ${expr(r.value)} }`).join(', ')}]`;

  const step = (s) => {
    if (s.kind === 'run') return `{ op: "run", seconds: ${expr(s.seconds)} }`;
    if (s.kind === 'hold') {
      const held = s.inputs.map((v) => program.inputs.findIndex((i) => i.value === v.value));
      return `{ op: "hold", inputs: [${held}], seconds: ${expr(s.seconds)} }`;
    }
    if (s.kind === 'assign') return `{ op: "set", apply: (S) => { ${assign(s)} } }`;
    return `{ op: "expect", text: ${label(s.text)}, line: ${s.line}, within: ${s.within ? expr(s.within) : 0}, test: (S) => ${expr(s.value)} }`;
  };
  const option = (kind) => {
    const found = program.explore.findLast((o) => o.kind === kind);
    return found ? expr(found.value) : 'null';
  };

  return `"use strict";
const C = Object.create(null);
${program.consts.map((c) => `C${own(c.v.value)} = ${expr(c.value)};`).join('\n')}
${program.fns.map((f) => `function f$${f.v.value}(${['S', ...f.params.map((x) => local(x.v.value))].join(', ')}) ${block(f.body)}`).join('\n')}
return {
  rate: ${rate},
  init(R) {
    const S = Object.create(null);
    S.t = 0;
    ${program.state.map((f) => `S${own(f.v.value)} = ${expr(f.value)};`).join('\n    ')}
    ${program.entities.map((e) => `S${own(e.v.value)} = Array.from({ length: ${e.size} }, (_, index) => {
      const o = Object.create(null);
      o.i = index;
      ${e.fields.map((f) => `o${own(f.v.value)} = ${expr(f.value)};`).join('\n      ')}
      return o;
    });`).join('\n    ')}
    return S;
  },
  tick(S, I, P, R) ${block(program.tick ?? [])},
  draw(S, I, P, D) ${block(program.draw ?? [])},
  visit(S, see) {
    ${program.state.map((f) => visit(`S${own(f.v.value)}`, f.type, label(f.v.value))).join('\n    ')}
    ${program.entities.map((e) => `for (const o of S${own(e.v.value)}) { const at = ${label(`${e.v.value}[`)} + o.i + "]"; ${e.fields.map((f) => visit(`o${own(f.v.value)}`, f.type, `at + ${label(`.${f.v.value}`)}`)).join(' ')} }`).join('\n    ')}
  },
  rules: ${conditions(program.rules)},
  goals: ${conditions(program.goals)},
  playtests: [${program.playtests.map((t) => `{ label: ${label(t.label)}, steps: [${t.steps.map(step).join(', ')}] }`).join(', ')}],
  explore: { bots: ${option('bots')}, seconds: ${option('time')} },
};`;
}
