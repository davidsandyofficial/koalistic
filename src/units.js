// Physical units. A dimension is an exponent list: [metre, kilogram, second, pixel].

const D = (m = 0, kg = 0, s = 0, px = 0) => [m, kg, s, px];

export const NONE = D();

const UNITS = new Map([
  ['m', [1, D(1)]],
  ['mm', [0.001, D(1)]],
  ['cm', [0.01, D(1)]],
  ['km', [1000, D(1)]],
  ['ft', [0.3048, D(1)]],
  ['inch', [0.0254, D(1)]],
  ['kg', [1, D(0, 1)]],
  ['g', [0.001, D(0, 1)]],
  ['s', [1, D(0, 0, 1)]],
  ['ms', [0.001, D(0, 0, 1)]],
  ['h', [3600, D(0, 0, 1)]],
  ['Hz', [1, D(0, 0, -1)]],
  ['N', [1, D(1, 1, -2)]],
  ['kN', [1000, D(1, 1, -2)]],
  ['J', [1, D(2, 1, -2)]],
  ['W', [1, D(2, 1, -3)]],
  ['Pa', [1, D(-1, 1, -2)]],
  ['px', [1, D(0, 0, 0, 1)]],
  ['rad', [1, D()]],
  ['deg', [Math.PI / 180, D()]],
]);

export const isUnitName = (name) => UNITS.has(name);
export const unitNames = () => [...UNITS.keys()];

export const sameDim = (a, b) => a.every((v, i) => v === b[i]);
export const isPlain = (d) => d.every((v) => v === 0);
export const mulDim = (a, b) => a.map((v, i) => v + b[i]);
export const divDim = (a, b) => a.map((v, i) => v - b[i]);
export const powDim = (a, n) => a.map((v) => v * n);

/** Parses `kg*m/s^2`. Returns { scale, dim }, or null when any part is not a unit. */
export function parseUnit(text) {
  const parts = /^([A-Za-z]+)(?:\^(-?\d+))?((?:[*/][A-Za-z]+(?:\^-?\d+)?)*)$/.exec(text);
  if (!parts) return null;
  let scale = 1;
  let dim = NONE;
  const all = `*${text}`.matchAll(/([*/])([A-Za-z]+)(?:\^(-?\d+))?/g);
  for (const [, op, name, exp] of all) {
    const unit = UNITS.get(name);
    if (!unit) return null;
    const n = Number(exp ?? 1);
    let factor = 1;
    for (let i = 0; i < Math.abs(n); i++) factor *= unit[0];
    if (n < 0 !== (op === '/')) scale /= factor;
    else scale *= factor;
    dim = op === '*' ? mulDim(dim, powDim(unit[1], n)) : divDim(dim, powDim(unit[1], n));
  }
  return { scale, dim };
}

const NAMED = [
  ['N', D(1, 1, -2)],
  ['J', D(2, 1, -2)],
  ['W', D(2, 1, -3)],
  ['Pa', D(-1, 1, -2)],
  ['N/m', D(0, 1, -2)],
];

/** Writes a dimension back as a unit, such as `m/s^2`. */
export function formatDim(dim) {
  if (isPlain(dim)) return 'a plain number';
  return unitText(dim);
}

/** Like formatDim, but returns '' for a plain number so it can follow a value. */
export function unitText(dim) {
  if (isPlain(dim)) return '';
  const named = NAMED.find(([, d]) => sameDim(d, dim));
  if (named) return named[0];
  const base = ['m', 'kg', 's', 'px'];
  const part = (i, e) => (e === 1 ? base[i] : `${base[i]}^${e}`);
  const top = [1, 0, 2, 3].filter((i) => dim[i] > 0).map((i) => part(i, dim[i]));
  const bottom = [1, 0, 2, 3].filter((i) => dim[i] < 0).map((i) => part(i, -dim[i]));
  return [top.join('*') || '1', ...bottom].join('/');
}
