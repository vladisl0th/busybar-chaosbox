// ---- Plasma -----------------------------------------------------------------------------------------------------
//
// A plasma globe, seen through its middle: a glass sphere of thin noble gas, a ball electrode at its heart driven at
// a few kilovolts and tens of kilohertz. Each filament is a channel of ionised gas from the electrode to the glass,
// and three things move it, as in a real globe. Its current pulls it straight, the shortest way out (tension along
// it). The channels carry charge of one sign, so they push each other apart (Coulomb's law), and they spread over the
// glass. And the channel is hot, so its gas rises (buoyancy) and bows it upwards, while the gas's turbulence makes it
// wander. Where it meets the glass it spreads into a brush over the surface, charging it. The gas is neon and argon:
// the channels glow argon's violet near the electrode, and towards the glass, magenta and then neon's orange-pink. When Lorenz's convection flips its roll a fingertip touches
// the glass: the skin, grounded, draws the current, and the filaments near it bend to it and merge into one.
//
// Each filament forks as it goes, as real ones do, into fine branches reaching for the glass: grown, as a spark is, by
// the dielectric breakdown model (Niemeyer, Pietronero and Wiesmann, 1984). The potential in the globe solves
// Laplace's equation, the electrode and the filaments, which carry its charge, at one potential and the glass at the
// other; branches grow from the filaments a step at a time, each to a neighbouring point chosen with probability as
// the field there to a power, so they fork and reach outwards where the field is strongest. They are grown afresh
// every other frame, and flicker as a globe's do.
//
// Each filament is its nodes' directions from the centre, at radii fixed from the electrode out to the glass. Steered
// back to the hub, the filaments are paired with the hub's (closest pairs first) and their directions pulled.

import { blank, ramp, smooth, stream, towardsAngles } from "../common.mjs";
import { Box, H, TAU, W } from "../engine.mjs";

/** The globe (px): its radius, the electrode's, its centre on the screen. */
const GLOBE = 35;
const CORE = 5.5;
const CX = W / 2;
const CY = H / 2;
/** The filaments, and the nodes along each. */
const FILAMENTS = 11;
const NODES = 14;
const RADII = Array.from({ length: NODES }, (_, k) => CORE + ((GLOBE - CORE) * k) / (NODES - 1));
/** Tension along a filament, how hard filaments push each other apart, how strongly a channel rises, and its wander. */
const TENSION = 0.35;
const REPULSION = 0.0016;
const BUOYANCY = 0.0015;
const WANDER = 0.022;
/** The light, in linearRgb: the channel's violet halo, its pink core, the brush at the glass, the electrode. */
/**
 * The light, in linearRgb, along a channel from the electrode (0) out to the glass (1): its core and its halo; the
 * branches' by how far out they are; the brush at the glass, the electrode, its glass ball, and the gas.
 */
const PALETTE = { core: [[0, [0.85, 0.75, 1]], [0.4, [0.9, 0.35, 1]], [0.75, [1, 0.3, 0.55]], [1, [1, 0.5, 0.25]]], halo: [[0, [0.3, 0.12, 1]], [0.6, [0.6, 0.05, 0.8]], [1, [0.9, 0.12, 0.25]]], branch: [[0, [0.8, 0.4, 1]], [0.6, [1, 0.3, 0.6]], [1, [1, 0.55, 0.25]]], brush: [1, 0.45, 0.2], electrode: [1, 0.7, 1], deep: [0.2, 0.03, 0.35], gas: [0.02, 0.004, 0.03], rim: [0.35, 0.12, 0.3] };
const coreLight = (t) => ramp(PALETTE.core, t);
const haloLight = (t) => ramp(PALETTE.halo, t);
const branchLight = (t) => ramp(PALETTE.branch, t);

/** The branches grow on a grid three times as fine as the screen; how many steps they grow; η, how they fork. */
const FINE = 3;
const GW = W * FINE;
const GH = H * FINE;
const BRANCH_STEPS = 260;
const BRANCH_ETA = 1;
/** The node of a filament from which on it forks. */
const OUTER = 5;
/** How often the branches are grown afresh (frames). */
const REGROW = 2;

/** The potential a point of the screen would have between the electrode (0) and the glass (1) were there no filaments. */
const radial = (x, y) => Math.min(1, Math.max(0, Math.log(Math.max(CORE, Math.hypot(x - CX, y - CY)) / CORE) / Math.log(GLOBE / CORE)));

