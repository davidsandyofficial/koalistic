// Films a script from the command line or for an AI agent. The film is made by a browser on this computer,
// because browsers can reach the graphics card and pack video; this finds one and tells it what to do.

import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { Refusal, framesOf } from './agent.js';
import { serve } from './serve.js';

const NAMES = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge', 'chrome'];
const PLACES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Chromium.app/Contents/MacOS/Chromium',
  ...['PROGRAMFILES', 'PROGRAMFILES(X86)', 'LOCALAPPDATA'].flatMap((k) => (process.env[k] ? [join(process.env[k], 'Google/Chrome/Application/chrome.exe'), join(process.env[k], 'Microsoft/Edge/Application/msedge.exe')] : [])),
];
/** A Chrome, Edge or Chromium on this computer, or null. KOALISTIC_BROWSER names one outright. */
export function findBrowser() {
  if (process.env.KOALISTIC_BROWSER) return process.env.KOALISTIC_BROWSER;
  const here = (process.env.PATH ?? '').split(delimiter).flatMap((folder) => NAMES.map((n) => join(folder, n)));
  return [...here, ...PLACES].find((p) => existsSync(p)) ?? null;
}

/**
 * @param {string} file the .koala file
 * @param {object} game from open()
 * @param {{ inputs?: object[], from?: number, seconds?: number, width?: number, height?: number, fps?: number, title?: string, seed?: number, quality?: string }} options
 * @param {{ note?: Function, ask?: (address: string) => void }} hear `ask` is called with a page to open when no browser is found
 * @returns {Promise<{ bytes: Buffer, seconds: number, codecs: string[] }>}
 */
export async function film(file, { program }, { inputs = [], from = 0, seconds, width = 1920, height = 1080, fps = 30, title = program.name, seed = 1, quality = 'high' } = {}, { note, ask } = {}) {
  if (width % 2 || height % 2 || width < 64 || height < 64 || width > 3840 || height > 3840) throw new Refusal('a film needs an even width and height, from 64 to 3840');
  if (![24, 25, 30, 50, 60].includes(fps)) throw new Refusal('a film can have 24, 25, 30, 50 or 60 pictures a second');
  const scripted = inputs.reduce((s, i) => s + (i?.for ?? 0), 0);
  const long = seconds ?? Math.max(1, (scripted || 10) - from);
  if (long > 180) throw new Refusal('a film can be 180 seconds long at most');
  const frames = framesOf(program, inputs, from + long).slice(0, Math.round((from + long) * program.rate));
  const browser = findBrowser();
  if (!browser && !ask) throw new Refusal('making a film needs Chrome, Edge or Chromium on this computer. Install one, or set KOALISTIC_BROWSER to where it is');
  let about = {};
  let server;
  let child;
  const own = browser && mkdtempSync(join(tmpdir(), 'koalistic-film-'));
  try {
    const bytes = await new Promise((done, fail) => {
      const job = { frames, before: Math.round(from * program.rate), width, height, fps, title, seed, quality, done, failed: (why) => fail(new Refusal(why)), note(n) {
        about = { ...about, ...n };
        note?.(n);
      } };
      serve(file, { port: 0, host: '127.0.0.1', film: job }).then((s) => {
        server = s;
        if (!browser) return void ask(server.film);
        child = spawn(browser, ['--headless=new', '--no-first-run', '--no-default-browser-check', '--mute-audio', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-background-timer-throttling', `--user-data-dir=${own}`, ...(process.getuid?.() === 0 ? ['--no-sandbox'] : []), server.film], { stdio: 'ignore' });
        child.on('error', (e) => fail(new Refusal(`I couldn't start ${browser} (${e.code})`)));
        child.on('exit', () => fail(new Refusal('the browser stopped before the film was finished')));
      }, fail);
    });
    return { bytes, seconds: about.seconds, codecs: about.codecs, pictures: about.pictures };
  } finally {
    if (child) {
      child.removeAllListeners('exit');
      const gone = new Promise((done) => child.on('exit', done));
      child.kill();
      await Promise.race([gone, new Promise((done) => setTimeout(done, 3000).unref())]);
    }
    server?.close();
    // The browser may still be putting its things away.
    if (own) await rm(own, { recursive: true, force: true, maxRetries: 12, retryDelay: 60 }).catch(() => {});
  }
}
