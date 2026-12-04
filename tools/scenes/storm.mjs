// ---- Storm ------------------------------------------------------------------------------------------------------
//
// A thunderstorm at night over dark hills. Each bolt is grown by the dielectric breakdown model (Niemeyer, Pietronero
// and Wiesmann, 1984): the electric potential between the charged cloud base and the ground solves Laplace's
// equation, and the channel, at the cloud's potential, grows one step at a time to a neighbouring point chosen with
// probability as the field there to a power: so it forks, as lightning does, and the trees on the hills, reaching up
// into the field, draw it. A strike runs as real ones do: a faint stepped leader feeling its way down, the return
// stroke when it touches, the whole channel blazing and lighting the clouds from inside, the rain and the land; then
// fading, with a restrike or two down the same channel. Charge builds in the cloud at the rate Lorenz's convection
// sets, so strikes come in bursts and lulls. Clouds drift overhead, fed in out of sight upwind; rain leans in the wind.
//
// Pieces start and end in the dark between strikes (`calm`), and strike no more near their end (`plan`).

import { blank, smooth, stream, towardsAngles } from "../common.mjs";
import { Box, H, TAU, W, mix, rgb } from "../engine.mjs";

/** The bolts grow on a grid twice as fine as the screen. */
const FINE = 3;
const GW = W * FINE;
const GH = H * FINE;
/** The cloud base (fine rows): bolts start from here. */
const BASE = 9;
/** How strongly the field draws the channel (η in the model): higher, straighter bolts. */
const ETA = 2.6;
const SKY_TOP = rgb("#05070F");
const SKY_LOW = rgb("#10162A");
const TOWN = rgb("#5A3A2A");
const CLOUD_DARK = rgb("#262C44");
const CLOUD_LIT = rgb("#C8D0FF");
const HILLS = rgb("#05070A");
const HILLS_LIT = rgb("#2A3048");
const BOLT = rgb("#FFFFFF");
const BOLT_GLOW = rgb("#9C8CFF");
const LEADER = rgb("#6A5AE0");
const RAIN = rgb("#8A9AC8");
/** The cloud field runs this far out of sight upwind, where the clouds come in. */
const UPWIND = 16;
const CLOUD_W = W + UPWIND;
const CLOUD_ROWS = 7;
/** A strike's life, in frames: the leader's descent, the stroke, and how long its light lasts. */
const LEADER_FRAMES = 9;
const LIFE = 48;

/** The land, the same in every run of a build: the hills' height in fine rows, and the trees on them. */
const LAND = (() => {
  const rand = stream(4101);
  const a = rand() * TAU;
  const b = rand() * TAU;
  const ground = Array.from({ length: GW }, (_, x) => GH - 3.5 - 3.3 * (0.5 + 0.5 * Math.sin(x / 34 + a)) - 1.8 * (0.5 + 0.5 * Math.sin(x / 13 + b)));
  const top = ground.slice();
  for (let n = 0; n < 5; n++) {
    const x = 6 + Math.floor(rand() * (GW - 12));
    const tall = 4 + Math.floor(rand() * 6);
    for (let dx = -3; dx <= 3; dx++) top[x + dx] = Math.min(top[x + dx], ground[x] - tall + Math.abs(dx) * (tall / 3.5));
  }
  return top;
})();
/** Where the clouds come from: soft noise round a loop, thickest low in the cloud. */
const CLOUD_LOOP = 240;
const CLOUD_TEX = (() => {
  const rand = stream(4103);
  const tex = new Float32Array(CLOUD_LOOP * CLOUD_ROWS);
  for (const [cell, weight] of [[24, 0.55], [12, 0.3], [6, 0.15]]) {
    const cols = CLOUD_LOOP / cell;
    const rows = Math.ceil(CLOUD_ROWS / (cell / 2)) + 1;
    const knots = Array.from({ length: cols * rows }, () => rand());
    for (let y = 0; y < CLOUD_ROWS; y++) {
      for (let x = 0; x < CLOUD_LOOP; x++) {
        const gx = x / cell;
        const gy = y / (cell / 2);
        const x0 = Math.floor(gx);
        const y0 = Math.floor(gy);
        const fx = smooth(gx - x0);
        const fy = smooth(gy - y0);
        const k = (i, j) => knots[(j % rows) * cols + (i % cols)];
        tex[y * CLOUD_LOOP + x] += weight * ((k(x0, y0) * (1 - fx) + k(x0 + 1, y0) * fx) * (1 - fy) + (k(x0, y0 + 1) * (1 - fx) + k(x0 + 1, y0 + 1) * fx) * fy);
      }
    }
  }
  return tex;
})();

