# Contributing

Thanks for helping. The most useful things right now are games that break Koalistic, and error messages that confused you.

## Report a bug

[Open an issue](https://github.com/davidsandyofficial/koalistic/issues) with the `.koala` file, what you expected, and what happened. If the bots found it, attach the `.replay.json` file.

## Change the code

1. Fork and clone the repository. There is nothing to install besides Node.js 20 or later.
2. Write a test that fails, in `test/`.
3. Make it pass, then run `npm test`.
4. Open a pull request that says what changed and why.

Where things live:

| File | Job |
|---|---|
| `src/lexer.js`, `src/parser.js` | Turn text into a syntax tree |
| `src/checker.js`, `src/units.js` | Check names, units and what each block may do |
| `src/codegen.js`, `src/maths.js` | Write JavaScript that gives the same bits everywhere |
| `src/runtime.js` | Run a game one tick at a time, and run playtests |
| `src/explore.js` | Bots, shrinking and replay files |
| `src/canvas.js`, `assets/` | Drawing, and the website |

If you change how games run, the "recorded answer" test will fail on purpose. Only update it if old replays are meant to stop working, and say so in the changelog.
