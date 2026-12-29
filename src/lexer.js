// Turns source text into tokens. A number and its unit are one token.

import { SyntaxStop, closest, makeDiagnostic } from './diagnostics.js';
import { NONE, parseUnit, unitNames } from './units.js';

export const KEYWORDS = new Set([
  'game', 'sketch', 'ship', 'rate', 'input', 'const', 'state', 'entity', 'fn', 'tick', 'draw',
  'always', 'goal', 'playtest', 'explore', 'let', 'var', 'if', 'then', 'else', 'for', 'in',
  'return', 'and', 'or', 'not', 'true', 'false', 'all', 'any', 'count', 'run', 'hold', 'set',
  'expect', 'within', 'bots', 'time',
]);

const SYMBOLS = [
  '->', '..', '+=', '-=', '*=', '/=', '==', '!=', '<=', '>=', '&&', '||',
  '{', '}', '(', ')', '[', ']', ',', ':', ';', '.', '+', '-', '*', '/', '^', '<', '>', '=', '!',
];

const NUMBER = /(?:\d[\d_]*)(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?/y;
const PER = /1(?:\/[A-Za-z]+(?:\^\d+)?)+/y;
const UNIT = /[A-Za-z]+(?:\^-?\d+)?(?:[*/][A-Za-z]+(?:\^-?\d+)?)*/y;
const NAME = /[A-Za-z_][A-Za-z0-9_]*/y;

const match = (re, text, at) => {
  re.lastIndex = at;
  return re.exec(text)?.[0] ?? null;
};

export function tokenize(source) {
  const tokens = [];
  let i = 0;
  let line = 1;
  let lineStart = 0;

  const at = (len, from = i) => ({ line, col: from - lineStart + 1, len });
  const stop = (message, help, len = 1, from = i) => {
    throw new SyntaxStop(makeDiagnostic('error', 'K001', message, help, at(len, from)));
  };
  const push = (type, value, len, extra) => {
    tokens.push({ type, value, ...at(len), ...extra });
    i += len;
  };

  while (i < source.length) {
    const c = source[i];
    if (c === '\n') {
      push('newline', '\n', 1);
      line++;
      lineStart = i;
    } else if (c === ' ' || c === '\t' || c === '\r') {
      i++;
    } else if (source.startsWith('//', i)) {
      while (i < source.length && source[i] !== '\n') i++;
    } else if (c === '"') {
      let j = i + 1;
      while (j < source.length && source[j] !== '"' && source[j] !== '\n') j++;
      if (source[j] !== '"') stop('this text never ends', 'add a closing " on the same line', j - i);
      push('string', source.slice(i + 1, j), j + 1 - i);
    } else if (c >= '0' && c <= '9') {
      readNumber();
    } else {
      const name = match(NAME, source, i);
      if (name) {
        push(KEYWORDS.has(name) ? 'keyword' : 'name', name, name.length);
        continue;
      }
      const symbol = SYMBOLS.find((s) => source.startsWith(s, i));
      if (!symbol) {
        const code = source.codePointAt(i);
        const shown = code < 32 ? `character code ${code}` : `"${String.fromCodePoint(code)}"`;
        stop(`unexpected ${shown}`, 'remove it, or check for a typo');
      }
      push('symbol', symbol, symbol.length);
    }
  }
  tokens.push({ type: 'newline', value: '\n', ...at(1) }, { type: 'end', value: 'the end of the file', ...at(1) });
  return tokens;

  function readNumber() {
    const digits = match(NUMBER, source, i);
    const value = Number(digits.replaceAll('_', ''));
    if (!Number.isFinite(value)) stop('this number is too big', null, digits.length);
    let j = i + digits.length;
    while (source[j] === ' ') j++;
    // `3 1/s` means three each second.
    const word = match(UNIT, source, j) ?? (source[j - 1] === ' ' ? match(PER, source, j) : null);
    const head = word && (match(NAME, source, j) ?? word);
    if (!word || KEYWORDS.has(head)) {
      return push('number', value, digits.length, { unit: null, scale: 1, dim: NONE, text: digits });
    }
    let text = word;
    let unit = parseUnit(text);
    // `3 m*speed` multiplies by a variable, so give back trailing parts that are not units.
    while (!unit && /[*/]/.test(text)) {
      text = text.slice(0, Math.max(text.lastIndexOf('*'), text.lastIndexOf('/')));
      unit = parseUnit(text);
    }
    if (!unit) {
      const near = closest(head, unitNames());
      stop(`"${head}" is not a unit I know`, near ? `did you mean ${digits} ${near}?` : `units include ${unitNames().slice(0, 12).join(', ')}`, head.length, j);
    }
    push('number', value * unit.scale, j + text.length - i, { unit: text, scale: unit.scale, dim: unit.dim, text: digits });
  }
}
