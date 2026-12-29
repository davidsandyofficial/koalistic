// Packs a game into one HTML file that works anywhere, even without a connection.

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PARTS } from './link.js';

const HERE = dirname(fileURLToPath(import.meta.url));

/** Joins modules into one script. It understands exactly the import and export styles used in this folder. */
export function pack(...entries) {
  const done = new Map();
  const order = [];
  const nameOf = (file) => `$${file.replace(/\W/g, '_')}`;
  const visit = (file) => {
    if (done.has(file)) return;
    done.set(file, null);
    let text = readFileSync(join(HERE, file), 'utf8');
    const needs = [];
    const names = [];
    text = text.replace(/^import\s+([^;]+?)\s+from\s+'\.\/([\w.]+)';$/gm, (_, what, from) => {
      needs.push(from);
      const all = /^\* as (\w+)$/.exec(what);
      return all ? `const ${all[1]} = ${nameOf(from)};` : `const ${what.replace(/(\w+) as (\w+)/g, '$1: $2')} = ${nameOf(from)};`;
    });
    text = text.replace(/await import\('\.\/([\w.]+)'\)/g, (_, from) => {
      needs.push(from);
      return nameOf(from);
    });
    text = text.replace(/^export (async function|function|class|const|let) (\w+)/gm, (_, kind, name) => {
      names.push(name);
      return `${kind} ${name}`;
    });
    if (/^(import|export) /m.test(text)) throw new Error(`${file} uses an import or export that pack doesn't understand`);
    needs.forEach(visit);
    done.set(file, `const ${nameOf(file)} = (() => {\n${text}\nreturn { ${names.join(', ')} };\n})();`);
    order.push(file);
  };
  entries.forEach(visit);
  return order.map((f) => done.get(f)).join('\n');
}

const safe = (text) => text.replaceAll('</script', '<\\/script').replaceAll('<!--', '<\\!--');
const escaped = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const TYPES = { csv: 'text/csv', glb: 'model/gltf-binary', land: 'application/octet-stream', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4' };

/**
 * @param {object} program a compiled game
 * @param {{ folder: string, relay?: string, description?: string }} options where its models and recordings are
 * @returns {string} the page
 */
export function buildPage(program, { folder, relay, description }) {
  const files = {};
  for (const f of program.files) {
    const path = join(folder, f);
    if (!existsSync(path)) throw new Error(`the game uses ${f}, but there is no such file next to it`);
    files[f] = readFileSync(path).toString('base64');
  }
  const engine = pack('player.js', 'link.js', ...(relay ? ['room.js'] : []));
  const about = { name: program.name, mode: program.mode, inputs: program.inputs, fingerprint: program.fingerprint, files: program.files };
  const title = escaped(program.name);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"><link rel="icon" href="data:,">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${title}</title>
<meta name="description" content="${escaped(description ?? `${program.name}, a game made with Koalistic.`)}">
<meta name="generator" content="Koalistic (https://davidsandyofficial.github.io/koalistic/)">
<style>html, body { height: 100%; margin: 0; background: #0d1512; overflow: hidden; overscroll-behavior: none; }</style>
</head>
<body>
<noscript>This game needs JavaScript.</noscript>
<script type="module">
${safe(engine)}
const code = (${PARTS.join(', ')}) => {${safe(program.js)}
};
const program = $link_js.link(code, ${safe(JSON.stringify(about))});
const files = ${safe(JSON.stringify(files))};
const get = async (name) => Uint8Array.from(atob(files[name]), (c) => c.charCodeAt(0)).buffer;
const models = await $player_js.loadFiles(program, get);
globalThis.game = $player_js.playGame(document.body, program, { models, loadFile: get${relay ? `, connect: $room_js.roomsAt(${JSON.stringify(relay)})` : ''} });
</script>
</body>
</html>
`;
}
export const typeOf = (name) => TYPES[name.split('.').at(-1).toLowerCase()] ?? 'application/octet-stream';