/**
 * Grows one bolt by the dielectric breakdown model from (x, y) on the cloud base, with random numbers `rand`.
 * Returns its points (fine grid) in the order they grew, each with its parent, and the index of the one that touched
 * the ground (or -1).
 */
function growBolt(x0, rand) {
  const phi = new Float32Array(GW * GH);
  const fixed = new Uint8Array(GW * GH);
  const at = (x, y) => y * GW + x;
  // The cloud and the channel at potential 0; the ground at 1; the air between, solved.
  for (let y = 0; y < GH; y++) {
    for (let x = 0; x < GW; x++) {
      if (y <= BASE) [phi[at(x, y)], fixed[at(x, y)]] = [0, 1];
      else if (y >= LAND[x]) [phi[at(x, y)], fixed[at(x, y)]] = [1, 1];
      else phi[at(x, y)] = (y - BASE) / (LAND[x] - BASE);
    }
  }
  const relax = (sweeps) => {
    for (let s = 0; s < sweeps; s++) {
      for (let y = BASE + 1; y < GH - 1; y++) {
        for (let x = 0; x < GW; x++) {
          const i = at(x, y);
          if (fixed[i]) continue;
          const l = x > 0 ? phi[i - 1] : phi[i + 1];
          const r = x < GW - 1 ? phi[i + 1] : phi[i - 1];
          phi[i] += 1.85 * ((l + r + phi[i - GW] + phi[i + GW]) / 4 - phi[i]);
        }
      }
    }
  };
  relax(60);
  const points = [{ x: x0, y: BASE, parent: -1 }];
  const inChannel = new Int32Array(GW * GH).fill(-1);
  inChannel[at(x0, BASE)] = 0;
  let touched = -1;
  for (let step = 0; step < 900 && touched < 0; step++) {
    // The candidates: air next to the channel, each weighted by the field there to the power η.
    const cands = [];
    let total = 0;
    for (const [k, p] of points.entries()) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const x = p.x + dx;
          const y = p.y + dy;
          if ((dx === 0 && dy === 0) || x < 0 || x >= GW || y <= BASE || y >= GH) continue;
          const i = at(x, y);
          if (inChannel[i] >= 0 || (fixed[i] && phi[i] === 0)) continue;
          const wgt = Math.max(0, phi[i]) ** ETA;
          if (wgt <= 0) continue;
          cands.push([x, y, k, wgt]);
          total += wgt;
        }
      }
    }
    if (total <= 0) break;
    let pick = rand() * total;
    let chosen = cands[cands.length - 1];
    for (const c of cands) {
      pick -= c[3];
      if (pick <= 0) {
        chosen = c;
        break;
      }
    }
    const [x, y, parent] = chosen;
    points.push({ x, y, parent });
    inChannel[at(x, y)] = points.length - 1;
    if (y + 1 >= LAND[x] || (fixed[at(x, Math.min(GH - 1, y + 1))] && phi[at(x, Math.min(GH - 1, y + 1))] === 1)) touched = points.length - 1;
    phi[at(x, y)] = 0;
    fixed[at(x, y)] = 1;
    if (step % 3 === 0) relax(6);
  }
  return { points, touched };
}

export class Storm {
  constructor(seed) {
    this.rand = stream(4111 + seed);
    this.box = new Box({ r: 28, state: [3, 1, 20], dt: 0.003 });
    this.charge = 0.5 * this.rand();
    // The storm's cloud deck, over the whole sky from the start.
    this.cloud = new Float32Array(CLOUD_W * CLOUD_ROWS);
    for (let y = 0; y < CLOUD_ROWS; y++) for (let x = 0; x < CLOUD_W; x++) this.cloud[y * CLOUD_W + x] = CLOUD_TEX[y * CLOUD_LOOP + x];
    /** Where the cloud texture is round its loop; the rain's fall and gaps, per column: phases. */
    this.phases = Float64Array.from({ length: 1 + 2 * W }, () => this.rand() * TAU);
    this.rain = 0.5;
    /** The strike under way (its points, when it began), or null; and how long since the last one ended. */
    this.bolt = null;
    this.quiet = 0;
    this.t = 0;
    this.end = Infinity;
  }

  snapshot() {
    return { lorenz: this.box.s.slice(), charge: [this.charge, this.rain], cloud: this.cloud.slice(), phases: this.phases.slice(), bolt: this.bolt, quiet: this.quiet };
  }

