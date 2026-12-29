# Changelog

## 0.2.0 (2026-12-29)

Koalistic is now a 3D game engine as well as a language. Games written for 0.1 still work.

**The world**
- `body`: solid things with real physics, in nine kinds of shape, from boxes and terrain to `.glb` models
- 40 real materials. One word sets weight, grip, bounce, sound and looks
- Joints: ball, hinge, weld, slider, rope, spring, and wheels with real tyres
- Wind, drag, water with waves and floating, cloth, and finding a way round obstacles

**Seeing and hearing it**
- A real-time WebGL 2 renderer with sun, sky, clouds, shadows, reflections, grass, water, depth of field and lamps in lumens
- Photo mode: a path tracer that runs without a graphics card or a screen
- Sounds worked out from materials, engines, layered effects, and music written as notes
- `view` for the camera and light, `hud` for words

**Playing it**
- Keys, mouse, touch and gamepads, without any setup
- `players 4`: online play that hides the delay and stays in step, with a small room server built in
- `koalistic play` for a live preview on a computer or phone, and `koalistic build` for a single web page

**AI agents**
- `koalistic mcp`: a tool server for the Model Context Protocol, old and new versions
- `run`, `look`, `listen` and `fix`, and a guide written from the compiler's own tables

**Learning from the real world**
- `tune` and `match`: `koalistic fit` finds the values behind a measured movement
- A page that measures things in your own videos

**The language**
- Colors, rotations, enums, vec3 bodies, sticks and turns, actions, `sum`, `keep`, custom materials
- `vec3(0, 0, 0)` fits any unit, and `3 1/s` can be written down
- Error K305: whose input is this?

**The bots**
- They can use sticks, drive onwards and commit to a direction

Replays saved with 0.1 still play in 2D games.

## 0.1.0 (2026-12-28)

The first version.

- Physical units, checked before the game runs
- `sketch` and `ship` modes
- `always` rules, goals and playtests
- Bots that hunt for bugs, with shortened replays
- Exact, seeded simulation
- Command line: `new`, `check`, `test`, `explore` and `replay`, each with `--json` where it helps
- A browser playground
