// Tables: rows of numbers from .csv files, such as the pieces of every level.

const texts = new Map();
const made = new Map();
/** Remembers the text of a file, so that games can use it. */
export function addTable(file, text) {
  texts.set(file, text);
  made.delete(file);
}

/**
 * The rows of a table, checked and with their units worked out once.
 * @param {string} file
 * @param {Record<string, number | 'bool' | 'color'>} columns what to multiply each column by, or what else it holds
 */
export function tableOf(file, columns) {
  let found = made.get(file);
  if (found?.columns === columns) return found.rows;
  const text = texts.get(file);
  if (text === undefined) throw new Error(`the table "${file}" has not been loaded`);
  const [head, ...body] = text.trim().split(/\r?\n/).filter((r) => r.trim() && !/^#(?![0-9a-fA-F]{6}\b)/.test(r)).map((r) => r.split(/[,;\t]/).map((c) => c.trim()));
  const places = Object.keys(columns).map((name) => {
    const i = head.indexOf(name);
    if (i < 0) throw new Error(`${file} has no column called ${name}. It has ${head.join(', ')}`);
    return [name, i, columns[name]];
  });
  if (!body.length) throw new Error(`${file} has no rows`);
  const rows = body.map((cells, n) => Object.fromEntries(places.map(([name, i, how]) => {
    const cell = cells[i] ?? '';
    if (how === 'color') {
      if (!/^#[0-9a-fA-F]{6}$/.test(cell)) throw new Error(`${file} has "${cell}" in ${name}, row ${n + 1}, which is not a colour such as #3b7a57`);
      return [name, cell];
    }
    const v = Number(cell);
    if (cell === '' || !Number.isFinite(v)) throw new Error(`${file} has "${cell}" in ${name}, row ${n + 1}, which is not a number`);
    return [name, how === 'bool' ? v !== 0 : v * how];
  })));
  found = { columns, rows };
  made.set(file, found);
  return rows;
}

/** One row. An index before the start or past the end takes the nearest row there is. */
export function rowOf(file, columns, i) {
  const rows = tableOf(file, columns);
  return rows[Math.min(rows.length - 1, Math.max(0, Math.round(i) || 0))];
}
