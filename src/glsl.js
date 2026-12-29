// Translates the functions that shape land into GLSL, so that the graphics card can work out
// millions of heights itself. land.js holds the same sums for the physics.

import { GULLIES } from './land.js';

/** What the translated functions need: noise, erosion, roads and surveys, as in land.js and maths.js. */
export const LAND_MATHS = `
const float PI_ = 3.14159265358979;
uniform int uOne; // always 1. A loop that counts to 3 * uOne can't be written out three times over: see heightCode
vec3 fade_(vec3 t) { return t * t * t * (t * (t * 6.0 - 15.0) + 10.0); }
// Four corners at once, which drivers get ready several times faster than one by one.
float flat_(ivec3 i, vec3 a, vec2 f) {
  uvec4 h = (uvec4(i.x, i.x + 1, i.x, i.x + 1) * 0x27d4eb2du) ^ (uvec4(i.y, i.y, i.y + 1, i.y + 1) * 0x165667b1u) ^ (uvec4(i.z) * 0x1b873593u);
  h = (h ^ (h >> 15u)) * 0x2c1b3c6du; h = (h ^ (h >> 12u)) * 0x297a2d39u; h = (h ^ (h >> 15u)) & 15u;
  vec4 x = vec4(a.x, a.x - 1.0, a.x, a.x - 1.0), y = vec4(a.y, a.y, a.y - 1.0, a.y - 1.0), z = vec4(a.z);
  vec4 u = mix(y, x, vec4(lessThan(h, uvec4(8u)))), v = mix(mix(z, x, vec4(equal(h & 13u, uvec4(12u)))), y, vec4(lessThan(h, uvec4(4u))));
  vec4 g = u * (1.0 - 2.0 * vec4(h & 1u)) + v * (1.0 - vec4(h & 2u));
  return mix(mix(g.x, g.y, f.x), mix(g.z, g.w, f.x), f.y); }
float noise_(float x, float y, float z) {
  vec3 p = vec3(x, y, z); vec3 q = floor(p); ivec3 i = ivec3(q); vec3 a = p - q; vec3 f = fade_(a);
  return mix(flat_(i, a, f.xy), flat_(i + ivec3(0, 0, 1), a - vec3(0, 0, 1), f.xy), f.z); }
float noise_(float x, float y) { vec3 p = vec3(x, y, 0.0); vec3 q = floor(p); vec3 a = p - q; return flat_(ivec3(q), a, fade_(a).xy); }
float noise_(float x) { return noise_(x, 0.0); }
float ridge_(float n) { return max(0.0, 1.0 - 1.7 * sqrt(n * n + 0.003)); }
float ridges_(float x, float y, float z) { return ridge_(noise_(x, y, z)); }
float ridges_(float x, float y) { return ridges_(x, y, 0.0); }
float ease_(float t) { return smoothstep(0.0, 1.0, t); }
float round_(float x) { return floor(x + 0.5); }
float power_(float a, int n) { float r = 1.0; for (int i = 0; i < abs(n); i++) r *= a; return n < 0 ? 1.0 / r : r; }
uint hash2_(ivec2 p) {
  uint h = (uint(p.x) * 0x27d4eb2du) ^ (uint(p.y) * 0x165667b1u);
  h = (h ^ (h >> 15u)) * 0x2c1b3c6du; h = (h ^ (h >> 12u)) * 0x297a2d39u; return h ^ (h >> 15u); }
float wave_(float t) { float u = 4.0 * abs(t - floor(t) - 0.5) - 1.0; float v = u * u; return u * (1.5707903 - v * (0.6458929 - v * (0.0794344 - v * 0.0043331))); }
vec2 gullies_(vec2 p, vec2 s) {
  vec2 q = floor(p); ivec2 i = ivec2(q); vec2 t = vec2(0); float w = 0.0;
  for (int b = -uOne; b <= uOne; b++) for (int a = -uOne; a <= uOne; a++) {
    uint h = hash2_(i + ivec2(a, b));
    vec2 d = p - q - vec2(a, b) - 0.25 - vec2(float(h & 0xffffu), float(h >> 16u)) / 131070.0;
    float k = max(0.0, 1.0 - dot(d, d) * 0.64); k *= k * k; float g = dot(d, s);
    t += k * vec2(wave_(g), wave_(g - 0.25)); w += k; }
  return t / w; }
`;

