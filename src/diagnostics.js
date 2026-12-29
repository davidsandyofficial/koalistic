// Errors and warnings, written for people and for coding agents.

export class SyntaxStop extends Error {
  constructor(diagnostic) {
    super(diagnostic.message);
    this.diagnostic = diagnostic;
  }
}

/** `edit`, when there is one, is a replacement that a person or an agent can apply as it is. */
export const makeDiagnostic = (severity, code, message, help, at, edit) => ({
  severity,
  code,
  message,
  help: help ?? null,
  line: at.line,
  col: at.col,
  len: Math.max(1, at.len ?? 1),
  ...(edit ? { edit } : {}),
});

/** Applies every edit that doesn't overlap another. Returns the new text and how many it used. */
export function applyEdits(source, diagnostics) {
  const lines = source.split('\n');
  const edits = diagnostics.filter((d) => d.edit).map((d) => d.edit).sort((a, b) => b.line - a.line || b.col - a.col);
  let used = 0;
  let last = { line: Infinity, col: 0 };
  for (const e of edits) {
    if (e.line === last.line && e.col + e.len > last.col) continue;
    const text = lines[e.line - 1];
    lines[e.line - 1] = text.slice(0, e.col - 1) + e.text + text.slice(e.col - 1 + e.len);
    last = e;
    used++;
  }
  return { source: lines.join('\n'), used };
}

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

/** Edits to turn one word into another; swapping two neighbours counts as one. */
function distance(a, b) {
  const rows = [Array.from({ length: b.length + 1 }, (_, i) => i)];
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(rows[i - 1][j] + 1, row[j - 1] + 1, rows[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], rows[i - 2][j - 2] + 1);
    }
    rows.push(row);
  }
  return rows[a.length][b.length];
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
