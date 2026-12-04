// ---- Coral ------------------------------------------------------------------------------------------------------
//
// Living coral: Gray–Scott reaction–diffusion (Pearson's classification, 1993). Two chemicals: U fed in everywhere,
// V feeding on it (U + 2V → 3V) and dying away; both spread, U twice as fast. As the feed rate F and kill rate k go,
// the same two equations grow coral that branches, spots like a leopard's, worms, or cells that grow and divide.
// Lorenz's convection walks (F, k) slowly through those regimes, so the colony keeps changing its nature: spots stretch
// into worms, worms break into dividing cells, cells crowd into coral. Drawn as a reef, lit from above: V's slopes
// shade it, so the forms stand out of the deep. Steered back to the hub, the fields are pulled and the reaction keeps
// its edges sharp, so forms swell and shrink into place rather than fade.

import { blank, smooth, stream } from "../common.mjs";
import { Box, H, W, mix, rgb } from "../engine.mjs";

/** The reaction runs on a grid twice as fine as the screen, wrapping round at its edges. */
const FINE = 2;
const GW = W * FINE;
const GH = H * FINE;
/** Reaction steps a frame, and the two diffusion rates. */
const STEPS = 12;
const DU = 0.2097;
const DV = 0.105;
/**
 * The regimes Lorenz walks along, in the order they lie on Pearson's map so that between any two the colony lives:
 * (F, k) for wandering spots, coral, worms, dividing cells, spots.
 */
const REGIMES = [
  [0.026, 0.051],
  [0.0545, 0.062],
  [0.058, 0.065],
  [0.0367, 0.0649],
  [0.035, 0.065],
];
const DEEP = rgb("#022A3A");
const SHALLOW = rgb("#0A6A78");
const CORAL = rgb("#FF5A6E");
const CORAL_LIT = rgb("#FFC0A0");
const CORAL_SHADE = rgb("#8A1A4A");

export class Coral {
  constructor(seed) {
    this.rand = stream(4911 + seed);
    const place = stream(4903);
    this.box = new Box({ r: 28, state: [1, 1, 18], dt: 0.004 });
    this.u = new Float32Array(GW * GH).fill(1);
    this.v = new Float32Array(GW * GH);
    // Seeded with V in a scatter of small patches.
    for (let n = 0; n < 40; n++) {
      const cx = Math.floor(place() * GW);
      const cy = Math.floor(place() * GH);
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const i = ((cy + dy + GH) % GH) * GW + ((cx + dx + GW) % GW);
          this.u[i] = 0.5;
          this.v[i] = 0.25;
        }
      }
    }
  }

  snapshot() {
    return { lorenz: this.box.s.slice(), u: this.u.slice(), v: this.v.slice() };
  }

  static restore(s, seed) {
    const scene = new Coral(seed);
    scene.box.s = s.lorenz.map((x) => x + (scene.rand() - 0.5) * 3);
    scene.u = s.u.slice();
    scene.v = s.v.slice();
    // A few new seeds of V, here and there: the colony grows its own way from them.
    for (let n = 0; n < 4; n++) {
      const cx = Math.floor(scene.rand() * GW);
      const cy = Math.floor(scene.rand() * GH);
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const i = ((cy + dy + GH) % GH) * GW + ((cx + dx + GW) % GW);
          scene.v[i] = Math.max(scene.v[i], 0.25);
        }
      }
    }
    return scene;
  }

  pull(s, w) {
    for (let i = 0; i < 3; i++) this.box.s[i] += (s.lorenz[i] - this.box.s[i]) * w;
    for (let i = 0; i < this.u.length; i++) {
      this.u[i] += (s.u[i] - this.u[i]) * w;
      this.v[i] += (s.v[i] - this.v[i]) * w;
    }
  }

  /** The feed and kill rates now: Lorenz's convection walking them along the regimes. */
  rates() {
    const [X, , Z] = this.box.s;
    const along = smooth(0.5 + X / 34) * 0.7 + smooth((Z - 12) / 30) * 0.3;
    const at = along * (REGIMES.length - 1);
    const i = Math.min(REGIMES.length - 2, Math.floor(at));
    const f = at - i;
    return [REGIMES[i][0] + (REGIMES[i + 1][0] - REGIMES[i][0]) * f, REGIMES[i][1] + (REGIMES[i + 1][1] - REGIMES[i][1]) * f];
  }

  step() {
    this.box.step();
    const [F, k] = this.rates();
    // Now and then a spore settles, so the colony can always grow again.
    if (this.rand() < 0.02) {
      const cx = Math.floor(this.rand() * GW);
      const cy = Math.floor(this.rand() * GH);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) this.v[((cy + dy + GH) % GH) * GW + ((cx + dx + GW) % GW)] = 0.25;
    }
    let { u, v } = this;
    for (let s = 0; s < STEPS; s++) {
      const nu = new Float32Array(GW * GH);
      const nv = new Float32Array(GW * GH);
      for (let y = 0; y < GH; y++) {
        const up = ((y + GH - 1) % GH) * GW;
        const dn = ((y + 1) % GH) * GW;
        const row = y * GW;
        for (let x = 0; x < GW; x++) {
          const l = (x + GW - 1) % GW;
          const r = (x + 1) % GW;
          const i = row + x;
          const lu = u[row + l] + u[row + r] + u[up + x] + u[dn + x] - 4 * u[i];
          const lv = v[row + l] + v[row + r] + v[up + x] + v[dn + x] - 4 * v[i];
          const uvv = u[i] * v[i] * v[i];
          nu[i] = u[i] + DU * lu - uvv + F * (1 - u[i]);
          nv[i] = v[i] + DV * lv + uvv - (F + k) * v[i];
        }
      }
      u = nu;
      v = nv;
    }
    this.u = u;
    this.v = v;
  }

  draw() {
    const frame = blank();
    const { v } = this;
    const at = (x, y) => v[((y + GH) % GH) * GW + ((x + GW) % GW)];
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        let sum = 0;
        let shade = 0;
        for (let dy = 0; dy < FINE; dy++) {
          for (let dx = 0; dx < FINE; dx++) {
            const fx = x * FINE + dx;
            const fy = y * FINE + dy;
            sum += at(fx, fy);
            // Lit from above: the slope of V facing up is bright, facing down in shade.
            shade += at(fx, fy - 1) - at(fx, fy + 1);
          }
        }
        const amount = smooth((sum / (FINE * FINE) - 0.12) / 0.18);
        const slope = Math.max(-1, Math.min(1, shade * 2.5));
        // The water: brighter towards the light above.
        const water = mix(SHALLOW, DEEP, y / (H - 1));
        const coral = slope < 0 ? mix(CORAL, CORAL_LIT, -slope) : mix(CORAL, CORAL_SHADE, slope);
        frame.set(x, y, mix(water, coral, amount), 255);
      }
    }
    return frame;
  }
}