const num = (v) => {
  const t = String(Math.fround(v));
  return /[.e]/.test(t) ? t : `${t}.0`;
};
/** A constant as GLSL, called by the finished game because tuning can change it. */
export const constant = (name, v) => (Array.isArray(v) ? `const vec${v.length} c_${name} = vec${v.length}(${v.map(num).join(', ')});` : typeof v === 'number' ? `const float c_${name} = ${num(v)};` : typeof v === 'boolean' ? `const bool c_${name} = ${v};` : '');

const TYPES = { num: 'float', bool: 'bool', vec2: 'vec2', vec3: 'vec3' };
const SAME = new Set(['abs', 'min', 'max', 'clamp', 'sign', 'floor', 'ceil', 'sqrt', 'sin', 'cos', 'tan', 'mod', 'length', 'dot', 'cross', 'distance', 'vec2', 'vec3', 'exp', 'log', 'pow', 'asin', 'acos']);
const OWN = { lerp: 'mix', atan2: 'atan', noise: 'noise_', ridges: 'ridges_', ease: 'ease_', round: 'round_', normalize: 'normalize' };

/**
 * @param {object} program a checked syntax tree
 * @returns {{ code: string, surveys: string[], names: Set<string>, consts: string[], sites: object, problems: { at: object, what: string }[] }}
 */
export function landCode(program) {
  const fns = new Map(program.fns.map((f) => [f.v.value, f]));
  const wanted = [];
  const seek = (e) => {
    if (!e || typeof e !== 'object') return;
    if (Array.isArray(e)) return void e.forEach(seek);
    if (e.kind === 'call' && (e.name === 'landscape' || e.name === 'scatter')) for (const a of e.args) if (a.ref?.in === 'fnref') wanted.push(a.name);
    for (const key of ['value', 'args', 'a', 'b', 'cond', 'call', 'then', 'other', 'body']) seek(e[key]);
  };
  program.entities.forEach((e) => e.fields.forEach((f) => seek(f.value)));
  seek(program.view);
  const names = new Set();
  const consts = new Set();
  const surveys = [];
  const problems = [];
  const out = [];
  const order = []; // names, each after the ones it calls
  const no = (at, what) => {
    problems.push({ at, what });
    return '0.0';
  };
  const text = (e) => {
    switch (e.kind) {
      case 'number': return num(e.value);
      case 'bool': return String(e.value);
      case 'name':
        if (e.ref.in === 'local') return `l_${e.name}`;
        if (e.ref.in === 'const') return consts.add(e.name), `c_${e.name}`;
        return e.name === 'PI' ? 'PI_' : no(e, `${e.name} changes while the game runs`);
      case 'field': return e.ref.in === 'part' ? `${text(e.a)}.${e.field}` : e.ref.in === 'enum' ? num(e.ref.value) : no(e, 'it looks at something that changes while the game runs');
      case 'unary': return e.op === 'not' ? `(!${text(e.a)})` : `(-${text(e.a)})`;
      case 'power': return `power_(${text(e.a)}, ${e.n})`;
      case 'binary': return `(${text(e.a)} ${{ and: '&&', or: '||' }[e.op] ?? e.op} ${text(e.b)})`;
      case 'choose': return `(${text(e.cond)} ? ${text(e.a)} : ${text(e.b)})`;
      case 'call': {
        if (e.ref.in === 'fn') return visit(e.name), `f_${e.name}(${e.args.map(text).join(', ')})`;
        if (e.name === 'survey') {
          const file = e.args[0].value;
          if (!surveys.includes(file)) surveys.push(file);
          return `survey${surveys.indexOf(file)}_(${e.args.slice(1).map(text).join(', ')})`;
        }
        const name = SAME.has(e.name) ? e.name : OWN[e.name];
        return name ? `${name}(${e.args.map(text).join(', ')})` : no(e, `${e.name} can't be used to shape land`);
      }
      default: return no(e, 'land can only be shaped with numbers and vectors');
    }
  };
  const block = (list) => `{ ${(list ?? []).map(statement).join(' ')} }`;
  function statement(s) {
    switch (s.kind) {
      case 'local': return TYPES[s.value.type.k] ? `${TYPES[s.value.type.k]} l_${s.v.value} = ${text(s.value)};` : no(s, 'land can only be shaped with numbers and vectors') && '';
      case 'assign': return `${text(s.target)} ${s.op} ${text(s.value)};`;
      case 'if': return `if (${text(s.cond)}) ${block(s.then)}${s.other ? ` else ${block(s.other)}` : ''}`;
      case 'forRange': return `for (int i_${s.v.value} = ${s.from}; i_${s.v.value} < ${s.to}; i_${s.v.value}++) { float l_${s.v.value} = float(i_${s.v.value}); ${(s.body ?? []).map(statement).join(' ')} }`;
      case 'return': return `return ${text(s.value)};`;
      default: return no(s, 'land can only be worked out, not acted on') && '';
    }
  }
  function visit(name) {
    if (names.has(name)) return;
    names.add(name);
    const f = fns.get(name);
    const kinds = [f.result, ...f.params.map((p) => p.type)].map((t) => TYPES[t?.k]);
    if (kinds.includes(undefined)) return void no(f, 'land can only be shaped with numbers and vectors');
    const body = block(f.body); // visits what it calls first
    out.push(`${kinds[0]} f_${name}(${f.params.map((p, i) => `${kinds[i + 1]} l_${p.v.value}`).join(', ')}) ${body}`);
    order.push(name);
  }
  wanted.forEach(visit);
  const sites = {};
  if (!problems.length) for (const name of order) out.push(inTwoSteps(fns.get(name), sites, text));
  return { code: out.join('\n'), surveys, names, consts: [...consts], sites, problems };
}