/**
 * The branches: grown by the dielectric breakdown model from `channels` (polylines on the screen, at the electrode's
 * potential) with random numbers `rand`, out from each one's outer part (nodes from `OUTER` on), as real ones fork
 * towards the glass. The electrode is at 0, the glass at 1; the screen's top and bottom look on into the globe, and
 * the field runs on past them. Returns the segments,
 * [x0, y0, x1, y1, weight] in screen px, the weight each one's share of the current (0–1).
 */
function growBranches(channels, rand) {
  const N = GW * GH;
  const phi = new Float32Array(N);
  const fixed = new Uint8Array(N);
  for (let gy = 0; gy < GH; gy++) {
    for (let gx = 0; gx < GW; gx++) {
      const x = (gx + 0.5) / FINE;
      const y = (gy + 0.5) / FINE;
      const i = gy * GW + gx;
      const r = Math.hypot(x - CX, y - CY);
      phi[i] = radial(x, y);
      if (r <= CORE || r >= GLOBE) fixed[i] = 1;
    }
  }
  // The filaments: conductors at the electrode's potential. Each one's outer part is where its branches start.
  const fronts = channels.map(() => []);
  for (const [f, line] of channels.entries()) {
    for (let k = 0; k < line.length - 1; k++) {
      const [x0, y0] = line[k];
      const [x1, y1] = line[k + 1];
      const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) * FINE * 1.5));
      for (let s = 0; s <= n; s++) {
        const gx = Math.floor((x0 + ((x1 - x0) * s) / n) * FINE);
        const gy = Math.floor((y0 + ((y1 - y0) * s) / n) * FINE);
        if (gx < 0 || gy < 0 || gx >= GW || gy >= GH) continue;
        const i = gy * GW + gx;
        if (phi[i] === 0 && fixed[i]) continue;
        phi[i] = 0;
        fixed[i] = 1;
        if (k >= OUTER) fronts[f].push(i);
      }
    }
  }
  const relax = (sweeps) => {
    for (let s = 0; s < sweeps; s++) {
      for (let gy = 0; gy < GH; gy++) {
        for (let gx = 0; gx < GW; gx++) {
          const i = gy * GW + gx;
          if (fixed[i]) continue;
          // The screen's top and bottom look on into the globe: the field runs on past them unchanged.
          const l = gx > 0 ? phi[i - 1] : phi[i];
          const r = gx < GW - 1 ? phi[i + 1] : phi[i];
          const u = gy > 0 ? phi[i - GW] : phi[i];
          const d = gy < GH - 1 ? phi[i + GW] : phi[i];
          phi[i] += 1.85 * ((l + r + u + d) / 4 - phi[i]);
        }
      }
    }
  };
  relax(40);
  // Each filament in view grows its share of branches, in turn, so every one forks, not only the one nearest the glass.
  const segments = [];
  const live = fronts.map((front, f) => ({ f, front, beyond: new Map(), order: [] })).filter((c) => c.front.length);
  const budget = Math.floor(BRANCH_STEPS / Math.max(1, live.length));
  for (let step = 0; step < budget; step++) {
    for (const c of live) {
      const cands = [];
      let total = 0;
      for (const t of c.front) {
        const tx = t % GW;
        const ty = (t / GW) | 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const x = tx + dx;
            const y = ty + dy;
            if (x < 0 || y < 0 || x >= GW || y >= GH) continue;
            const i = y * GW + x;
            if (fixed[i]) continue;
            const w = phi[i] ** BRANCH_ETA;
            cands.push(i, t, w);
            total += w;
          }
        }
      }
      if (total <= 0) continue;
      let pick = rand() * total;
      let k = cands.length - 3;
      for (let j = 0; j < cands.length; j += 3) {
        pick -= cands[j + 2];
        if (pick <= 0) {
          k = j;
          break;
        }
      }
      const i = cands[k];
      const t = cands[k + 1];
      fixed[i] = 1;
      phi[i] = 0;
      c.front.push(i);
      c.order.push([i, t]);
      c.beyond.set(i, 1);
    }
    if (step % 3 === 2) relax(1);
  }
  // Each branch carries the current of everything it feeds: weigh each segment by what lies beyond it.
  const at = (i) => [((i % GW) + 0.5) / FINE, (((i / GW) | 0) + 0.5) / FINE];
  for (const c of live) {
    for (let k = c.order.length - 1; k >= 0; k--) {
      const [i, t] = c.order[k];
      if (c.beyond.has(t)) c.beyond.set(t, c.beyond.get(t) + c.beyond.get(i));
    }
    for (const [i, t] of c.order) {
      const [x1, y1] = at(i);
      const [x0, y0] = at(t);
      segments.push([x0, y0, x1, y1, Math.min(1, Math.sqrt(c.beyond.get(i) / 5))]);
    }
  }
  return segments;
}

