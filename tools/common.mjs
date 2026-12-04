// What every scene shares: the frame rate, the build's seed and the random numbers that follow from it, and a few
// small helpers. Scenes live in tools/scenes.mjs (the first ones) and tools/scenes/ (one file each).

import { Frame } from "./anim.mjs";
import { H, TAU, W, mix, random } from "./engine.mjs";

export const FPS = 25;

/**
 * The build's seed: every random choice in every scene follows from it, the scenery as well as the chaos, so each
 * build looks like no other. tools/make-anims.mjs draws it from the system's randomness and sets it here; set
 * CHAOSBOX_SEED to rebuild one exactly.
 */
export const SEED = Number(process.env.CHAOSBOX_SEED ?? 1);

/** Random numbers for one purpose (`salt`), from the build's seed. */
export function stream(salt) {
  return random((Math.imul(SEED, 0x9e3779b1) ^ Math.imul(salt + 1, 0x85ebca6b)) >>> 0);
}

/** An opaque frame: the scenes paint on black, so frames play without alpha. */
export function blank() {
  const f = new Frame(W, H);
  for (let i = 3; i < f.data.length; i += 4) f.data[i] = 255;
  return f;
}

/** A colour ramp: `stops` [at, colour] in order, read at `t`. */
export function ramp(stops, t) {
  if (t <= stops[0][0]) return stops[0][1];
  for (let i = 1; i < stops.length; i++) if (t <= stops[i][0]) return mix(stops[i - 1][1], stops[i][1], (t - stops[i - 1][0]) / (stops[i][0] - stops[i - 1][0]));
  return stops[stops.length - 1][1];
}

export const smooth = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/**
 * Pulls angles (radians, each a phase that only matters round the circle) `w` of the way to `to`, the short way
 * round: a clock that has run on is turned by at most half a turn, never wound back through all it has run.
 */
export function towardsAngles(a, to, w) {
  for (let i = 0; i < a.length; i++) {
    const d = ((((to[i] - a[i] + Math.PI) % TAU) + TAU) % TAU) - Math.PI;
    a[i] += d * w;
  }
}
