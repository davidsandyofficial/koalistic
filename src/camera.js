// The person holding the camera: swings round gently, stays out of walls, and gets shaken by big hits.
// The player and the film maker both use it, so a film moves just as the game did.

import { cameraOf } from './scene.js';

const between = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

export function createOperator() {
  let eye = null;
  let aim = null;
  let shaking = 0;
  return {
    get eye() {
      return eye;
    },
    get aim() {
      return aim;
    },
    /** Which way the camera looks, as an arrow of length 1. */
    get forward() {
      const l = Math.hypot(...aim.map((v, i) => v - eye[i])) || 1;
      return aim.map((v, i) => (v - eye[i]) / l);
    },
    reset() {
      eye = aim = null;
      shaking = 0;
    },

    /** Moves on by one picture. */
    follow(scene, dt, sim, orbit) {
      shaking *= Math.exp(-dt * 5.5);
      const want = cameraOf(scene, orbit);
      if (scene.camera.kind !== 'chase' || !eye) {
        eye = want.eye.slice();
        aim = want.target.slice();
        return;
      }
      // Swing round gently, keep up exactly, and don't go through walls.
      const k = 1 - Math.exp(-dt * 6.5);
      const jump = Math.hypot(...want.eye.map((v, i) => v - eye[i])) > scene.camera.behind * 6;
      eye = jump ? want.eye.slice() : between(eye, want.eye, k);
      aim = jump ? want.target.slice() : between(aim, want.target, 1 - Math.exp(-dt * 14));
      const { world } = sim.state;
      const from = [scene.camera.position[0], scene.camera.position[1] + scene.camera.above * 0.4, scene.camera.position[2]];
      const gap = eye.map((v, i) => v - from[i]);
      const far = Math.hypot(...gap);
      if (world && far > 0.5) {
        const { distance, body } = world.physics.ray(world.bodies, from, gap, far + 0.3, scene.camera.body);
        if (body >= 0 && world.bodies[body].$fixed && distance < far + 0.3) eye = from.map((v, i) => v + (gap[i] / far) * Math.max(0.4, distance - 0.3));
      }
    },

    /** Something broke or blew up. The closer and bigger it was, the more the camera shakes. */
    jolt(e) {
      const far = eye ? Math.hypot(...e.at.map((v, i) => v - eye[i])) : 20;
      const force = e.do === 'blast' ? Math.cbrt(e.energy / 6e5) * 0.5 : Math.min(0.12, e.energy / 60000);
      shaking = Math.min(0.6, shaking + force / (1 + (far * far) / 60));
    },

    /** Where the camera is at a moment in seconds, with its shaking. */
    view(t, calm = false) {
      if (shaking <= 0.002 || calm) return { eye, target: aim };
      const sway = (k) => (Math.sin(t * 31 + k * 2.1) + Math.sin(t * 47 + k * 4.7)) * shaking * 0.12;
      const l = Math.hypot(...aim.map((v, i) => v - eye[i])) || 1;
      return { eye: eye.map((v, i) => v + sway(i) * 0.4), target: aim.map((v, i) => v + sway(i + 3) * l * 0.25) };
    },
  };
}
