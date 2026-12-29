// Errors and warnings, written for people and for coding agents.

export class SyntaxStop extends Error {
  constructor(diagnostic) {
    super(diagnostic.message);
    this.diagnostic = diagnostic;
  }
}

export const makeDiagnostic = (severity, code, message, help, at) => ({
  severity,
  code,
  message,
  help: help ?? null,
  line: at.line,
  col: at.col,
  len: Math.max(1, at.len ?? 1),
});

/** Renders one diagnostic with the source line and a caret under the problem. */
export function formatDiagnostic(d, source, filename = 'game.koala', paint = (_, s) => s) {
  const text = source.split('\n')[d.line - 1] ?? '';
  const visible = text.replace(/\t/g, ' ');
  const gutter = String(d.line);
  const pad = ' '.repeat(gutter.length);
  const caretLen = Math.min(d.len, Math.max(1, visible.length - d.col + 1));
  const caret = ' '.repeat(d.col - 1) + '^'.repeat(caretLen);
  const lines = [
    `${paint(d.severity, `${d.severity}[${d.code}]`)}: ${d.message}`,
    `${pad}--> ${filename}:${d.line}:${d.col}`,
    `${pad} |`,
    `${gutter} | ${visible}`,
    `${pad} | ${paint(d.severity, caret)}`,
  ];
  if (d.help) lines.push(`${pad} = help: ${d.help}`);
  return lines.join('\n');
}

function distance(a, b) {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const keep = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = keep;
    }
  }
  return row[b.length];
}

/** The closest known name, or null when nothing is close enough to be a typo. */
export function closest(name, candidates) {
  let best = null;
  let bestD = Math.max(1, Math.floor(name.length / 3)) + 1;
  for (const c of candidates) {
    const d = distance(name.toLowerCase(), c.toLowerCase());
    if (d < bestD) [best, bestD] = [c, d];
  }
  return best;
}
