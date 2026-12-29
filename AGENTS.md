# Koalistic for AI agents

Koalistic is a language and engine for 2D and 3D games. A game is one `.koala` text file.

## If you are writing a game

1. Read [llms.txt](llms.txt). It is the whole language, written from the compiler's own tables. `koalistic guide` prints the same thing.
2. Copy the example in it and change it a step at a time.
3. Use the tool server if you can: `node bin/koalistic.js mcp` speaks the Model Context Protocol over standard input and output. Otherwise use the commands below. Add `--json` to any of them.

| To | Use |
|---|---|
| find mistakes | `koalistic check game.koala` |
| apply the suggested edits | `koalistic fix game.koala` |
| play a script and read values | `koalistic run game.koala --inputs '[{"for":1,"move":[0,1]}]' --watch Ball.position,score` |
| see it | `koalistic look game.koala shot.png --at 2` |
| stand somewhere else and look | `koalistic look game.koala shot.png --eye 0,3,8 --target 0,1,0` |
| hear a sound, or get it described | `koalistic listen game.koala Ping ping.wav --json` |
| run playtests | `koalistic test game.koala` |
| let bots hunt for bugs | `koalistic explore game.koala --save bugs` |
| make a trailer | `koalistic film game.koala trailer.mp4 --time 10 --inputs '[...]'` |
| hand it over | `koalistic play game.koala` for a phone or computer, `koalistic build game.koala` for one web page |

Look early and look often. A camera facing the wrong way, or a thing inside the floor, is obvious in a picture and invisible in code.

Exit codes: 0 is good, 1 means a problem in the game, 2 means a problem with the command.

## If you are changing Koalistic itself

- There are no dependencies, and there must not be any. Node.js 20 or later.
- `npm test` runs everything. `npm run bench` runs the planted-bug comparison. `npm run docs` rewrites `llms.txt` and `reference.html`; run it after changing `src/reference.js`, `src/materials.js`, `src/guide.js` or the version.
- Write a failing test first.
- Anything that affects the game's state must give the same bits on every computer. In `maths`, `land`, `world`, `physics`, `collide`, `shapes`, `shatter`, `breaking`, `water`, `cloth`, `paths` and `runtime`, use only `+ - * /`, `Math.sqrt`, and the functions in `src/maths.js`. Never `**`, `Math.sin` or `Math.hypot` there. Pictures and sound may use anything, and so may `whitecaps` and `foamAt` in `water`.
- `src/reference.js` is the single list of functions. The checker, the docs and the tool server all read it.
- `src/land.js` and `src/glsl.js` hold the same sums, one for physics and one for the graphics card. Change both together, or cars will float above the road.
- `src/scene.js` turns a game into plain data. The live renderer, photo mode and the agent tools all start from it, so they always agree.
- The map of the source is in [CONTRIBUTING.md](CONTRIBUTING.md).
