// ---- Fireflies --------------------------------------------------------------------------------------------------
//
// A meadow at dusk where fireflies flash, and fall into step: Photinus carolinus does, in the Smoky Mountains. Each
// firefly is a pulse-coupled oscillator (Mirollo and Strogatz, 1990): an inner clock that runs up to a flash; each
// flash a firefly sees pushes its own clock on, the more the nearer it is to flashing itself, so that those in sight
// of one another are drawn into step, and the step spreads across the meadow in waves of light. How strongly they
// answer one another follows Lorenz's convection, as the evening warms and cools, so the synchrony builds, sweeps and
// dissolves. They drift about the meadow, each on its own slow wander. Their clocks are phases, steered back the short
// way round, so the joins are exact.

import { blank, smooth, stream, towardsAngles } from "../common.mjs";
import { Box, H, TAU, W, mix, rgb } from "../engine.mjs";

const COUNT = 70;
/** The flash's period (frames) at rest, and how long its light lasts. */
const PERIOD = 42;
const SKY_TOP = rgb("#0A1838");
const SKY_LOW = rgb("#24384A");
const DUSK = rgb("#4A3C58");
const TREES = rgb("#060A0C");
const GRASS = rgb("#0A1410");
const FLASH = rgb("#D8FF4A");
const FLASH_CORE = rgb("#FFFFC8");
/** How far (px) a firefly sees another's flash. */
const SIGHT = 13;

/** The land, the same in every run of a build: the treeline against the sky, and the grass in front. */
const LAND = (() => {
  const rand = stream(4301);
  const crowns = Array.from({ length: 11 }, () => ({ x: rand() * W, r: 2.5 + rand() * 3.5, h: 2 + rand() * 2.5 }));
  const trees = Array.from({ length: W }, (_, x) => {
    let top = 10.5 - 0.6 * Math.sin(x / 11);
    for (const c of crowns) {
      const d = Math.abs(x + 0.5 - c.x);
      if (d < c.r) top = Math.min(top, 10.5 - c.h * Math.sqrt(1 - (d / c.r) ** 2));
    }
    return top;
  });
  const grass = Array.from({ length: W }, () => 13.2 + rand() * 1.6);
  return { trees, grass };
})();

export class Fireflies {
  constructor(seed) {
    this.rand = stream(4311 + seed);
    const place = stream(4303);
    this.box = new Box({ r: 28, state: [1, 2, 18], dt: 0.0025 });
    // Each firefly: where it is and how fast it drifts; how near its depth (0 far, 1 near); its clock (a phase).
    this.x = Float64Array.from({ length: COUNT }, () => place() * W);
    /** Each one's height it likes to fly at: through the air over the meadow, near the grass to up by the trees. */
    this.home = Float64Array.from({ length: COUNT }, () => 4.5 + place() * 9.5);
    this.y = Float64Array.from(this.home);
    this.vx = new Float64Array(COUNT);
    this.vy = new Float64Array(COUNT);
    this.clock = Float64Array.from({ length: COUNT }, () => this.rand() * TAU);
    /** When each last flashed (frames ago): its light fades from then. */
    this.since = Float64Array.from({ length: COUNT }, () => 99);
  }

  snapshot() {
    return { lorenz: this.box.s.slice(), x: this.x.slice(), y: this.y.slice(), vx: this.vx.slice(), vy: this.vy.slice(), clock: this.clock.slice(), since: this.since.slice() };
  }

  static restore(s, seed) {
    const scene = new Fireflies(seed);
    scene.box.s = s.lorenz.map((x) => x + (scene.rand() - 0.5) * 2);
    for (const key of ["x", "y", "vx", "vy", "clock", "since"]) scene[key] = s[key].slice();
    // A few clocks nudged, so the waves go their own way.
    for (let i = 0; i < COUNT; i++) scene.clock[i] += (scene.rand() - 0.5) * 0.6;
    return scene;
  }

  pull(s, w) {
    for (let i = 0; i < 3; i++) this.box.s[i] += (s.lorenz[i] - this.box.s[i]) * w;
    for (const key of ["x", "y", "vx", "vy", "since"]) for (let i = 0; i < COUNT; i++) this[key][i] += (s[key][i] - this[key][i]) * w;
    towardsAngles(this.clock, s.clock, w);
  }

