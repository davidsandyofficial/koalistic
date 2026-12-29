// Writes the parts of the docs that come from the language itself: llms.txt, reference.html
// and the version numbers. Run it with `npm run docs`; a test checks that it has been run.

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { fullGuide, guide, topics } from '../src/guide.js';

const root = new URL('../', import.meta.url);
const read = (name) => readFileSync(new URL(name, root), 'utf8');
const { version } = JSON.parse(read('package.json'));
const escaped = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const words = (s) => s.split(/(`[^`]+`)/).map((p) => (p[0] === '`' && p.length > 1 ? `<code>${escaped(p.slice(1, -1))}</code>` : escaped(p))).join('').replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** Just enough Markdown for our own guide: headings, lists, tables, paragraphs and code. */
export function toHtml(text) {
  const out = [];
  let list = null;
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const item = /^(- |\d+\. )(.*)/.exec(line);
    const kind = item && (item[1] === '- ' ? 'ul' : 'ol');
    if (list && kind !== list) {
      out.push(`</${list}>`);
      list = null;
    }
    if (line.startsWith('```')) {
      const from = i + 1;
      for (i++; !lines[i].startsWith('```');) i++;
      out.push(`<pre>${escaped(lines.slice(from, i).join('\n'))}</pre>`);
    } else if (line.startsWith('## ')) out.push(`<h2 id="${slug(line.slice(3))}">${words(line.slice(3))}</h2>`);
    else if (item) {
      if (!list) out.push(`<${kind}>`);
      list = kind;
      out.push(`<li>${words(item[2])}</li>`);
    } else if (line.startsWith('|')) {
      const rows = [];
      for (; lines[i]?.startsWith('|'); i++) rows.push(lines[i].slice(1, -1).split('|').map((c) => c.trim()));
      i--;
      const row = (cells, tag) => `<tr>${cells.map((c) => `<${tag}>${words(c)}</${tag}>`).join('')}</tr>`;
      out.push(`<div class="scroll"><table><thead>${row(rows[0], 'th')}</thead><tbody>${rows.slice(2).map((r) => row(r, 'td')).join('')}</tbody></table></div>`);
    } else if (line.trim()) out.push(`<p>${words(line)}</p>`);
  }
  if (list) out.push(`</${list}>`);
  return out.join('\n');
}

export function referencePage() {
  const body = topics.filter((t) => t.name !== 'example').map((t) => toHtml(guide(t.name))).join('\n\n');
  const contents = [...body.matchAll(/<h2 id="([^"]+)">(.*?)<\/h2>/g)].map(([, id, title]) => `  <li><a href="#${id}">${title}</a></li>`).join('\n');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Koalistic reference: every function, material, joint and error</title>
<meta name="description" content="The full reference for the Koalistic game programming language: grammar, units, 3D shapes, real materials, physics joints, camera, light, sound, music and error codes.">
<link rel="canonical" href="https://davidsandyofficial.github.io/koalistic/reference.html">
<meta name="author" content="David Sandy">
<meta name="theme-color" content="#1f6b4a">
<meta property="og:type" content="article">
<meta property="og:site_name" content="Koalistic">
<meta property="og:title" content="Koalistic reference">
<meta property="og:description" content="Every function, material, joint and error code in the Koalistic game language.">
<meta property="og:url" content="https://davidsandyofficial.github.io/koalistic/reference.html">
<meta property="og:image" content="https://davidsandyofficial.github.io/koalistic/assets/social.png">
<link rel="icon" href="assets/koala.svg" type="image/svg+xml">
<link rel="stylesheet" href="assets/style.css">
<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "TechArticle",
  "headline": "Koalistic language reference",
  "description": "Every rule, function, material, joint, sound and error code in the Koalistic game programming language.",
  "url": "https://davidsandyofficial.github.io/koalistic/reference.html",
  "about": { "@id": "https://davidsandyofficial.github.io/koalistic/#language" },
  "author": { "@type": "Person", "@id": "https://davidsandyofficial.com/#david-sandy", "name": "David Sandy", "url": "https://davidsandyofficial.com/" }
}
</script>
</head>
<body>
<header class="wrap top">
  <a class="brand" href="./"><img src="assets/koala.svg" alt="" width="32" height="32">Koalistic</a>
  <nav aria-label="Main"><a href="./#games">Games</a><a href="guide.html">Guide</a><a href="https://github.com/davidsandyofficial/koalistic">GitHub</a></nav>
</header>
<main class="wrap guide">
<h1>Koalistic reference</h1>
<p>Everything in version ${version}, written from the same tables the compiler uses. New here? Start with the <a href="guide.html">guide</a>. Working with a coding agent? Give it <a href="llms.txt">llms.txt</a>, which is this page as plain text.</p>
<ul class="toc">
${contents}
</ul>

${body}
</main>
<footer class="wrap">Koalistic is free under the <a href="https://github.com/davidsandyofficial/koalistic/blob/main/LICENSE">MIT license</a>. Made by <a href="https://davidsandyofficial.com/">David Sandy</a>, who also runs <a href="https://sandymusiclab.com/">Sandy Music Lab</a> and <a href="https://narrowgatejc.com/">Narrow Gate JC</a>.</footer>
</body>
</html>
`;
}

/** Every generated file and what should be in it. */
export const written = () => ({
  'llms.txt': fullGuide(version),
  'reference.html': referencePage(),
  'index.html': read('index.html').replace(/"version": "[^"]*"/, `"version": "${version}"`),
  'CITATION.cff': read('CITATION.cff').replace(/^version: .*$/m, `version: ${version}`),
});

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const [name, text] of Object.entries(written())) writeFileSync(new URL(name, root), text);
  console.log(`Wrote the docs for version ${version}`);
}