  static restore(s, seed) {
    const scene = new Storm(seed);
    scene.box.s = s.lorenz.map((x) => x + (scene.rand() - 0.5) * 2);
    [scene.charge, scene.rain] = s.charge;
    scene.cloud = s.cloud.slice();
    scene.phases = s.phases.slice();
    scene.bolt = s.bolt;
    scene.quiet = s.quiet;
    return scene;
  }

  /** Strike no more within `join` frames (and a strike's life) of the piece's end, so it ends in the dark. */
  plan(length, join) {
    this.end = length - join - LIFE;
  }

  /** How calm: dark, and long since the last strike, is calmest. */
  calm() {
    return (this.bolt ? 10 : 0) + 1 / (1 + this.quiet);
  }

  pull(s, w) {
    for (let i = 0; i < 3; i++) this.box.s[i] += (s.lorenz[i] - this.box.s[i]) * w;
    this.charge += (s.charge[0] - this.charge) * w;
    this.rain += (s.charge[1] - this.rain) * w;
    for (let i = 0; i < this.cloud.length; i++) this.cloud[i] += (s.cloud[i] - this.cloud[i]) * w;
    towardsAngles(this.phases, s.phases, w);
  }

  step() {
    const { box, rand } = this;
    box.step();
    this.t++;
    const [X, , Z] = box.s;
    const storm = smooth((Z - 10) / 30);
    // Charge builds as fast as the convection runs; a strike when it is enough, unless the piece is nearly over.
    this.charge += 0.004 + 0.02 * storm * storm;
    if (this.bolt) {
      if (this.t - this.bolt.at > LIFE) {
        this.bolt = null;
        this.quiet = 0;
      }
    } else {
      this.quiet++;
      if (this.charge > 1 && this.t < this.end) {
        this.charge = rand() * 0.3;
        const x = Math.floor(GW * (0.08 + 0.84 * rand()));
        const { points, touched } = growBolt(x, stream(4120 + Math.floor(rand() * 1e9)));
        // Restrikes: down the same channel, a few frames apart.
        const restrikes = Array.from({ length: Math.floor(rand() * 3) }, () => 6 + Math.floor(rand() * 18)).sort((a, b) => a - b);
        this.bolt = { points, touched, at: this.t, restrikes, main: mainChannel(points, touched) };
      }
    }
    // Clouds drift with the wind across the sky; out of sight upwind they are made from the texture.
    const drift = 0.05 + 0.04 * Math.tanh(X / 10);
    this.phases[0] += (drift * TAU) / CLOUD_LOOP;
    const offset = ((((this.phases[0] / TAU) % 1) + 1) % 1) * CLOUD_LOOP;
    const cloud = new Float32Array(CLOUD_W * CLOUD_ROWS);
    for (let y = 0; y < CLOUD_ROWS; y++) {
      for (let x = 0; x < CLOUD_W; x++) {
        if (x < UPWIND / 2) {
          const i = Math.floor(x - offset);
          cloud[y * CLOUD_W + x] = CLOUD_TEX[y * CLOUD_LOOP + (((i % CLOUD_LOOP) + CLOUD_LOOP) % CLOUD_LOOP)];
          continue;
        }
        const from = x - drift;
        const i = Math.floor(from);
        const f = from - i;
        cloud[y * CLOUD_W + x] = this.cloud[y * CLOUD_W + i] * (1 - f) + this.cloud[y * CLOUD_W + i + 1] * f;
      }
    }
    this.cloud = cloud;
    // Rain: heavier as the storm builds; each column's drops falling, and their gaps, as phases.
    this.rain += 0.01 * (0.3 + 0.7 * storm - this.rain);
    for (let x = 0; x < W; x++) {
      this.phases[1 + x] += 0.9 + 0.15 * Math.sin(x * 1.7);
      this.phases[1 + W + x] += 0.037 + 0.011 * Math.sin(x * 2.3);
    }
  }

  /** How bright the strike under way is now (0–1), and how far down its leader has felt its way (0–1). */
  flash() {
    if (!this.bolt) return { light: 0, reach: 0 };
    const age = this.t - this.bolt.at;
    if (age < LEADER_FRAMES) return { light: 0, reach: (age + 1) / LEADER_FRAMES };
    const since = age - LEADER_FRAMES;
    let light = Math.exp(-since / 4);
    for (const r of this.bolt.restrikes) if (since >= r) light = Math.max(light, 0.75 * Math.exp(-(since - r) / 3));
    return { light, reach: 1 };
  }

