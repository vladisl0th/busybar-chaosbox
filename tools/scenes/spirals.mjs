// ---- Spirals ----------------------------------------------------------------------------------------------------
//
// An excitable medium: the Belousov–Zhabotinsky reaction in a dish, the same mathematics as the waves that run
// through a heart and the slime mould gathering. Barkley's model (1991): u, the excitation, fires when pushed past a
// threshold and spreads to its neighbours; v, the recovery, follows it and holds the ground refractory behind the
// wave, so waves can't cross each other and annihilate where they meet, and a broken wave curls round its free end
// into a spiral that turns for ever. How excitable the medium is follows Lorenz's convection: more, and the spirals
// break up into turbulence; less, and a few great rotors calm the dish. Coloured as the reaction is, orange and red
// fronts over its blue. Specks of dust in the dish (small spots that never fire) break the passing waves, and the
// broken ends curl into new spirals, as they do in a real dish. Steered back to the hub, the fields are pulled and the reaction keeps its fronts sharp.

import { blank, smooth, stream } from "../common.mjs";
import { Box, H, W, mix, rgb } from "../engine.mjs";

const FINE = 3;
const GW = W * FINE;
const GH = H * FINE;
/** Barkley's model: time step, steps a frame, and ε (how much faster excitation runs than recovery). */
const DT = 0.02;
const STEPS = 8;
const EPS = 0.02;
const BLUE = rgb("#0A2A8A");
const NAVY = rgb("#06103A");
const FRONT = rgb("#FF6A1A");
const HOT = rgb("#FFE070");
const TAIL = rgb("#C0185A");
/** The specks of dust in the dish, the same in every run of a build: the fine cells that never fire. */
const DUST = (() => {
  const rand = stream(5101);
  const dust = new Uint8Array(GW * GH);
  for (let n = 0; n < 7; n++) {
    const cx = Math.floor(rand() * GW);
    const cy = Math.floor(rand() * GH);
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const x = cx + dx;
      const y = cy + dy;
      if (x >= 0 && y >= 0 && x < GW && y < GH) dust[y * GW + x] = 1;
    }
  }
  return dust;
})();

export class Spirals {
  constructor(seed) {
    this.rand = stream(5111 + seed);
    const place = stream(5103);
    this.box = new Box({ r: 28, state: [2, 2, 20], dt: 0.004 });
    this.u = new Float32Array(GW * GH);
    this.v = new Float32Array(GW * GH);
    // Spirals to start, by the cross-field trick: a front cut off half way, with recovering ground behind it, curls
    // round its free end.
    for (let n = 0; n < 4; n++) {
      const cx = Math.floor((0.15 + 0.7 * place()) * GW);
      const cy = Math.floor((0.3 + 0.4 * place()) * GH);
      const up = place() < 0.5;
      for (let y = 0; y < GH; y++) {
        if (up ? y > cy : y < cy) continue;
        for (let x = cx; x < cx + 3 && x < GW; x++) this.u[y * GW + x] = 1;
        for (let x = Math.max(0, cx - 4); x < cx; x++) this.v[y * GW + x] = 0.8;
      }
    }
  }

  snapshot() {
    return { lorenz: this.box.s.slice(), u: this.u.slice(), v: this.v.slice() };
  }

  static restore(s, seed) {
    const scene = new Spirals(seed);
    scene.box.s = s.lorenz.map((x) => x + (scene.rand() - 0.5) * 3);
    scene.u = s.u.slice();
    scene.v = s.v.slice();
    // A little excitation of its own here and there: new waves, new spirals.
    for (let n = 0; n < 3; n++) {
      const cx = Math.floor(scene.rand() * GW);
      const cy = Math.floor(scene.rand() * GH);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const x = cx + dx;
        const y = cy + dy;
        if (x >= 0 && y >= 0 && x < GW && y < GH && scene.v[y * GW + x] < 0.1) scene.u[y * GW + x] = 1;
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

  step() {
    this.box.step();
    const [X, , Z] = this.box.s;
    // Barkley's a and b: Lorenz's convection turning how readily the medium fires.
    const a = 0.75 + 0.12 * Math.tanh(X / 10);
    const b = 0.02 + 0.04 * smooth((Z - 14) / 26);
    // A spark now and then, as in a real dish (dust, a bubble): a new wave where the ground has recovered.
    if (this.rand() < 0.015) {
      const i = Math.floor(this.rand() * GW * GH);
      if (this.v[i] < 0.05) this.u[i] = 1;
    }
    let { u, v } = this;
    for (let s = 0; s < STEPS; s++) {
      const nu = new Float32Array(GW * GH);
      const nv = new Float32Array(GW * GH);
      for (let y = 0; y < GH; y++) {
        for (let x = 0; x < GW; x++) {
          const i = y * GW + x;
          // No-flux walls: the dish's edge.
          const l = x > 0 ? u[i - 1] : u[i + 1];
          const r = x < GW - 1 ? u[i + 1] : u[i - 1];
          const t = y > 0 ? u[i - GW] : u[i + GW];
          const d = y < GH - 1 ? u[i + GW] : u[i - GW];
          const lap = l + r + t + d - 4 * u[i];
          const thresh = (v[i] + b) / a;
          nu[i] = DUST[i] ? 0 : Math.min(1, Math.max(0, u[i] + DT * ((u[i] * (1 - u[i]) * (u[i] - thresh)) / EPS + lap * 0.55)));
          nv[i] = v[i] + DT * (u[i] - v[i]);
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
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        let u = 0;
        let v = 0;
        for (let dy = 0; dy < FINE; dy++) {
          for (let dx = 0; dx < FINE; dx++) {
            u += this.u[(y * FINE + dy) * GW + x * FINE + dx];
            v += this.v[(y * FINE + dy) * GW + x * FINE + dx];
          }
        }
        u /= FINE * FINE;
        v /= FINE * FINE;
        // The resting medium blue; the front orange to yellow at its hottest; the refractory tail behind it red,
        // fading back to blue as it recovers.
        let c = mix(NAVY, BLUE, 0.5 + 0.5 * Math.sin(x * 0.08 + y * 0.1));
        c = mix(c, TAIL, smooth(v * 1.6) * 0.75);
        c = mix(c, mix(FRONT, HOT, smooth((u - 0.6) / 0.4)), smooth(u * 1.8));
        frame.set(x, y, c, 255);
      }
    }
    return frame;
  }
}
