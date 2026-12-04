// ---- Slime ------------------------------------------------------------------------------------------------------
//
// Physarum polycephalum, the slime mould that once grew a fair copy of Tokyo's railway between oat flakes. Jones's
// model (2010): thousands of particles, each sensing the chemical trail a little ahead of it, left and right, turning
// towards the strongest, stepping forward and laying trail where it goes; the trail spreads and fades. From nothing
// but that, veins form, thicken where the traffic runs and wither where it doesn't. Food (the oat flakes) feeds the
// trail where it lies, each as rich as Lorenz's convection makes it, so as one grows and another wanes the network
// reroutes itself to the richer. Its veins pulse as the living thing's do (shuttle streaming), a wave of brightness
// running through them, sped up from minutes to seconds. Only the trail is drawn, so steered back to the hub only the trail and the food are
// pulled; the particles carry on unseen.

import { blank, smooth, stream, towardsAngles } from "../common.mjs";
import { Box, H, TAU, W, mix, rgb } from "../engine.mjs";

/** The mould grows on a grid four times as fine as the screen, in a dish walled all round. */
const FINE = 4;
const GW = W * FINE;
const GH = H * FINE;
const AGENTS = 2600;
/** Jones's parameters: how far ahead a particle senses, at what angle either side, how far it turns, how far it steps. */
const SENSE = { ahead: 9, angle: Math.PI / 4, turn: Math.PI / 4, step: 1 };
const DEPOSIT = 5;
const DECAY = 0.15;
const RAMP = [
  [0, rgb("#06080A")],
  [0.25, rgb("#3A1E06")],
  [0.55, rgb("#C07010")],
  [0.8, rgb("#FFC028")],
  [1, rgb("#FFF4B0")],
];
const OAT = rgb("#FFF8E0");

function glow(t) {
  const c = Math.min(1, Math.max(0, t));
  for (let i = 1; i < RAMP.length; i++) if (c <= RAMP[i][0]) return mix(RAMP[i - 1][1], RAMP[i][1], (c - RAMP[i - 1][0]) / (RAMP[i][0] - RAMP[i - 1][0]));
  return RAMP[RAMP.length - 1][1];
}

/** The oat flakes, the same in every run of a build: where each lies (fine grid). */
const OATS = (() => {
  const rand = stream(4701);
  return Array.from({ length: 8 }, (_, k) => ({ x: ((k + 0.15 + rand() * 0.7) / 8) * GW, y: (k % 2 ? 0.12 + rand() * 0.3 : 0.58 + rand() * 0.3) * GH }));
})();

export class Slime {
  constructor(seed) {
    this.rand = stream(4711 + seed);
    const place = stream(4703);
    this.box = new Box({ r: 28, state: [2, 3, 20], dt: 0.006 });
    /** The pulse running through the veins: a phase. */
    this.pulse = Float64Array.from([0]);
    this.trail = new Float32Array(GW * GH);
    this.x = Float64Array.from({ length: AGENTS }, () => place() * GW);
    this.y = Float64Array.from({ length: AGENTS }, () => place() * GH);
    this.heading = Float64Array.from({ length: AGENTS }, () => place() * TAU);
  }

  snapshot() {
    return { lorenz: this.box.s.slice(), trail: this.trail.slice(), x: this.x.slice(), y: this.y.slice(), heading: this.heading.slice(), pulse: this.pulse.slice() };
  }

  static restore(s, seed) {
    const scene = new Slime(seed);
    scene.box.s = s.lorenz.map((x) => x + (scene.rand() - 0.5) * 2);
    for (const key of ["trail", "x", "y", "heading", "pulse"]) scene[key] = s[key].slice();
    return scene;
  }

  /** Pulls the trail and the food (Lorenz) towards the hub's; the particles, unseen, carry on as they are. */
  pull(s, w) {
    for (let i = 0; i < 3; i++) this.box.s[i] += (s.lorenz[i] - this.box.s[i]) * w;
    for (let i = 0; i < this.trail.length; i++) this.trail[i] += (s.trail[i] - this.trail[i]) * w;
    towardsAngles(this.pulse, s.pulse, w);
  }

