// Plays one of the examples on a page of its own: play.html?game=outback-rally
import { compile } from '../src/index.js';
import { loadFiles, playGame } from '../src/player.js';

const home = document.getElementById('game');
const name = new URLSearchParams(location.search).get('game') ?? 'outback-rally';
const sorry = (text) => {
  const back = Object.assign(document.createElement('a'), { href: './#games', textContent: 'See all the games' });
  const p = Object.assign(document.createElement('p'), { textContent: `${text} ` });
  p.append(back);
  home.replaceChildren(p);
};
try {
  if (!/^[a-z0-9-]{1,40}$/.test(name)) throw new Error('missing');
  const response = await fetch(`examples/${name}.koala`);
  if (!response.ok) throw new Error('missing');
  const { program, diagnostics } = compile(await response.text());
  if (!program) throw new Error(diagnostics[0].message);
  const get = async (file) => (await fetch(`examples/${file}`)).arrayBuffer();
  const models = await loadFiles(program, get);
  document.title = `${program.name}, made with Koalistic`;
  const links = [{ text: 'More games', href: './#games' }, { text: 'See the code', href: `https://github.com/davidsandyofficial/koalistic/blob/main/examples/${name}.koala` }];
  playGame(home, program, { models, loadFile: get, links });
} catch (e) {
  sorry(e.message === 'missing' ? 'There is no game with that name here.' : `This game didn't start. ${e.message}.`);
}