/**
 * Drivers write out every call to noise in full, and land can have twenty of them, which takes a Windows driver many
 * seconds. So each function is written twice more: a_ only collects the places that it wants to know the noise at, and
 * u_ uses the answers, which one short loop has worked out in between. A place that itself depends on noise can't be
 * collected; those calls stay as they were. `sites` gets how many places each function collects.
 */
function inTwoSteps(f, sites, plain) {
  const type = (t) => TYPES[t?.k];
  const none = { float: '0.0', bool: 'false', vec2: 'vec2(0.0)', vec3: 'vec3(0.0)' };
  const unsure = new Set(); // names of values that depend on noise
  let count = 0;
  let round = ''; // which time around a loop, for the places inside it
  let late = 0; // above 0 where noise decides whether we get here at all
  const both = (parts, write) => ({ a: write(parts.map((p) => p.a)), u: write(parts.map((p) => p.u)), wild: parts.some((p) => p.wild) });
  const when = (wild, go) => {
    if (wild) late += 1;
    const r = go();
    if (wild) late -= 1;
    return r;
  };
  const at = (n) => {
    const text = `at + ${count}${round}`;
    count += n;
    return text;
  };
  function part(e) {
    switch (e.kind) {
      case 'name': return { a: plain(e), u: plain(e), wild: e.ref.in === 'local' && unsure.has(e.name) };
      case 'field': return e.ref.in === 'part' ? both([part(e.a)], ([a]) => `${a}.${e.field}`) : both([], () => plain(e));
      case 'unary': return both([part(e.a)], ([a]) => `(${e.op === 'not' ? '!' : '-'}${a})`);
      case 'power': return both([part(e.a)], ([a]) => `power_(${a}, ${e.n})`);
      case 'binary': {
        const a = part(e.a);
        const b = when(a.wild && (e.op === 'and' || e.op === 'or'), () => part(e.b));
        return both([a, b], ([x, y]) => `(${x} ${{ and: '&&', or: '||' }[e.op] ?? e.op} ${y})`);
      }
      case 'choose': {
        const c = part(e.cond);
        const [a, b] = when(c.wild, () => [part(e.a), part(e.b)]);
        return both([c, a, b], ([x, y, z]) => `(${x} ? ${y} : ${z})`);
      }
      case 'call': {
        const given = (e.name === 'survey' ? e.args.slice(1) : e.args).map(part);
        const wild = given.some((p) => p.wild);
        const list = (k) => given.map((p) => p[k]);
        if (e.ref.in === 'fn') {
          const n = sites[e.name];
          if (n === 0) return both(given, (g) => `f_${e.name}(${g.join(', ')})`);
          if (wild || late || n === null) return { a: none[type(e.type)] ?? '0.0', u: `f_${e.name}(${list('u').join(', ')})`, wild: true };
          const where = at(n);
          return { a: `a_${e.name}(${[...list('a'), where].join(', ')})`, u: `u_${e.name}(${[...list('u'), where].join(', ')})`, wild: true };
        }
        if (e.name === 'noise' || e.name === 'ridges') {
          if (wild || late) return { a: '0.0', u: `${OWN[e.name]}(${list('u').join(', ')})`, wild: true };
          const where = at(1);
          return { a: `ask_(${[...list('a'), where].join(', ')})`, u: e.name === 'noise' ? `nOut[${where}]` : `ridge_(nOut[${where}])`, wild: true };
        }
        const head = plain(e).split('(')[0]; // its name in GLSL
        return both(given, (g) => `${head}(${g.join(', ')})`);
      }
      default: return both([], () => plain(e));
    }
  }
  const nameOf = (e) => (e.kind === 'field' ? nameOf(e.a) : e.name);
  const block = (list) => both((list ?? []).map(statement), (s) => `{ ${s.join(' ')} }`);
  const leaves = (list) => (list ?? []).some((s) => s.kind === 'return' || leaves(s.then) || leaves(s.other) || leaves(s.body));
  function statement(s) {
    switch (s.kind) {
      case 'local': {
        const v = part(s.value);
        if (v.wild || late) unsure.add(s.v.value);
        return both([v], ([x]) => `${type(s.value.type)} l_${s.v.value} = ${x};`);
      }
      case 'assign': {
        const v = part(s.value);
        if (v.wild || late) unsure.add(nameOf(s.target));
        return both([v], ([x]) => `${plain(s.target)} ${s.op} ${x};`);
      }
      case 'if': {
        const c = part(s.cond);
        const [then, other] = when(c.wild, () => [block(s.then), s.other ? block(s.other) : null]);
        if (c.wild && (leaves(s.then) || leaves(s.other))) late += 1; // whatever follows may not be reached
        return both(other ? [c, then, other] : [c, then], ([x, y, z]) => `if (${x}) ${y}${z ? ` else ${z}` : ''}`);
      }
      case 'forRange': {
        // Go through it until nothing more turns out to depend on noise, then once more to write it down.
        const [from, outer, i] = [count, round, `i_${s.v.value}`];
        let known;
        do {
          known = unsure.size;
          count = from;
          block(s.body);
        } while (unsure.size > known);
        const each = count - from;
        count = from;
        round = `${outer} + (${i} - ${s.from}) * ${each}`;
        const body = block(s.body);
        round = outer;
        count = from + each * Math.max(0, s.to - s.from);
        return both([body], ([x]) => `for (int ${i} = ${s.from}; ${i} < ${s.to}; ${i}++) { float l_${s.v.value} = float(${i}); ${x} }`);
      }
      default: return both([part(s.value)], ([x]) => `return ${x};`);
    }
  }
  const body = block(f.body);
  const name = f.v.value;
  sites[name] = count > MOST_SITES ? null : count;
  if (!sites[name]) return '';
  const takes = [...f.params.map((p) => `${type(p.type)} l_${p.v.value}`), 'int at'].join(', ');
  return `${type(f.result)} a_${name}(${takes}) ${body.a}\n${type(f.result)} u_${name}(${takes}) ${body.u}`;
}
const MOST_SITES = 48;

