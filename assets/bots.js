// Runs the bots away from the page, so the page never freezes.
import { compile, explore, runPlaytests } from '../src/index.js';

self.onmessage = ({ data }) => {
  const { program } = compile(data.source);
  if (!program) return self.postMessage({ id: data.id, failed: 'this game has errors' });
  try {
    const start = performance.now();
    const playtests = runPlaytests(program);
    const found = explore(program);
    return self.postMessage({ id: data.id, playtests, found, rate: program.rate, took: performance.now() - start });
  } catch (e) {
    return self.postMessage({ id: data.id, failed: e.message });
  }
};