const unit = (v) => {
  const m = Math.hypot(v[0], v[1], v[2]) || 1e-9;
  return [v[0] / m, v[1] / m, v[2] / m];
};

export class Plasma {
  constructor(seed) {
    this.rand = stream(5711 + seed);
    const place = stream(5703);
    this.box = new Box({ r: 28, state: [1, -2, 21], dt: 0.005 });
    this.lobe = 1;
    // Each filament straight out to start, spread round the electrode.
    this.dir = new Float64Array(FILAMENTS * NODES * 3);
    for (let f = 0; f < FILAMENTS; f++) {
      const d = unit([place() - 0.5, place() - 0.5, place() - 0.5]);
      for (let k = 0; k < NODES; k++) this.dir.set(d, (f * NODES + k) * 3);
    }
    /** Each filament's flicker and the turn of its brush: phases. */
    this.phase = Float64Array.from({ length: FILAMENTS * 2 }, () => place() * TAU);
    /** The gas's turbulence on each node: a slowly changing push. */
    this.eddy = new Float64Array(FILAMENTS * NODES * 3);
    /** The fingertip: how firmly it touches (0 to 1), and where on the glass (a direction). */
    this.touch = Float64Array.from([0, -1, 0, 0]);
    this.held = 0;
    /** The branches, and their own random numbers (apart from the filaments', so those move as they always have). */
    this.branchRand = stream(5800 + seed);
    this.branches = [];
    this.age = 0;
  }

  snapshot() {
    return { lorenz: this.box.s.slice(), dir: this.dir.slice(), phase: this.phase.slice(), eddy: this.eddy.slice(), touch: this.touch.slice(), held: this.held, branches: this.branches.map((b) => b.slice()) };
  }

  static restore(s, seed) {
    const scene = new Plasma(seed);
    scene.box.s = s.lorenz.map((x) => x + (scene.rand() - 0.5) * 3);
    for (const key of ["dir", "phase", "eddy", "touch"]) scene[key] = s[key].slice();
    scene.held = s.held;
    scene.lobe = Math.sign(scene.box.s[0]) || 1;
    scene.branches = s.branches.map((b) => b.slice());
    return scene;
  }

