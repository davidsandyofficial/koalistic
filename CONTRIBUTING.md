# Contributing

Thanks for helping. The most useful things right now are games that break Koalistic, and error messages that confused you.

## Report a bug

[Open an issue](https://github.com/davidsandyofficial/koalistic/issues) with the `.koala` file, what you expected, and what happened. If the bots found it, attach the `.replay.json` file.

## Change the code

1. Fork and clone the repository. There is nothing to install besides Node.js 20 or later.
2. Write a test that fails, in `test/`.
3. Make it pass, then run `npm test`. If you changed a function, a material or the guide, run `npm run docs` too.
4. Open a pull request that says what changed and why.

Where things live:

| File | Job |
|---|---|
| `src/lexer.js`, `src/parser.js` | Turn text into a syntax tree |
| `src/checker.js`, `src/units.js`, `src/reference.js` | Check names, units and what each block may do. `reference.js` is the one list of functions |
| `src/codegen.js`, `src/link.js`, `src/maths.js` | Write JavaScript that gives the same bits everywhere |
| `src/runtime.js`, `src/world.js` | Run a game one tick at a time, and run playtests |
| `src/shapes.js`, `src/collide.js`, `src/physics.js` | Solid things: what touches, and what happens next |
| `src/shatter.js`, `src/breaking.js` | Cut a shape into pieces, and work out what breaks and what holds |
| `src/land.js`, `src/glsl.js`, `src/survey.js` | Endless land for the physics, the same land for the graphics card, and real height data |
| `src/materials.js`, `src/water.js`, `src/cloth.js`, `src/paths.js` | Materials, waves, cloth, and ways round obstacles |
| `src/scene.js` | Turn a game into plain data for everything that shows it |
| `src/render.js`, `src/shaders.js`, `src/mesh.js`, `src/sky.js`, `src/textures.js` | The live 3D picture |
| `src/vista.js`, `src/scatter.js`, `src/plants.js`, `src/land-photo.js` | Endless land and what grows on it, live and in photos |
| `src/trace.js`, `src/photo.js`, `src/png.js`, `src/pictures.js` | Photo mode, and reading PNG and JPEG pictures for it |
| `src/synth.js`, `src/audio.js`, `src/hearing.js` | Sounds and music, and what walls and rooms do to them |
| `src/player.js`, `src/camera.js` | Controls, menus, the frame loop and the camera in a browser |
| `src/film.js`, `src/mp4.js`, `src/shoot.js` | Films: making one in a browser, writing the file, and starting it from the command line |
| `src/net.js`, `src/room.js`, `src/relay.js` | Online play |
| `src/serve.js`, `src/build.js`, `src/glb.js`, `src/unpack.js` | Live preview, one-page builds and models |
| `src/explore.js`, `src/fit.js`, `src/track.js` | Bots and replays, and learning from measurements |
| `src/agent.js`, `src/mcp.js`, `src/guide.js` | Tools and docs for AI agents |
| `assets/`, `*.html` | The website |

If you change how games run, the "recorded answer" test will fail on purpose. Only update it if old replays are meant to stop working, and say so in the changelog.
