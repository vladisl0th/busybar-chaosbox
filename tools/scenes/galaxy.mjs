// ---- Galaxy -----------------------------------------------------------------------------------------------------
//
// A barred spiral galaxy, as NGC 1300, seen tilted. Its stars orbit in a galactic potential: a halo that holds the
// rotation curve flat, and a bar turning at its own pattern speed. The arms aren't drawn: they are where the stars,
// answering the bar's turning pull at its resonances, crowd as they pass, as real barred spirals' are; orbits in a
// barred potential are chaotic, as astronomers find them. How strong the bar is follows Lorenz's convection, so the
// arms wind, open and reform. Its gas, unlike its stars, collides and sheds its energy (each cloud eased towards the
// circular orbit where it is), so it gathers into the sharp lanes and arms that photographs of such galaxies show.
// Old stars and the core glow gold; the gas lanes shine with young blue stars, pink where they crowd most. Steered back to the hub, each star is pulled along
// its orbit, round and in or out, never across the galaxy: it turns a little faster or slower for a moment.

import { blank, smooth, stream, towardsAngles } from "../common.mjs";
import { Box, H, TAU, W, mix, rgb } from "../engine.mjs";

const STARS = 4200;
/** Of them, the gas clouds (the last GAS), which shed their energy. */
const GAS = 1600;
/** The halo's circular speed (px a frame), its core radius; the bar's length and how fast its pattern turns. */
const V0 = 0.32;
const CORE = 2.5;
const BAR = 9;
const PATTERN = 0.024;
/** The view: the disc tilted so its height is this much of its width, and turned a little on the screen. */
const TILT = 0.34;
const TURN = 0.12;
const SPACE = rgb("#020208");
const OLD = rgb("#FFD8A0");
const YOUNG = rgb("#9CC8FF");
const NEBULA = rgb("#FF4A9A");
const CORE_GLOW = rgb("#FFF0D0");

/** Stars in front of it, the same in every run of a build. */
const FIELD = (() => {
  const rand = stream(5501);
  return Array.from({ length: 14 }, () => ({ x: Math.floor(rand() * W), y: Math.floor(rand() * H), k: 0.2 + rand() * 0.5 }));
})();

export class Galaxy {
  constructor(seed) {
    this.rand = stream(5511 + seed);
    const place = stream(5503);
    this.box = new Box({ r: 28, state: [2, 1, 20], dt: 0.003 });
    /** The bar's angle: a phase. */
    this.bar = Float64Array.from([0]);
    // An exponential disc of stars on circular orbits, a little stirred.
    this.x = new Float64Array(STARS);
    this.y = new Float64Array(STARS);
    this.vx = new Float64Array(STARS);
    this.vy = new Float64Array(STARS);
    for (let i = 0; i < STARS; i++) {
      const r = Math.min(30, -6 * Math.log(1 - place() * 0.98) + 0.5);
      const a = place() * TAU;
      const v = (V0 * r) / Math.hypot(r, CORE);
      this.x[i] = r * Math.cos(a);
      this.y[i] = r * Math.sin(a);
      this.vx[i] = -v * Math.sin(a) + (place() - 0.5) * 0.04;
      this.vy[i] = v * Math.cos(a) + (place() - 0.5) * 0.04;
    }
  }

  snapshot() {
    return { lorenz: this.box.s.slice(), bar: this.bar.slice(), x: this.x.slice(), y: this.y.slice(), vx: this.vx.slice(), vy: this.vy.slice() };
  }

  static restore(s, seed) {
    const scene = new Galaxy(seed);
    scene.box.s = s.lorenz.map((x) => x + (scene.rand() - 0.5) * 3);
    for (const key of ["bar", "x", "y", "vx", "vy"]) scene[key] = s[key].slice();
    return scene;
  }

  /** Pulls each star along its orbit (round, and in or out) towards the hub's, never across the galaxy. */
  pull(s, w) {
    for (let i = 0; i < 3; i++) this.box.s[i] += (s.lorenz[i] - this.box.s[i]) * w;
    towardsAngles(this.bar, s.bar, w);
    const angle = new Float64Array(1);
    for (let i = 0; i < STARS; i++) {
      const r = Math.hypot(this.x[i], this.y[i]);
      const rh = Math.hypot(s.x[i], s.y[i]);
      angle[0] = Math.atan2(this.y[i], this.x[i]);
      towardsAngles(angle, [Math.atan2(s.y[i], s.x[i])], w);
      const nr = r + (rh - r) * w;
      this.x[i] = nr * Math.cos(angle[0]);
      this.y[i] = nr * Math.sin(angle[0]);
      this.vx[i] += (s.vx[i] - this.vx[i]) * w;
      this.vy[i] += (s.vy[i] - this.vy[i]) * w;
    }
  }