  draw() {
    const frame = blank();
    const { light, reach } = this.flash();
    const glow = new Float32Array(W * H);
    // The bolt's light: the main channel full, its branches by how much of the bolt lies beyond them; the leader
    // faint, down as far as it has got.
    const bolt = this.bolt;
    const lines = [];
    if (bolt) {
      const { points, main } = bolt;
      const shown = Math.max(2, Math.floor(points.length * reach));
      const weight = branchWeights(points);
      for (let i = 1; i < shown; i++) {
        const p = points[i];
        const q = points[p.parent];
        const strength = reach < 1 ? 0.3 : light * (main.has(i) ? 1 : 0.1 + 0.45 * weight[i]);
        lines.push([q.x / FINE, q.y / FINE, p.x / FINE, p.y / FINE, strength, reach < 1]);
        if (reach >= 1) {
          for (let dy = -4; dy <= 4; dy++) {
            for (let dx = -6; dx <= 6; dx++) {
              const gx = Math.floor(p.x / FINE) + dx;
              const gy = Math.floor(p.y / FINE) + dy;
              if (gx >= 0 && gy >= 0 && gx < W && gy < H) glow[gy * W + gx] += strength * 0.012 * Math.exp(-(dx * dx) / 14 - (dy * dy) / 8);
            }
          }
        }
      }
    }
    const lit = Math.min(1, light);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        // The night sky, a town's glow low on the horizon; the clouds, lit from inside near the bolt and a little
        // everywhere in the flash.
        const t = y / (H - 1);
        let c = mix(SKY_TOP, SKY_LOW, t).map((v, k) => v + TOWN[k] * 0.35 * smooth((t - 0.55) / 0.45));
        const density = y < CLOUD_ROWS ? smooth((this.cloud[y * CLOUD_W + x + UPWIND] - 0.22) / 0.3) * (1 - smooth((y - 3) / (CLOUD_ROWS - 3))) : 0;
        const near = Math.min(1, glow[y * W + x] * 2 + lit * 0.55);
        c = mix(c, mix(CLOUD_DARK, CLOUD_LIT, near), density);
        // The whole sky brightens in the flash, as the clouds scatter it.
        c = c.map((v, k) => v + CLOUD_LIT[k] * lit * 0.18 * (1 - t) + BOLT_GLOW[k] * Math.min(1, glow[y * W + x]) * 0.35);
        frame.set(x, y, c.map((v) => Math.min(255, v)), 255);
      }
    }
    // Rain, lit in the flash.
    const lean = 0.25 + 0.2 * Math.tanh(this.box.s[0] / 10);
    for (let x = 0; x < W; x++) {
      if (0.5 + 0.5 * Math.sin(this.phases[1 + W + x]) > this.rain * 0.9) continue;
      const fall = ((this.phases[1 + x] % TAU) + TAU) % TAU;
      const y0 = (fall / TAU) * (H + 6) - 3;
      for (let k = 0; k < 3; k++) frame.set(x + lean * (y0 - k), y0 - k, mix(RAIN, [255, 255, 255], lit), (0.35 - k * 0.1) * 255 * (0.5 + 0.5 * lit));
    }
    // The bolt itself.
    for (const [x0, y0, x1, y1, strength, leader] of lines) {
      const steps = Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 3) + 1;
      for (let k = 0; k <= steps; k++) {
        const x = x0 + ((x1 - x0) * k) / steps;
        const y = y0 + ((y1 - y0) * k) / steps;
        frame.set(x, y, leader ? LEADER : mix(BOLT_GLOW, BOLT, Math.min(1, strength * 1.2)), Math.min(255, strength * 340));
      }
    }
    // The land: hills and trees black against the sky, shown for an instant in the flash.
    for (let x = 0; x < W; x++) {
      const top = Math.min(LAND[x * FINE], LAND[x * FINE + 1]) / FINE;
      for (let y = Math.floor(top); y < H; y++) frame.set(x, y, mix(HILLS, HILLS_LIT, lit * (1 - (y - top) / 6)), y === Math.floor(top) ? 255 * (1 - (top - Math.floor(top))) : 255);
    }
    return frame;
  }
}

/** The main channel: from where the bolt touched the ground back up to the cloud. */
function mainChannel(points, touched) {
  const main = new Set();
  for (let i = touched >= 0 ? touched : points.length - 1; i >= 0; i = points[i].parent) main.add(i);
  return main;
}

/** Each point's share of the bolt beyond it (0–1): a branch carries the current of everything it feeds. */
function branchWeights(points) {
  const beyond = new Float64Array(points.length).fill(1);
  for (let i = points.length - 1; i > 0; i--) beyond[points[i].parent] += beyond[i];
  return Array.from(beyond, (b) => Math.min(1, Math.sqrt(b / points.length) * 1.5));
}