  /** Coupling now: how far a seen flash pushes a clock on, as Lorenz's convection runs warm or cool. */
  coupling() {
    return 0.005 + 0.07 * smooth((this.box.s[2] - 14) / 24);
  }

  step() {
    const { rand } = this;
    this.box.step();
    const pull = this.coupling();
    // Every clock runs on; those that come round flash, and their flashes push on the clocks of all that see them
    // (more for clocks nearer flashing themselves: Mirollo and Strogatz's concave rise), which may flash in turn.
    const flashed = [];
    for (let i = 0; i < COUNT; i++) {
      this.since[i]++;
      this.clock[i] += (TAU / PERIOD) * (1 + 0.09 * Math.sin(i * 7.3));
      if (this.clock[i] >= TAU) {
        this.clock[i] -= TAU;
        this.since[i] = 0;
        flashed.push(i);
      }
    }
    const seen = new Set(flashed);
    for (let n = 0; n < flashed.length; n++) {
      const j = flashed[n];
      for (let i = 0; i < COUNT; i++) {
        if (seen.has(i)) continue;
        const d = Math.hypot(this.x[i] - this.x[j], this.y[i] - this.y[j]);
        if (d > SIGHT) continue;
        const phase = this.clock[i] / TAU;
        if (phase < 0.15) continue;
        const next = phase + pull * (1 - d / SIGHT) * (0.3 + phase);
        if (next >= 1) {
          this.clock[i] = 0;
          this.since[i] = 0;
          seen.add(i);
          flashed.push(i);
        } else this.clock[i] = next * TAU;
      }
    }
    // Their slow wander about the meadow, kept above the grass and below the treetops.
    for (let i = 0; i < COUNT; i++) {
      this.vx[i] = this.vx[i] * 0.97 + (rand() - 0.5) * 0.012;
      this.vy[i] = this.vy[i] * 0.97 + (rand() - 0.5) * 0.008 + 0.0012 * (this.home[i] - this.y[i]);
      this.x[i] += this.vx[i];
      this.y[i] += this.vy[i];
      if (this.x[i] < -2) this.x[i] += W + 4;
      if (this.x[i] > W + 2) this.x[i] -= W + 4;
    }
  }

  draw() {
    const frame = blank();
    const light = new Float32Array(W * H * 3);
    // Their light: each flash a soft glow that fades over a third of a second, a bright core at its peak.
    for (let i = 0; i < COUNT; i++) {
      const glow = Math.exp(-this.since[i] / 3.5);
      if (glow < 0.01) continue;
      const near = 0.55 + 0.45 * Math.min(1, Math.max(0, (this.y[i] - 4.5) / 9.5));
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const px = Math.floor(this.x[i]) + dx;
          const py = Math.floor(this.y[i]) + dy;
          if (px < 0 || py < 0 || px >= W || py >= H) continue;
          const d2 = (px + 0.5 - this.x[i]) ** 2 + (py + 0.5 - this.y[i]) ** 2;
          const k = glow * near * Math.exp(-d2 / 0.9);
          const c = mix(FLASH, FLASH_CORE, Math.min(1, k * 1.2));
          for (let n = 0; n < 3; n++) light[(py * W + px) * 3 + n] += c[n] * k;
        }
      }
    }
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        // The dusk sky, its last light low behind the trees; the treeline and the grass dark against it, and lit a
        // little by the fireflies near them.
        const t = y / (H - 1);
        let c = mix(SKY_TOP, SKY_LOW, t).map((v, k) => v + DUSK[k] * 0.5 * smooth((t - 0.3) / 0.4));
        if (y + 0.5 > LAND.trees[x]) c = TREES;
        if (y + 0.5 > LAND.grass[x]) c = GRASS;
        const i = (y * W + x) * 3;
        frame.set(x, y, [0, 1, 2].map((k) => Math.min(255, c[k] + light[i + k])), 255);
      }
    }
    return frame;
  }
}