  /** The pull of the halo and the bar at (x, y). */
  force(x, y, strength) {
    const r2 = x * x + y * y;
    // The halo, Φ = ½ v0² ln(r² + core²).
    let fx = (-V0 * V0 * x) / (r2 + CORE * CORE);
    let fy = (-V0 * V0 * y) / (r2 + CORE * CORE);
    // The bar: Φ = −A r²/(r² + b²)² cos 2(θ − θbar) b², its gradient.
    const c = Math.cos(this.bar[0]);
    const s = Math.sin(this.bar[0]);
    const u = x * c + y * s;
    const v = -x * s + y * c;
    const b2 = BAR * BAR;
    const d = (r2 + b2) ** 2;
    // Φbar = −A (u² − v²) b² / d: its gradient in (u, v), turned back.
    const A = strength * V0 * V0 * 2.6;
    const du = (-A * b2 * (2 * u * d - (u * u - v * v) * 2 * (r2 + b2) * 2 * u)) / (d * d);
    const dv = (-A * b2 * (-2 * v * d - (u * u - v * v) * 2 * (r2 + b2) * 2 * v)) / (d * d);
    fx -= du * c - dv * s;
    fy -= du * s + dv * c;
    return [fx, fy];
  }

  step() {
    this.box.step();
    const strength = 0.3 + 0.7 * smooth((this.box.s[2] - 12) / 28);
    this.bar[0] += PATTERN;
    // Leapfrog (kick, drift, kick): it keeps orbits from creeping in or out.
    for (let i = 0; i < STARS; i++) {
      let [fx, fy] = this.force(this.x[i], this.y[i], strength);
      this.vx[i] += fx * 0.5;
      this.vy[i] += fy * 0.5;
      this.x[i] += this.vx[i];
      this.y[i] += this.vy[i];
      [fx, fy] = this.force(this.x[i], this.y[i], strength);
      this.vx[i] += fx * 0.5;
      this.vy[i] += fy * 0.5;
      // Gas: eased towards the circular orbit where it is, as colliding clouds shed their random motions.
      if (i >= STARS - GAS) {
        const r = Math.hypot(this.x[i], this.y[i]) || 1e-6;
        const v = (V0 * r) / Math.hypot(r, CORE);
        this.vx[i] += 0.006 * ((-v * this.y[i]) / r - this.vx[i]);
        this.vy[i] += 0.006 * ((v * this.x[i]) / r - this.vy[i]);
      }
    }
  }

  draw() {
    const frame = blank();
    const stars = new Float32Array(W * H);
    const gas = new Float32Array(W * H);
    const cos = Math.cos(TURN);
    const sin = Math.sin(TURN);
    for (let i = 0; i < STARS; i++) {
      // The disc tilted away from us and turned a little: its plane foreshortened to an ellipse.
      const px = W / 2 + (this.x[i] * cos - this.y[i] * TILT * sin) * 1.05;
      const py = H / 2 + (this.x[i] * sin * 0.35 + this.y[i] * TILT * cos);
      const into = i >= STARS - GAS ? gas : stars;
      // Each a soft point, so the light is smooth, not grainy.
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const xx = Math.floor(px) + dx;
          const yy = Math.floor(py) + dy;
          if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
          into[yy * W + xx] += Math.exp(-((xx + 0.5 - px) ** 2 + (yy + 0.5 - py) ** 2) / 0.7);
        }
      }
    }
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const r = Math.hypot((x + 0.5 - W / 2) / 1.05, (y + 0.5 - H / 2) / TILT);
        const old = Math.log1p(stars[y * W + x] * 0.35) / Math.log1p(25);
        const young = smooth((gas[y * W + x] - 0.5) / 3) * smooth((r - 3) / 4);
        let c = mix(SPACE, OLD, Math.min(1, old));
        c = c.map((v, k) => v + YOUNG[k] * young * 0.85 + NEBULA[k] * smooth((gas[y * W + x] - 3) / 4) * smooth((r - 5) / 5) * 0.5);
        c = mix(c, CORE_GLOW, Math.exp(-r * r / 10));
        const star = FIELD.find((f) => f.x === x && f.y === y);
        if (star) c = c.map((v) => v + 180 * star.k);
        frame.set(x, y, c.map((v) => Math.min(255, v)), 255);
      }
    }
    return frame;
  }
}