/** A function of a place, as text that works out all its noise in one loop when there is enough of it to matter. */
const askTwice = (land, list, args) => {
  const most = Math.max(0, ...list.map((n) => land.sites?.[n] ?? 0));
  return { most, ask: (n) => (land.sites?.[n] ? `a_${n}(${args}, 0);` : ''), use: (n) => `${land.sites?.[n] ? 'u' : 'f'}_${n}(${args}${land.sites?.[n] ? ', 0' : ''})` };
};
/** How full a place is, for every function in a list; `which` says which one to go by. */
export function fillCode(names, land) {
  const { most, ask, use } = askTwice(land, names, 'p.x, p.y');
  return `float fill_(vec2 p, int which) {
${names.map((n, i) => (ask(n) ? `  if (which == ${i}) ${ask(n)}\n` : '')).join('')}${most ? `  hear_(${most});\n` : ''}${names.map((n, i) => `  if (which == ${i}) return ${use(n)};\n`).join('')}  return 1.0;
}`;
}

/** The whole program text that gives the height of one landscape at a place. */
export function heightCode({ names: [height, route], depth, width }, land) {
  const f = (v) => num(v);
  const own = (name) => name.replace(/^f\$/, '');
  const { most, ask, use } = askTwice(land, [own(height)], 'p.x, p.y');
  const way = askTwice(land, route ? [own(route)] : [], 'z');
  const room = Math.max(1, ...Object.values(land.sites ?? {}));
  return `${LAND_MATHS}
// The places that noise is wanted at, and the noise there. See inTwoSteps in glsl.js.
vec3 nIn[${room}]; float nOut[${room}];
float ask_(float x, float y, float z, int i) { nIn[i] = vec3(x, y, z); return 0.0; }
float ask_(float x, float y, int i) { return ask_(x, y, 0.0, i); }
float ask_(float x, int i) { return ask_(x, 0.0, 0.0, i); }
void hear_(int n) { for (int i = 0; i < n * uOne; i++) nOut[i] = noise_(nIn[i].x, nIn[i].y, nIn[i].z); }
${land.surveys.map((_, i) => `uniform highp sampler2D uSurvey${i}; uniform vec3 uSurveyBox${i};
float survey${i}_(float x, float z) {
  vec2 n = uSurveyBox${i}.yz - 1.0; vec2 p = vec2(x, z) / uSurveyBox${i}.x + n * 0.5; p -= floor(p / (2.0 * n)) * 2.0 * n; p = mix(p, 2.0 * n - p, step(n, p));
  vec2 i = min(n - 1.0, floor(p)); vec2 t = p - i; vec2 u = 1.0 - t;
  vec4 a = vec4(u.x * u.x * u.x, 3.0 * t.x * t.x * t.x - 6.0 * t.x * t.x + 4.0, -3.0 * t.x * t.x * t.x + 3.0 * t.x * t.x + 3.0 * t.x + 1.0, t.x * t.x * t.x) / 6.0;
  vec4 b = vec4(u.y * u.y * u.y, 3.0 * t.y * t.y * t.y - 6.0 * t.y * t.y + 4.0, -3.0 * t.y * t.y * t.y + 3.0 * t.y * t.y + 3.0 * t.y + 1.0, t.y * t.y * t.y) / 6.0;
  float h = 0.0;
  for (int q = 0; q < 4; q++) for (int r = 0; r < 4; r++) h += a[r] * b[q] * texelFetch(uSurvey${i}, clamp(ivec2(i) + ivec2(r - 1, q - 1), ivec2(0), ivec2(n)), 0).r;
  return h; }`).join('\n')}
${land.text}
float height_(vec2 p) { ${ask(own(height))}${most ? ` hear_(${most});` : ''} return ${use(own(height))}; }
// Windows writes short loops and every call out in full, and then takes minutes over the result. So the land is
// asked for in one place only, inside loops whose length it can't foresee.
float eroded_(vec2 p, float finest) {
  ${depth > 0 ? `float h = 0.0; vec2 g = vec2(0);
  for (int k = 0; k < 3 * uOne; k++) {
    float q = height_(p + vec2(k == 1 ? 6.0 : 0.0, k == 2 ? 6.0 : 0.0));
    if (k == 0) h = q; else if (k == 1) g.x = q - h; else g.y = q - h; }
  g /= 6.0; float a = ${f(depth)}; float f = 1.0 / ${f(depth * 5.5)};
  for (int k = 0; k < ${GULLIES} * uOne; k++) {
    if (f * finest > 0.45) break; // finer than this picture of the land can show
    float l = length(g) + 1e-6; float m = l * l / (l * l + 0.09); float e = a * m * m * m; if (e < 0.004) break;
    vec2 s = vec2(-g.y, g.x) / l; vec2 c = gullies_(p * f + float(k) * vec2(5.13, 9.71), s);
    h += e * (c.x - 0.3); g -= e * c.y * 3.77 * f * s; a *= 0.48; f *= 1.97; }` : 'float h = height_(p);'}
  return h; }
${route ? `vec2 road_(vec2 p) {
  vec2 c = vec2(0.0); float s = 0.0;
  for (int k = 0; k < 3 * uOne; k++) { float z = p.y + (k == 1 ? 4.0 : k == 2 ? -4.0 : 0.0); ${way.ask(own(route))}${way.most ? ` hear_(${way.most});` : ''} vec2 r = ${way.use(own(route))}; if (k == 0) c = r; else s += k == 1 ? r.x : -r.x; }
  s /= 8.0; return vec2((p.x - c.x) / sqrt(1.0 + s * s), c.y); }
float land_(vec2 p, float finest) {
  float h = eroded_(p, finest); vec2 r = road_(p); float d = abs(r.x); if (d > 420.0) return h;
  float crown = r.y - 0.018 * min(d, ${f(width / 2)}) - 0.05 * clamp(d - ${f(width / 2)}, 0.0, 1.6); float e = d - ${f(width / 2 + 1.6)};
  if (e <= 0.0) return crown;
  float room = 0.09 * e + 0.016 * e * e; float off = h - crown; return crown + off / sqrt(1.0 + off * off / (room * room)); }` : 'vec2 road_(vec2 p) { return vec2(1e6, 0.0); }\nfloat land_(vec2 p, float finest) { return eroded_(p, finest); }'}
`;
}