  /** How rich each oat flake is now (0–1), as Lorenz's convection runs. */
  richness() {
    const [X, Y, Z] = this.box.s;
    return OATS.map((_, k) => 0.35 + 0.65 * smooth(0.5 + 0.5 * Math.sin(k * 1.9 + X / 6 + (k % 2 ? Y : Z) / 9)));
  }

  step() {
    const { trail, rand } = this;
    this.box.step();
    this.pulse[0] += TAU / 75;
    const at = (x, y) => (y < 0 || y >= GH || x < 0 || x >= GW ? -1 : trail[Math.floor(y) * GW + Math.floor(x)]);
    // Each particle: sense ahead, ahead-left and ahead-right; turn towards the strongest; step; lay trail.
    for (let i = 0; i < AGENTS; i++) {
      const h = this.heading[i];
      const sense = (a) => at(this.x[i] + SENSE.ahead * Math.cos(h + a), this.y[i] + SENSE.ahead * Math.sin(h + a));
      const f = sense(0);
      const l = sense(-SENSE.angle);
      const r = sense(SENSE.angle);
      if (f >= l && f >= r) {
        // Straight on.
      } else if (l > r) this.heading[i] -= SENSE.turn;
      else if (r > l) this.heading[i] += SENSE.turn;
      else this.heading[i] += (rand() < 0.5 ? -1 : 1) * SENSE.turn;
      this.heading[i] += (rand() - 0.5) * 0.3;
      let x = this.x[i] + SENSE.step * Math.cos(this.heading[i]);
      let y = this.y[i] + SENSE.step * Math.sin(this.heading[i]);
      // The dish's rim: turned back in.
      if (y < 0 || y >= GH) {
        this.heading[i] = -this.heading[i] + (rand() - 0.5) * 0.6;
        y = Math.min(GH - 0.01, Math.max(0, y));
      }
      if (x < 0 || x >= GW) {
        this.heading[i] = Math.PI - this.heading[i] + (rand() - 0.5) * 0.6;
        x = Math.min(GW - 0.01, Math.max(0, x));
      }
      this.x[i] = x;
      this.y[i] = y;
      trail[Math.floor(this.y[i]) * GW + Math.floor(this.x[i])] += DEPOSIT;
    }
    // The food feeds the trail where it lies.
    const rich = this.richness();
    for (const [k, oat] of OATS.entries()) {
      for (let dy = -4; dy <= 4; dy++) {
        for (let dx = -4; dx <= 4; dx++) {
          const i = Math.min(GH - 1, Math.max(0, Math.floor(oat.y) + dy)) * GW + Math.min(GW - 1, Math.max(0, Math.floor(oat.x) + dx));
          trail[i] += 20 * rich[k] * Math.exp(-(dx * dx + dy * dy) / 8);
        }
      }
    }
    // The trail spreads (a 3 × 3 mean) and fades.
    const next = new Float32Array(GW * GH);
    for (let y = 0; y < GH; y++) {
      for (let x = 0; x < GW; x++) {
        let sum = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) sum += trail[Math.min(GH - 1, Math.max(0, y + dy)) * GW + Math.min(GW - 1, Math.max(0, x + dx))];
        next[y * GW + x] = (sum / 9) * (1 - DECAY);
      }
    }
    this.trail = next;
  }

  draw() {
    const frame = blank();
    const rich = this.richness();
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        let sum = 0;
        for (let dy = 0; dy < FINE; dy++) for (let dx = 0; dx < FINE; dx++) sum += this.trail[(y * FINE + dy) * GW + x * FINE + dx];
        const t = Math.log1p(sum / (FINE * FINE)) / Math.log1p(120);
        // The pulse, flowing through the veins: brightest in them, as a wave crossing the dish.
        let c = glow(t * (0.82 + 0.18 * Math.sin(this.pulse[0] - x * 0.3 - y * 0.2) * smooth(t * 2)));
        for (const [k, oat] of OATS.entries()) {
          const d2 = (x + 0.5 - oat.x / FINE) ** 2 + (y + 0.5 - oat.y / FINE) ** 2;
          c = mix(c, OAT, Math.exp(-d2 / 0.6) * (0.4 + 0.6 * rich[k]));
        }
        frame.set(x, y, c, 255);
      }
    }
    return frame;
  }
}