  pull(s, w) {
    // The first time, pair each filament with one of the hub's, by where they meet the glass, closest pairs first.
    if (!this.paired) {
      this.paired = true;
      const tip = (dir, f) => dir.subarray((f * NODES + NODES - 1) * 3, (f * NODES + NODES) * 3);
      const pairs = [];
      for (let i = 0; i < FILAMENTS; i++) {
        for (let j = 0; j < FILAMENTS; j++) {
          const [a, b] = [tip(s.dir, i), tip(this.dir, j)];
          pairs.push([Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]), i, j]);
        }
      }
      pairs.sort((a, b) => a[0] - b[0]);
      const take = new Int32Array(FILAMENTS).fill(-1);
      const used = new Uint8Array(FILAMENTS);
      for (const [, i, j] of pairs) {
        if (take[i] >= 0 || used[j]) continue;
        take[i] = j;
        used[j] = 1;
      }
      const per = (a, n) => Float64Array.from({ length: a.length }, (_, k) => a[take[Math.floor(k / n)] * n + (k % n)]);
      this.dir = per(this.dir, NODES * 3);
      this.eddy = per(this.eddy, NODES * 3);
      this.phase = per(this.phase, 2);
    }
    // Arrived: the hub's state exactly, so the piece ends on its very frame.
    if (w >= 1) {
      this.box.s = s.lorenz.slice();
      for (const key of ["dir", "phase", "eddy", "touch"]) this[key] = s[key].slice();
      this.held = s.held;
      this.lobe = Math.sign(this.box.s[0]) || 1;
      this.branches = s.branches.map((b) => b.slice());
      return;
    }
    for (let i = 0; i < 3; i++) this.box.s[i] += (s.lorenz[i] - this.box.s[i]) * w;
    for (let n = 0; n < FILAMENTS * NODES; n++) {
      const d = unit([0, 1, 2].map((q) => this.dir[n * 3 + q] + (s.dir[n * 3 + q] - this.dir[n * 3 + q]) * w));
      this.dir.set(d, n * 3);
    }
    for (let i = 0; i < this.eddy.length; i++) this.eddy[i] += (s.eddy[i] - this.eddy[i]) * w;
    towardsAngles(this.phase, s.phase, w);
    this.touch[0] += (s.touch[0] - this.touch[0]) * w;
    const t = unit([1, 2, 3].map((q) => this.touch[q] + (s.touch[q] - this.touch[q]) * w));
    this.touch.set(t, 1);
    this.held += (s.held - this.held) * w;
    // The pull itself starts no touch: only the convection's own flips do.
    this.lobe = Math.sign(this.box.s[0]) || 1;
  }

  step() {
    const { dir, eddy, rand, touch } = this;
    this.box.step();
    const [X, Y, Z] = this.box.s;
    // A fingertip comes to the glass when the convection flips its roll, somewhere on the near side of the band in
    // view, and stays a few seconds.
    if ((Math.sign(X) || 1) !== this.lobe) {
      this.lobe = Math.sign(X) || 1;
      if (this.held <= 0) {
        const a = (rand() < 0.5 ? 0 : Math.PI) + (rand() - 0.5) * 1.6;
        touch.set(unit([Math.cos(a), (rand() - 0.5) * 0.3, Math.abs(Math.sin(a)) + 0.15]), 1);
        this.held = 3.5 + rand() * 4;
      }
    }
    this.held = Math.max(0, this.held - 1 / 25);
    touch[0] += ((this.held > 0 ? 1 : 0) - touch[0]) * 0.06;
    // The gas: more stirred, and the channels hotter, as the convection runs.
    const stir = 0.6 + 0.8 * smooth((Z - 12) / 28);
    const rise = BUOYANCY * (0.7 + 0.6 * smooth(0.5 + Y / 40));
    const next = new Float64Array(dir.length);
    for (let f = 0; f < FILAMENTS; f++) {
      for (let k = 0; k < NODES; k++) {
        const n = f * NODES + k;
        const d = [dir[n * 3], dir[n * 3 + 1], dir[n * 3 + 2]];
        const F = [0, 0, 0];
        // Tension: towards its neighbours along the channel; the electrode end held straight out by the next.
        const nb = k === 0 ? [n + 1] : k === NODES - 1 ? [n - 1] : [n - 1, n + 1];
        for (const m of nb) for (let q = 0; q < 3; q++) F[q] += (TENSION * (dir[m * 3 + q] - d[q])) / nb.length;
        // The other channels at this radius push it away, the more so out at the glass.
        const reach = 0.4 + (1.6 * k) / (NODES - 1);
        for (let g = 0; g < FILAMENTS; g++) {
          if (g === f) continue;
          const m = g * NODES + k;
          const r = [d[0] - dir[m * 3], d[1] - dir[m * 3 + 1], d[2] - dir[m * 3 + 2]];
          const r2 = r[0] * r[0] + r[1] * r[1] + r[2] * r[2] + 0.004;
          for (let q = 0; q < 3; q++) F[q] += (REPULSION * reach * r[q]) / (r2 * Math.sqrt(r2));
        }
        // The hot channel rises, most in its middle; the gas's eddies push it about.
        const mid = Math.sin((Math.PI * k) / (NODES - 1)) + (0.3 * k) / (NODES - 1);
        F[1] += rise * mid;
        for (let q = 0; q < 3; q++) {
          eddy[n * 3 + q] += (rand() - 0.5) * 0.25 - eddy[n * 3 + q] * 0.08;
          F[q] += WANDER * stir * eddy[n * 3 + q] * (0.3 + k / NODES);
        }
        // A fingertip on the glass draws the channels near it, the outer part of each the most.
        if (touch[0] > 0.01) {
          const t = [touch[1], touch[2], touch[3]];
          const c = d[0] * t[0] + d[1] * t[1] + d[2] * t[2];
          const pull = touch[0] * 0.09 * Math.exp((c - 1) * 2.2) * (k / (NODES - 1)) ** 0.7;
          for (let q = 0; q < 3; q++) F[q] += pull * (t[q] - d[q]);
        }
        next.set(unit([d[0] + F[0], d[1] + F[1], d[2] + F[2]]), n * 3);
      }
    }
    this.dir = next;
    if (this.age++ % REGROW === 0) this.branches = growBranches(this.channels(), this.branchRand);
    for (let i = 0; i < this.phase.length; i++) this.phase[i] += i % 2 ? 0.05 + 0.03 * Math.sin(i) : 0.9 + 0.4 * Math.sin(i * 1.7);
  }

  /** The filaments as the screen shows them: each a polyline in screen px, the part in front of the electrode. */
  channels() {
    const lines = [];
    for (let f = 0; f < FILAMENTS; f++) {
      const line = [];
      for (let k = 0; k < NODES; k++) {
        const n = (f * NODES + k) * 3;
        const p = [this.dir[n] * RADII[k], this.dir[n + 1] * RADII[k], this.dir[n + 2] * RADII[k]];
        line.push([CX + p[0], CY - p[1]]);
      }
      lines.push(line);
    }
    return lines;
  }

  draw() {
    const frame = blank();
    const light = new Float32Array(W * H * 3);
    const add = (x, y, color, k) => {
      const xi = Math.round(x - 0.5);
      const yi = Math.round(y - 0.5);
      if (xi < 0 || yi < 0 || xi >= W || yi >= H || k <= 0) return;
      for (let q = 0; q < 3; q++) light[(yi * W + xi) * 3 + q] += color[q] * k;
    };
    /** A soft spot of light at (x, y), `sigma` px across, `k` bright. */
    const glow = (x, y, sigma, color, k) => {
      const r = Math.ceil(sigma * 2.5);
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          const px = Math.floor(x) + dx + 0.5;
          const py = Math.floor(y) + dy + 0.5;
          const e = Math.exp(-((px - x) ** 2 + (py - y) ** 2) / (2 * sigma * sigma));
          if (e > 0.01) add(px, py, color, k * e);
        }
      }
    };
    // Hidden behind the electrode: in its disc on the screen and behind its near face.
    const hidden = (p) => {
      const r2 = p[0] * p[0] + p[1] * p[1];
      return r2 < CORE * CORE && p[2] < Math.sqrt(CORE * CORE - r2);
    };
    // The gas's faint glow, and the glass's rim at either end of the band.
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const dx = x + 0.5 - CX;
        const dy = y + 0.5 - CY;
        const r = Math.hypot(dx, dy);
        const i = (y * W + x) * 3;
        const inside = smooth((GLOBE - r) / 1.5);
        const rim = Math.exp(-((r - GLOBE + 0.6) ** 2) / 0.5) * 0.08;
        for (let q = 0; q < 3; q++) light[i + q] += PALETTE.gas[q] * inside * (1.2 - r / GLOBE) * 0.35 + PALETTE.rim[q] * rim;
      }
    }
    for (let f = 0; f < FILAMENTS; f++) {
      const flick = 0.82 + 0.18 * Math.sin(this.phase[f * 2]) * Math.sin(this.phase[f * 2] * 2.3 + 1);
      // Merged into a fingertip's channel: brighter.
      const t = [this.touch[1], this.touch[2], this.touch[3]];
      const tipDir = [this.dir[(f * NODES + NODES - 1) * 3], this.dir[(f * NODES + NODES - 1) * 3 + 1], this.dir[(f * NODES + NODES - 1) * 3 + 2]];
      const caught = this.touch[0] * Math.exp((tipDir[0] * t[0] + tipDir[1] * t[1] + tipDir[2] * t[2] - 1) * 8);
      const bright = flick * (1 + caught * 1.5);
      const points = [];
      for (let k = 0; k < NODES; k++) {
        const n = (f * NODES + k) * 3;
        points.push([this.dir[n] * RADII[k], this.dir[n + 1] * RADII[k], this.dir[n + 2] * RADII[k]]);
      }
      // Along the channel, smoothly (Catmull–Rom), with the fine kinks a spark has.
      for (let k = 0; k < NODES - 1; k++) {
        const [p0, p1, p2, p3] = [points[Math.max(0, k - 1)], points[k], points[k + 1], points[Math.min(NODES - 1, k + 2)]];
        // Each step's light as long as the step is on the screen, so the channel is as bright however it is sampled.
        const step = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / 6;
        for (let s = 0; s < 6; s++) {
          const u = s / 6;
          const p = [0, 1, 2].map((q) => 0.5 * (2 * p1[q] + (-p0[q] + p2[q]) * u + (2 * p0[q] - 5 * p1[q] + 4 * p2[q] - p3[q]) * u * u + (-p0[q] + 3 * p1[q] - 3 * p2[q] + p3[q]) * u * u * u));
          const kink = (Math.sin(k * 7.3 + s * 2.1 + this.phase[f * 2] * 0.7) + 0.6 * Math.sin(k * 3.1 - s * 1.3 + this.phase[f * 2] * 1.3)) * 0.3;
          p[1] += kink;
          if (hidden(p)) continue;
          const along = (k + u) / (NODES - 1);
          const sx = CX + p[0];
          const sy = CY - p[1];
          // The core pink, brightest near the electrode and the glass; the violet halo all along.
          const core = (0.5 + 0.5 * Math.exp(-along * 6) + 0.7 * along ** 6) * bright;
          glow(sx, sy, 0.38, coreLight(along), core * 0.55 * step);
          glow(sx, sy, 1, haloLight(along), 0.09 * bright * step);
        }
      }
      // The brush where it meets the glass: a few short branches spreading over the surface, turning slowly.
      const tip = points[NODES - 1];
      const tangentA = unit([-tipDir[1], tipDir[0], 0]);
      const tangentB = unit([tipDir[1] * tangentA[2] - tipDir[2] * tangentA[1], tipDir[2] * tangentA[0] - tipDir[0] * tangentA[2], tipDir[0] * tangentA[1] - tipDir[1] * tangentA[0]]);
      for (let b = 0; b < 4; b++) {
        const a = this.phase[f * 2 + 1] + (b * TAU) / 4 + Math.sin(this.phase[f * 2] + b) * 0.4;
        for (let s = 1; s <= 4; s++) {
          const len = s * (0.7 + 0.25 * b) * (1 + caught);
          const p = [0, 1, 2].map((q) => tip[q] + (tangentA[q] * Math.cos(a) + tangentB[q] * Math.sin(a)) * len);
          const pr = Math.hypot(...p);
          const on = p.map((c) => (c * GLOBE) / pr);
          glow(CX + on[0], CY - on[1], 0.45, PALETTE.brush, (0.25 * bright * (1 - s / 5)) / (1 + b * 0.3));
        }
      }
      glow(CX + tip[0], CY - tip[1], 0.6, coreLight(1), 0.6 * bright);
    }
    // The branches: thin, pink at their cores, each as bright as the current it carries.
    for (const [x0, y0, x1, y1, w] of this.branches) {
      const len = Math.hypot(x1 - x0, y1 - y0);
      const x = (x0 + x1) / 2;
      const y = (y0 + y1) / 2;
      const out = Math.min(1, Math.hypot(x - CX, y - CY) / GLOBE);
      glow(x, y, 0.3, branchLight(out), 0.5 * (0.2 + 0.8 * w) * len);
      glow(x, y, 0.8, haloLight(out), 0.08 * w * len);
    }
    // The electrode: a glowing ball, brightest at its edge where the gas around it is thickest in view.
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const r = Math.hypot(x + 0.5 - CX, y + 0.5 - CY);
        const i = (y * W + x) * 3;
        const disc = smooth((CORE + 0.5 - r) / 1);
        // Seen face on, the ball's glass, deep violet; towards its edge, the bright sheath of plasma over it.
        const limb = disc * (r / CORE) ** 4;
        const halo = Math.exp(-Math.max(0, r - CORE) / 1.6) * 0.5;
        for (let q = 0; q < 3; q++) light[i + q] = light[i + q] * (1 - disc * 0.6) + PALETTE.deep[q] * disc + PALETTE.electrode[q] * (limb * 0.8 + halo * 0.3);
      }
    }
    // The fingertip's spot on the glass, where the merged channel lands.
    if (this.touch[0] > 0.02) {
      const t = [this.touch[1], this.touch[2], this.touch[3]];
      glow(CX + t[0] * GLOBE, CY - t[1] * GLOBE, 1.1, coreLight(1), this.touch[0] * 1.2);
    }
    for (let p = 0; p < W * H; p++) {
      const c = [0, 1, 2].map((q) => 255 * (1 - Math.exp(-1.3 * light[p * 3 + q])) ** (1 / 2.2));
      frame.set(p % W, (p / W) | 0, c, 255);
    }
    return frame;
  }
}
