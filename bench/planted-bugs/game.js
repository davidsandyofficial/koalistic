'use strict';
// The same game as game.koala, written the ordinary way.

const GRAVITY = 24;
const RUN = 6;
const JUMP = 11;
const dt = 1 / 60;

const state = { x: 0, y: 0, vy: 0, pull: 0, grounded: true, taken: false, score: 0, flag: 0, t: 0 };
let wasJumping = false;

function steps(n) { return n + 1; }

function tick(input) {
  const way = (input.right ? 1 : 0) - (input.left ? 1 : 0);
  state.x += way * RUN * dt;
  if (state.x > 10) { state.x = 10; }
  if (state.x < -10) { state.x = -10; }
  if (input.jump && !wasJumping && state.grounded) { state.vy = JUMP; }
  wasJumping = input.jump;
  const oldY = state.y;
  state.vy -= GRAVITY * dt;
  state.y += state.vy * dt;
  state.grounded = false;
  if (state.y <= 0) { state.y = 0; state.vy = 0; state.grounded = true; }
  if (state.x > 4 && state.x < 7 && state.vy <= 0 && oldY >= 2 && state.y <= 2) {
    state.y = 2; state.vy = 0; state.grounded = true;
    if (!state.taken) { state.score += 1; state.taken = true; }
  }
  state.pull = 1 / (Math.abs(state.x - 10) + 0.5);
  state.flag = Math.sin(state.t * dt);
  state.t++;
}

function draw(screen) {
  screen.circle(state.x, state.y, 0.4, '#6c757d');
}

return { state, tick, draw };
