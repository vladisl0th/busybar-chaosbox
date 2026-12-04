// Chaosbox's scenes, and the graph that keeps them from ever repeating.
//
// A scene is a simulation that can be stepped, drawn, and saved and restored whole (`snapshot`, `restore`). From
// one long run, a moment is kept as the hub: its full physical state, and the states that led up to it. Each piece
// starts from the hub's exact state with its own random numbers and nudges, so chaos carries it somewhere new within
// a second. Over its last moments, the physics is steered back: every step still runs, and then the state is pulled
// a little further towards the hub's own approach (`pull`), until it arrives at the hub exactly. Nothing is
// crossfaded; the flames reshape into the hub as flames. Any piece can follow any piece: the bar picks one at random
// each time (src/main.ts), and the firmware switches on the frame.
//
// One hub, not several: the firmware's player runs a frame per timer tick and falls behind under load, so the app
// can't know exactly when a piece ends. With every piece starting and ending at the hub, a next piece queued early
// only replaces another that would have fitted as well: seamless whatever the timing. The hub is an ordinary moment
// (median light), and pieces are of different lengths, so neither a lull nor a beat gives the joins away.

import { Body, Box, EMBER, Fluid, H, TAU, W, heatAlpha, heatColor, lorenzBuoyancy, mix, random, rgb } from "./engine.mjs";

export { FPS, SEED } from "./common.mjs";
import { FPS, blank, ramp, smooth, stream, towardsAngles } from "./common.mjs";
import { Storm } from "./scenes/storm.mjs";
import { Fireflies } from "./scenes/fireflies.mjs";
import { Murmuration } from "./scenes/murmuration.mjs";
import { Slime } from "./scenes/slime.mjs";
import { Coral } from "./scenes/coral.mjs";
import { Spirals } from "./scenes/spirals.mjs";
import { Rain } from "./scenes/rain.mjs";
import { Galaxy } from "./scenes/galaxy.mjs";
import { BlackHole } from "./scenes/blackhole.mjs";
import { Plasma } from "./scenes/plasma.mjs";

/**
 * A scene's graph is one hub, a moment of a long run, and `variants` pieces from it back to it, `min` to `max` frames
 * long, each steered onto the hub's approach over its last `join` frames. These are the steps, so that the pieces can
 * be drawn in parallel (tools/make-anims.mjs): the hub, each piece's length, and each piece.
 */
export const GRAPH = { variants: 12, min: 6 * FPS, max: 11 * FPS, join: 40, window: 7 * FPS, warmup: 6 * FPS };

/** The hub's state and the states that led up to it. */
export function hubOf(name) {
  const { Scene, join, warmup } = SCENES[name];
  // The stretch searched for the hub runs well past the approach the pieces are steered along.
  const window = Math.max(SCENES[name].window, join + 4 * FPS);
  const run = new Scene(0);
  for (let i = 0; i < warmup; i++) run.step();
  return run.calm ? calmest(run, window, join) : median(run, window, join);
}

/** How long each piece is, in frames. */
export function lengthsOf(name) {
  const { variants, min, max } = SCENES[name];
  const rand = stream(31);
  return Array.from({ length: variants }, () => min + Math.floor(rand() * (max - min + 1)));
}

/** Piece `v`'s frames: from the hub, on its own, then steered back onto the hub's approach. */
export function pieceOf(name, { hub, approach }, v, length) {
  const { Scene, join } = SCENES[name];
  const sim = Scene.restore(hub, 1 + v);
  sim.plan?.(length, join);
  const frames = [];
  for (let i = 0; i < length; i++) {
    sim.step();
    // Each step closes as much of what is left between the piece and the hub as makes the whole gap close along a
    // smooth curve, evenly over the window, rather than mostly at its start.
    const k = i - (length - join);
    if (k >= 0) sim.pull(approach[k], 1 - (1 - smooth((k + 1) / join)) / (1 - smooth(k / join)));
    frames.push(sim.draw());
  }
  return frames;
}

/** A scene's whole graph, one piece after another: its frames, and each piece's name, hubs, and first and last frame. */
export function build(name) {
  const hub = hubOf(name);
  const frames = [];
  const pieces = [];
  for (const [v, length] of lengthsOf(name).entries()) {
    const first = frames.length;
    frames.push(...pieceOf(name, hub, v, length));
    pieces.push({ name: `p${String(v).padStart(2, "0")}`, from: 0, to: 0, first, last: frames.length - 1 });
  }
  return { frames, pieces };
}

/** The hub as the moment of a stretch of the run whose light on screen is the median: neither a lull nor a flare. */
function median(run, window, join) {
  const states = [];
  const light = [];
  for (let t = 0; t < window; t++) {
    run.step();
    states.push(run.snapshot());
    const frame = run.draw();
    let sum = 0;
    for (let k = 0; k < frame.data.length; k += 4) sum += frame.data[k] + frame.data[k + 1] + frame.data[k + 2];
    light.push(sum);
  }
  const middle = light.slice(join).sort((x, y) => x - y)[(light.length - join) >> 1];
  const at = light.findIndex((l, t) => t >= join && l === middle);
  return { hub: states[at], approach: states.slice(at - join + 1, at + 1) };
}

/**
 * The hub as the calmest moment of a stretch of the run, by the scene's own measure (`calm()`, lower is calmer): for
 * scenes whose features travel rather than mix, like waves, which join cleanly only where there are few of them.
 */
function calmest(run, window, join) {
  const recent = [];
  let best = null;
  for (let t = 0; t < window; t++) {
    run.step();
    recent.push(run.snapshot());
    if (recent.length > join) recent.shift();
    const score = run.calm();
    if (recent.length === join && (!best || score < best.score)) best = { score, approach: recent.slice() };
  }
  return { hub: best.approach[join - 1], approach: best.approach };
}

// ---- Hearth -----------------------------------------------------------------------------------------------------
//
// A fire on a bed of coals. Fuel burns in log-sized patches along the floor that flare and die down on their own;
// the heat they give rises by buoyancy through Navier–Stokes, and Lorenz's convection rolls the room's air, so the
// flames lean, gutter, roll along the ceiling and surge. Embers are thrown up from the hottest gas and ride the flow
// as they cool.

const SMOKE = rgb("#2A2422");
const COAL = [rgb("#3A0A02"), rgb("#8A1C05"), rgb("#E0480C"), rgb("#FF9A2A")];
/** Fuel varies at knots this far apart, smoothly between them: patches the size of a log. */
const KNOT = 9;
const BUOYANCY = 0.7;

export class Hearth {
  constructor(seed) {
    this.rand = stream(4421 + seed);
    this.fluid = new Fluid({ viscosity: 0.002, confinement: 0.5, maxSpeed: 4 });
    this.box = new Box({ speed: 0.8, r: 30, state: [3, 3, 22], dt: 0.02 });
    this.lorenz = lorenzBuoyancy(this.box, 0.005);
    this.heat = new Float32Array(W * H);
    this.smoke = new Float32Array(W * H);
    this.embers = [];
    this.knots = Array.from({ length: Math.ceil(W / KNOT) + 2 }, () => this.rand());
    this.fuel = new Float32Array(W);
  }

  snapshot() {
    return {
      heat: this.heat.slice(),
      smoke: this.smoke.slice(),
      u: this.fluid.u.slice(),
      v: this.fluid.v.slice(),
      lorenz: this.box.s.slice(),
      knots: this.knots.slice(),
      embers: this.embers.map((e) => ({ ...e })),
      glow: this.glow.slice(),
    };
  }

  /**
   * Pulls the fire `w` (0–1) of the way to `s`, a moment of the hub's approach: heat, smoke, air, convection, fuel
   * and the coals' glow. Embers can't be averaged: the piece's own fade out as the hub's fade in.
   */
  pull(s, w) {
    const towards = (a, b) => {
      for (let i = 0; i < a.length; i++) a[i] += (b[i] - a[i]) * w;
    };
    towards(this.heat, s.heat);
    towards(this.smoke, s.smoke);
    towards(this.fluid.u, s.u);
    towards(this.fluid.v, s.v);
    towards(this.box.s, s.lorenz);
    towards(this.knots, s.knots);
    towards(this.glow, s.glow);
    this.handover = { embers: s.embers, w };
  }

  /** A new run from a snapshot, with its own random numbers and Lorenz's state nudged, so it soon goes its own way. */
  static restore(s, seed) {
    const scene = new Hearth(seed);
    scene.heat = s.heat.slice();
    scene.smoke = s.smoke.slice();
    scene.fluid.u = s.u.slice();
    scene.fluid.v = s.v.slice();
    scene.box.s = s.lorenz.map((x) => x + (scene.rand() - 0.5) * 2);
    // Its own fuel: each log flares or dies down differently from here on, eased in over half a second so the
    // floor doesn't jump at the switch; the flames follow within a second.
    scene.knots = s.knots.slice();
    scene.refuel = { to: s.knots.map((k) => Math.min(1, Math.max(0, k + (scene.rand() - 0.5) * 0.7))), left: 12 };
    scene.embers = s.embers.map((e) => new Body(e));
    scene.glow = s.glow.slice();
    // A few gusts of its own in the room: swirls of air, each a smooth vortex a few pixels across.
    for (let g = 0; g < 3; g++) {
      const cx = scene.rand() * W;
      const cy = 3 + scene.rand() * (H - 6);
      const spin = (scene.rand() < 0.5 ? -1 : 1) * (0.6 + scene.rand() * 0.6);
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const dx = x - cx;
          const dy = y - cy;
          const k = spin * Math.exp(-(dx * dx + dy * dy) / 18);
          const c = scene.fluid.ix(x + 1, y + 1);
          scene.fluid.u[c] += -dy * k * 0.25;
          scene.fluid.v[c] += dx * k * 0.25;
        }
      }
    }
    return scene;
  }

  step() {
    const { rand, fluid, box, knots, fuel } = this;
    this.handover = null;
    box.step();
    fluid.step(1, (x, y) => [0, -BUOYANCY * Math.min(1.2, this.heat[y * W + x]) + this.lorenz(x, y)]);
    const heat = fluid.carry(this.heat);
    const smoke = fluid.carry(this.smoke);
    for (let i = 0; i < W * H; i++) {
      const cool = Math.min(heat[i], rand() * 0.04 + 0.01);
      heat[i] -= cool;
      smoke[i] = Math.min(1, smoke[i] * 0.95 + cool * 0.25);
    }
    for (let k = 0; k < knots.length; k++) knots[k] = Math.min(1, Math.max(0, knots[k] + (rand() - 0.5) * 0.06));
    if (this.refuel?.left > 0) {
      const { to } = this.refuel;
      for (let k = 0; k < knots.length; k++) knots[k] += (to[k] - knots[k]) / this.refuel.left;
      this.refuel.left--;
    }
    for (let x = 0; x < W; x++) {
      const k = Math.floor(x / KNOT);
      const t = (x % KNOT) / KNOT;
      fuel[x] = knots[k] + (knots[k + 1] - knots[k]) * t * t * (3 - 2 * t);
      const burn = fuel[x] ** 1.5;
      for (let r = 1; r <= 3; r++) {
        const i = (H - r) * W + x;
        heat[i] = Math.max(heat[i], (0.15 + 1.1 * burn) * (0.75 + 0.5 * rand()) * (1 - (r - 1) * 0.2));
      }
    }
    if (rand() < 0.35) {
      const x = Math.floor(rand() * W);
      const y = H - 3 - Math.floor(rand() * 5);
      if (heat[y * W + x] > 0.7) this.embers.push(new Body({ x, y, m: 0.15, mf: 0.24, c: 0.25, I: 0.05, life: 25 + rand() * 30, e: 0.2 }));
    }
    for (const e of this.embers) e.step(fluid);
    this.embers = this.embers.filter((e) => e.age < e.life);
    this.heat = heat;
    this.smoke = smoke;
    // The coal bed's flicker is drawn from these, kept so a redraw of the same step looks the same.
    this.glow = Float32Array.from(fuel, (f) => Math.min(0.999, f * (0.85 + 0.3 * rand())));
  }

  draw() {
    const frame = blank();
    for (let i = 0; i < W * H; i++) {
      const x = i % W;
      const y = (i / W) | 0;
      if (this.smoke[i] > 0.03) frame.set(x, y, SMOKE, Math.min(140, this.smoke[i] * 200));
      const h = Math.min(36, this.heat[i] * 30);
      if (h > 0.5) frame.set(x, y, heatColor(h), heatAlpha(h));
    }
    // The coal bed: the bottom row glowing with its fuel, dark coal where it has burnt low.
    for (let x = 0; x < W; x++) {
      const g = this.glow[x] * (COAL.length - 1);
      const k = Math.floor(g);
      frame.set(x, H - 1, mix(COAL[k], COAL[k + 1], g - k), 255);
    }
    const ember = (e, strength) => {
      const t = e.age / e.life;
      const k = t * (EMBER.length - 1);
      const i = Math.min(EMBER.length - 2, Math.floor(k));
      frame.set(e.x, e.y, mix(EMBER[i], EMBER[i + 1], k - i), strength * (t < 0.6 ? 255 : 255 * (1 - (t - 0.6) / 0.4)));
    };
    const w = this.handover?.w ?? 0;
    for (const e of this.embers) ember(e, 1 - w);
    for (const e of this.handover?.embers ?? []) ember(e, w);
    return frame;
  }
}


// ---- Aurora -----------------------------------------------------------------------------------------------------
//
// Curtains of light over a ridge of pines. Each curtain hangs from a line in the upper air, and that air shears:
// winds one way above, the other below, their strength and direction set by Lorenz's convection, so they slacken,
// surge and now and then reverse. The shear rolls up into Kelvin–Helmholtz waves that fold the curtains; where the
// flow squeezes a curtain it flares, as real aurora brightens in its folds. Fine rays race along the curtains and
// shimmer. Oxygen's green at the foot of each ray, fading through violet to magenta at the top.
//
// Each piece has a mood, as real aurora does from night to night (MOODS): a quiet arc, a substorm's surge, the
// deep red glow of oxygen high up, slow pulsating patches, a storm of rays. It eases in after the hub and is gone
// again before the piece is steered back to it, so the joins stay pure physics.

const SKY_TOP = rgb("#070C26");
const SKY_LOW = rgb("#01030A");
const OXYGEN = rgb("#2CFF6E");
const NITROGEN = rgb("#8A3CFF");
const HIGH = rgb("#FF2A8A");
/** Oxygen's 630 nm line: the deep red that glows high above strong aurora. */
const RED = rgb("#FF1E1E");
/**
 * The moods a piece can have, as changes to the curtains: how bright (`gain`), how many rays (`rays`), the red glow
 * above (`red`), how much patches pulsate (`pulse`), and the strength of a surge running along the curtains (`surge`).
 */
const MOODS = [
  { name: "quiet", gain: 0.55, rays: 0.4, red: 0, pulse: 0, surge: 0 },
  { name: "substorm", gain: 1.15, rays: 1.6, red: 0.35, pulse: 0, surge: 1 },
  { name: "red", gain: 1, rays: 1, red: 1, pulse: 0, surge: 0 },
  { name: "pulsating", gain: 0.9, rays: 0.6, red: 0, pulse: 0.85, surge: 0 },
  { name: "rays", gain: 1.05, rays: 2.4, red: 0.2, pulse: 0, surge: 0 },
];
const CALM = { gain: 1, rays: 1, red: 0, pulse: 0, surge: 0 };
/** How long a mood takes to come on, and to go again before the piece is steered back, in frames. */
const MOOD_EASE = 50;
/** The arcs: where each hangs in the upper air (rows of the flow), and its brightness at rest. */
const ARCS = [
  { line: 11, glow: 0.5 },
  { line: 6, glow: 0.85 },
];
/** The ridge and its pines, the same in every run: the row each column's ground starts at. */
const RIDGE = (() => {
  const rand = stream(97);
  const ground = Array.from({ length: W }, (_, x) => Math.round(14.7 - 0.7 * Math.sin(x / 11 + 1) - 0.4 * Math.sin(x / 5.3)));
  const rows = ground.slice();
  // Pines in a few stands, each a narrow triangle.
  for (const stand of [8, 30, 57]) {
    for (let n = 0; n < 3; n++) {
      const x = stand + Math.floor((rand() - 0.5) * 9);
      const tall = 3 + Math.floor(rand() * 3);
      for (let dx = -1; dx <= 1; dx++) {
        if (x + dx < 0 || x + dx >= W) continue;
        rows[x + dx] = Math.min(rows[x + dx], ground[x] - tall + 2 * Math.abs(dx));
      }
    }
  }
  return rows;
})();
/** The stars, the same in every run: position, brightness and how fast each twinkles. */
const STARS = (() => {
  const rand = stream(211);
  return Array.from({ length: 22 }, () => ({ x: Math.floor(rand() * W), y: Math.floor(rand() * 11), b: 0.25 + rand() * 0.55, rate: 0.05 + rand() * 0.15 }));
})();

export class Aurora {
  constructor(seed) {
    this.rand = stream(613 + seed);
    this.fluid = new Fluid({ viscosity: 0.004, confinement: 0.35, maxSpeed: 0.8 });
    this.box = new Box({ speed: 0.8, r: 30, state: [4, 6, 20], dt: 0.006 });
    /** This piece's mood, none on the long run the hub comes from, and how far into the piece the sky is. */
    this.mood = null;
    this.t = 0;
    /** Where a substorm's surge is along the curtains, and which way it runs. */
    this.surgeAt = 0;
    this.surgeWay = 1;
    this.arcs = ARCS.map(({ line, glow }) => ({
      base: new Float32Array(W).fill(line),
      light: new Float32Array(W).fill(glow),
      rays: new Float32Array(W),
      // Where along the curtain it glows at rest: patches a dozen pixels long, drifting with the air.
      patch: Float32Array.from({ length: W }, (_, x) => 0.5 + 0.5 * Math.sin(x / 5 + glow * 9) * Math.sin(x / 13 + glow * 3)),
    }));
    this.twinkle = STARS.map(() => this.rand() * TAU);
  }

  snapshot() {
    return {
      u: this.fluid.u.slice(),
      v: this.fluid.v.slice(),
      lorenz: this.box.s.slice(),
      arcs: this.arcs.map((a) => ({ base: a.base.slice(), light: a.light.slice(), rays: a.rays.slice(), patch: a.patch.slice() })),
      twinkle: this.twinkle.slice(),
    };
  }

  /** Pulls the sky `w` (0–1) of the way to `s`: the air, its convection, and every curtain's line, light and rays. */
  pull(s, w) {
    const towards = (a, b) => {
      for (let i = 0; i < a.length; i++) a[i] += (b[i] - a[i]) * w;
    };
    towards(this.fluid.u, s.u);
    towards(this.fluid.v, s.v);
    towards(this.box.s, s.lorenz);
    this.arcs.forEach((a, k) => {
      towards(a.base, s.arcs[k].base);
      towards(a.light, s.arcs[k].light);
      towards(a.rays, s.arcs[k].rays);
      towards(a.patch, s.arcs[k].patch);
    });
    towardsAngles(this.twinkle, s.twinkle, w);
  }

  /** A new run from a snapshot, with its own random numbers, Lorenz nudged and a few eddies in the upper air. */
  static restore(s, seed) {
    const scene = new Aurora(seed);
    scene.mood = MOODS[seed % MOODS.length];
    scene.surgeAt = scene.rand() * W;
    scene.surgeWay = scene.rand() < 0.5 ? -1 : 1;
    scene.fluid.u = s.u.slice();
    scene.fluid.v = s.v.slice();
    scene.box.s = s.lorenz.map((x) => x + (scene.rand() - 0.5) * 2);
    scene.arcs = s.arcs.map((a) => ({ base: a.base.slice(), light: a.light.slice(), rays: a.rays.slice(), patch: a.patch.slice() }));
    scene.twinkle = s.twinkle.slice();
    for (let g = 0; g < 3; g++) {
      const cx = scene.rand() * W;
      const cy = 3 + scene.rand() * (H - 6);
      const spin = (scene.rand() < 0.5 ? -1 : 1) * (0.15 + scene.rand() * 0.15);
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const k = spin * Math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / 18);
          const c = scene.fluid.ix(x + 1, y + 1);
          scene.fluid.u[c] += -(y - cy) * k * 0.25;
          scene.fluid.v[c] += (x - cx) * k * 0.25;
        }
      }
    }
    return scene;
  }

  /** How long this piece is, and how long its steering back to the hub takes: the mood is gone before that. */
  plan(length, join) {
    this.length = length;
    this.join = join;
  }

  /** The mood as it stands now: eased in after the hub, eased out before the steering back to it. */
  feel() {
    if (!this.mood) return CALM;
    const end = this.length - this.join;
    const e = smooth(this.t / MOOD_EASE) * (1 - smooth((this.t - (end - MOOD_EASE)) / MOOD_EASE));
    const m = {};
    for (const key of Object.keys(CALM)) m[key] = CALM[key] + (this.mood[key] - CALM[key]) * e;
    return m;
  }

  step() {
    const { rand, fluid, box } = this;
    this.t++;
    const mood = this.feel();
    box.step();
    // The shear the air is driven towards: one way above the middle, the other below, as strong as Lorenz's
    // convection is, and turning with it; the air's own eddies grow out of it.
    const shear = (0.2 * box.X) / 15;
    const swirl = lorenzBuoyancy(box, 0.001);
    fluid.step(1, (x, y) => {
      const [u, v] = fluid.velocity(x, y);
      const target = shear * Math.tanh((y - 8.5) / 2.5);
      return [0.04 * (target - u), swirl(x, y) - 0.02 * v];
    });
    for (const [k, arc] of this.arcs.entries()) {
      const { base, light, rays, patch } = arc;
      const { line, glow } = ARCS[k];
      const along = Float32Array.from({ length: W }, (_, x) => fluid.velocity(x, base[x])[0]);
      const across = Float32Array.from({ length: W }, (_, x) => fluid.velocity(x, base[x])[1]);
      const at = (a, x) => {
        const c = Math.min(W - 1.001, Math.max(0, x));
        const i = Math.floor(c);
        return a[i] + (a[i + 1] - a[i]) * (c - i);
      };
      const nb = new Float32Array(W);
      const nl = new Float32Array(W);
      const nr = new Float32Array(W);
      const np = new Float32Array(W);
      for (let x = 0; x < W; x++) {
        const l = Math.max(0, x - 1);
        const r = Math.min(W - 1, x + 1);
        // The line moves with the air across it and is carried along by the air along it; it straightens a little,
        // and is held near where its arc hangs.
        const slope = (base[r] - base[l]) / (r - l);
        const curve = base[l] + base[r] - 2 * base[x];
        nb[x] = Math.min(line + 4, Math.max(line - 4, base[x] + across[x] - along[x] * slope + 0.2 * curve + 0.01 * (line - base[x])));
        // Light rides along the curtain, settling towards its patches; where the air along it converges, the
        // curtain is squeezed and flares.
        const squeeze = -(along[r] - along[l]) / (r - l);
        np[x] = at(patch, x - along[x]);
        const carried = at(light, x - along[x]);
        // A surge: a bright front that runs along the curtains, as a substorm's does.
        const front = mood.surge * 0.03 * Math.exp(-(((x - this.surgeAt) / 5) ** 2));
        const rest = glow * mood.gain * (0.15 + 1.1 * np[x]);
        nl[x] = Math.min(1.6, Math.max(0.05, carried + 3 * Math.max(0, squeeze) + front + 0.015 * (rest - carried)));
        // Rays: bright streaks that race along faster than the air, fading as they go; new ones flash up where the
        // curtain is bright.
        nr[x] = 0.965 * at(rays, x - along[x] - 0.25 * Math.sign(shear || 1));
        if (rand() < 0.025 * mood.rays * nl[x]) nr[x] = 0.7 + 0.3 * rand();
      }
      arc.base = nb;
      arc.light = nl;
      arc.rays = nr;
      arc.patch = np;
    }
    if (this.mood) this.surgeAt += this.surgeWay * 0.35;
    for (let i = 0; i < STARS.length; i++) this.twinkle[i] += STARS[i].rate * 0.5;
  }

  draw() {
    const frame = blank();
    const glow = new Float32Array(W * H * 3);
    const add = (x, y, color, k) => {
      if (x < 0 || y < 0 || x >= W || y >= H || k <= 0) return;
      const i = (y * W + x) * 3;
      for (let c = 0; c < 3; c++) glow[i + c] += color[c] * k;
    };
    for (let y = 0; y < H; y++) {
      const sky = mix(SKY_TOP, SKY_LOW, y / (H - 1));
      for (let x = 0; x < W; x++) add(x, y, sky, 1);
    }
    STARS.forEach((s, i) => add(s.x, s.y, [200, 215, 255], s.b * (0.6 + 0.4 * Math.sin(this.twinkle[i]))));
    const mood = this.feel();
    // Pulsating aurora: patches a dozen pixels wide, each dimming and brightening on its own slow beat.
    const pulse = (x) => {
      if (mood.pulse === 0) return 1;
      const patch = Math.floor(x / 12);
      const beat = 0.5 - 0.5 * Math.cos((TAU * this.t) / (110 + 37 * (patch % 3)) + patch * 2.1);
      return 1 - mood.pulse * beat;
    };
    // The far arc first: it hangs higher on the screen, its rays shorter.
    for (const arc of [...this.arcs].sort((a, b) => b.base[0] - a.base[0])) {
      for (let x = 0; x < W; x++) {
        const depth = arc.base[x];
        const foot = 14 - (depth - 4) * 0.9;
        const tall = (9 - (depth - 4) * 0.5) * (0.6 + 0.4 * Math.min(1, arc.light[x]));
        const strength = arc.light[x] * (0.35 + 1.1 * arc.rays[x]) * pulse(x) * (0.35 + 0.65 * mood.gain);
        for (let y = Math.floor(foot + 1); y >= Math.floor(foot - tall); y--) {
          const up = (foot - y) / tall;
          const k = up < 0 ? Math.max(0, 1 + up * tall) : Math.exp(-2.2 * up);
          const color = up < 0.5 ? mix(OXYGEN, NITROGEN, smooth(up / 0.5)) : mix(NITROGEN, HIGH, smooth((up - 0.5) / 0.5));
          add(x, y, color, k * strength * 1.15);
        }
        // Strong aurora glows red high above, faint and diffuse, from oxygen's 630 nm line.
        if (mood.red > 0) {
          for (let y = Math.floor(foot - tall); y >= Math.floor(foot - tall * 1.9); y--) {
            const up = (foot - tall - y) / (tall * 0.9);
            add(x, y, RED, mood.red * Math.min(1.4, arc.light[x]) ** 2 * (0.25 + 0.9 * arc.rays[x]) * 0.5 * Math.sin(Math.PI * Math.min(1, Math.max(0, up))) * pulse(x));
          }
        }
        // A bright curtain shows a pink fringe along its lower edge.
        if (arc.light[x] > 1.2) add(x, Math.round(foot + 1), HIGH, (arc.light[x] - 1.2) * 0.8);
      }
    }
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (y >= RIDGE[x]) continue;
        const i = (y * W + x) * 3;
        // Too bright for the LED scales the whole colour down, so overlapping curtains keep their hue rather than
        // washing out to white.
        const top = Math.max(255, glow[i], glow[i + 1], glow[i + 2]);
        frame.set(x, y, [(glow[i] * 255) / top, (glow[i + 1] * 255) / top, (glow[i + 2] * 255) / top], 255);
      }
    }
    return frame;
  }
}

// ---- Undertow ---------------------------------------------------------------------------------------------------
//
// Surf at sunset, seen from the beach. The water is the shallow-water (Saint-Venant) equations on a grid 128 m along
// the shore by 60 m out to sea: finite volumes, second order (MUSCL, Heun), Rusanov fluxes with hydrostatic
// reconstruction (Audusse et al.), so water runs up onto dry sand and drains off it again. Swell comes in from the
// open sea in sets, as surf does: their size, period and direction follow Lorenz's convection, so sets build, swing
// and die away unevenly. Over the sandbar the waves steepen into breaking bores, in sections, with gaps where rip
// channels cut the bar; foam is born where they break, rides the currents, and is dragged back down the beach by the
// undertow. Each pixel looks along its own ray from the eye, so near waves hide the water behind them, and the water
// mirrors the sky it faces (Fresnel): a wave's face, tilted to the shore, shows the darker sky overhead, its back the
// glow at the horizon; the sun lays a path of glitter across it, and the wet sand shines.
//
// Waves travel rather than mix, so pieces start and end in a lull between sets (`calm`): calm water joins without
// two sets of crests showing at once.

const SEA = { nx: 64, ny: 120, dx: 2, dy: 0.5, g: 9.81, shore: 48, deep: 3, substeps: 2, frame: 1 / 25 };
/** The sandbar: where along the shore its two rip channels cut it, and where it rises and falls. */
const BAR = (() => {
  const rand = stream(53);
  return { rips: [rand() * 64, 64 + rand() * 64], phase: rand() * TAU };
})();
/** The bed's height (m, sea level 0) at a point: a gentle seabed, a sandbar along the shore, then the beach. */
function seabed(X, Y) {
  if (Y >= SEA.shore) return (Y - SEA.shore) * 0.12;
  // The bar, cut by two rip channels where the backwash runs out to sea.
  const rip = Math.min(...BAR.rips.map((c) => Math.abs(X - c))) / 6;
  const bar = 0.8 * Math.exp(-(((Y - 35) / 3.2) ** 2)) * (0.6 + 0.4 * Math.sin((TAU * X) / 64 + BAR.phase)) * (1 - 0.85 * Math.exp(-rip * rip));
  return -SEA.deep * (1 - Y / SEA.shore) ** 1.15 + bar;
}
const BED = (() => {
  const z = new Float32Array(SEA.nx * SEA.ny);
  for (let j = 0; j < SEA.ny; j++) for (let i = 0; i < SEA.nx; i++) z[j * SEA.nx + i] = seabed((i + 0.5) * SEA.dx, (j + 0.5) * SEA.dy);
  return z;
})();
/** The eye: standing on the beach, 1.6 m above the sand. Screen: horizon row, and pixels per radian. */
const EYE = { Y: 56, z: seabed(0, 56) + 1.6 };
const VIEW = { horizon: 4.5, fx: 40, fy: 22 };
/** The sun, setting into the sea: its place on screen. */
const SUN = { x: 52, y: 4.2, r: 2 };
const SUN_DIR = (() => {
  const v = [(SUN.x + 0.5 - W / 2) / VIEW.fx, -1, (VIEW.horizon - SUN.y) / VIEW.fy];
  const n = Math.hypot(...v);
  return v.map((c) => c / n);
})();
/** The sky by height above the horizon (radians): a blaze at the horizon, through rose and violet to indigo. */
const SKY = [
  [0, rgb("#FFC25A")],
  [0.03, rgb("#FF7A2E")],
  [0.08, rgb("#E8406A")],
  [0.15, rgb("#8A2C8C")],
  [0.3, rgb("#2A1A5E")],
  [0.8, rgb("#120C34")],
];
function sky(elevation) {
  return ramp(SKY, Math.max(0, elevation));
}
const SUNLIGHT = rgb("#FFE6A0");
const SUN_DISC = rgb("#FFFBEA");
const WATER = rgb("#1A0E3A");
const FOAM = rgb("#FFE8E0");
const SAND = rgb("#B07A52");
const SAND_SHADE = rgb("#3A2030");
/**
 * Ripples too small for the grid, from the wind: a few short waves, each a slope wave across the surface, so the
 * sun's path breaks into glitter that moves.
 */
const RIPPLES = (() => {
  const rand = stream(733);
  return Array.from({ length: 7 }, () => {
    const k = 0.9 + rand() * 2.6;
    const a = (rand() - 0.5) * 2.2;
    return { kx: k * Math.sin(a), ky: k * Math.cos(a), w: Math.sqrt(9.81 * k), p: rand() * TAU, s: 0.035 + rand() * 0.03 };
  });
})();
/** The ripples' slope at a point, each ripple at its phase in `phases`, across and along the view. */
function ripple(X, Y, phases) {
  let sx = 0;
  let sy = 0;
  for (const [i, r] of RIPPLES.entries()) {
    const c = r.s * Math.cos(r.kx * X + r.ky * Y - phases[i]);
    sx += c * r.kx / Math.hypot(r.kx, r.ky);
    sy += c * r.ky / Math.hypot(r.kx, r.ky);
  }
  return [sx, sy];
}
/** The directions the swell comes from (waves across the grid's width) and each one's beat against the others. */
const SWELL = (() => {
  const rand = stream(877);
  return [-3, -2, -1, 1, 2, 3].map((m) => ({ m, beat: (rand() - 0.5) * 0.12, p: rand() * TAU }));
})();

export class Undertow {
  constructor(seed) {
    const n = SEA.nx * SEA.ny;
    this.rand = stream(1601 + seed);
    this.h = BED.map((z) => Math.max(0, -z));
    this.hu = new Float32Array(n);
    this.hv = new Float32Array(n);
    this.foam = new Float32Array(n);
    this.wet = Float32Array.from(BED, (z) => (z < 0 ? 1 : 0));
    // Lorenz's convection at a slow pace, a loop in about twenty seconds: it sets the swell's size, period and
    // direction. The swell's phase, and a long low swell under it.
    this.box = new Box({ r: 28, state: [2, 3, 22], dt: 0.0013 });
    /**
     * Phases (radians): the sets' swell, the long swell, each direction's beat against the others, and each ripple.
     * Only their angles matter, and they are steered back to the hub's the short way round (`towardsAngles`).
     */
    this.phases = Float64Array.from([0, 0, ...SWELL.map((c) => c.p), ...RIPPLES.map((r) => r.p)]);
  }

  snapshot() {
    return {
      h: this.h.slice(),
      hu: this.hu.slice(),
      hv: this.hv.slice(),
      foam: this.foam.slice(),
      wet: this.wet.slice(),
      lorenz: this.box.s.slice(),
      phases: this.phases.slice(),
    };
  }

  static restore(s, seed) {
    const scene = new Undertow(seed);
    scene.h = s.h.slice();
    scene.hu = s.hu.slice();
    scene.hv = s.hv.slice();
    scene.foam = s.foam.slice();
    scene.wet = s.wet.slice();
    scene.box.s = s.lorenz.map((x) => x + (scene.rand() - 0.5) * 2);
    scene.phases = s.phases.slice();
    return scene;
  }

  pull(s, w) {
    const towards = (a, b) => {
      for (let i = 0; i < a.length; i++) a[i] += (b[i] - a[i]) * w;
    };
    towards(this.h, s.h);
    towards(this.hu, s.hu);
    towards(this.hv, s.hv);
    towards(this.foam, s.foam);
    towards(this.wet, s.wet);
    towards(this.box.s, s.lorenz);
    towardsAngles(this.phases, s.phases, w);
  }

  /** How rough the sea is: the swell coming in, and the waves already on the grid. Lower is calmer. */
  calm() {
    let e = 0;
    for (let k = 0; k < this.h.length; k++) if (BED[k] < -0.3) e += (this.h[k] + BED[k]) ** 2;
    return e / 100 + 40 * this.swell();
  }

  /** The height of the incoming swell's sets now (m): Lorenz's Z, high in each loop, the sets; low, the lulls. */
  swell() {
    const z = this.box.s[2];
    return 0.7 * Math.min(1, Math.max(0, (z - 19) / 16)) ** 1.3;
  }

  /**
   * The sea's height at the open edge (m) at alongshore X: the sets, as swell from several directions at slightly
   * different periods, so its peaks drift along the shore; leaning left or right as Lorenz swings.
   */
  edge(X) {
    const lean = Math.tanh(this.box.s[1] / 12);
    let set = 0;
    let weight = 0;
    for (const [i, { m }] of SWELL.entries()) {
      const w = Math.exp(-((m / 3 - lean) ** 2) * 1.5);
      set += w * Math.sin(this.phases[0] + this.phases[2 + i] - (TAU * m * X) / (SEA.nx * SEA.dx));
      weight += w;
    }
    return ((this.swell() * set) / weight) * 1.6 + 0.08 * Math.sin(this.phases[1] + 0.3 * Math.sin((TAU * X) / 128));
  }

  step() {
    const { nx, ny, dx, dy, g } = SEA;
    const { rand } = this;
    this.box.step();
    const period = 7.5 + 1.2 * Math.tanh(this.box.s[0] / 10);
    const { phases } = this;
    phases[0] += (TAU * SEA.frame) / period;
    phases[1] += (TAU * SEA.frame) / 11.5;
    SWELL.forEach((c, i) => (phases[2 + i] += c.beat * SEA.frame));
    RIPPLES.forEach((r, i) => (phases[2 + SWELL.length + i] += r.w * SEA.frame));
    // The wind's chop: small swells raised here and there offshore.
    for (let c = 0; c < 2; c++) {
      const ci = Math.floor(rand() * nx);
      const cj = 4 + Math.floor(rand() * 40);
      const a = (rand() - 0.5) * 0.06;
      for (let dj = -3; dj <= 3; dj++) {
        for (let di = -2; di <= 2; di++) {
          const k = (cj + dj) * nx + ((ci + di + nx) % nx);
          if (this.h[k] > 0.3) this.h[k] += a * Math.exp(-(di * di) / 2 - (dj * dj) / 4);
        }
      }
    }
    const dt = SEA.frame / SEA.substeps;
    for (let s = 0; s < SEA.substeps; s++) this.flow(dt);
    // Foam where the waves break: a front steeper than about one in three, shoreward; then it rides the currents.
    const eta = (k) => this.h[k] + BED[k];
    const foam = new Float32Array(nx * ny);
    for (let j = 1; j < ny - 1; j++) {
      for (let i = 0; i < nx; i++) {
        const k = j * nx + i;
        const steep = (eta(k - nx) - eta(k + nx)) / (2 * dy);
        if (this.h[k] > 0.02 && this.hv[k] > 0 && steep > 0.22) foam[k] += Math.min(1, (steep - 0.22) * 4) * (0.3 + 0.7 * rand());
      }
    }
    const carried = new Float32Array(nx * ny);
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const k = j * nx + i;
        const d = this.h[k];
        const u = d > 0.01 ? this.hu[k] / d : 0;
        const v = d > 0.01 ? this.hv[k] / d : 0;
        const x = i - (u * SEA.frame) / dx;
        const y = Math.min(ny - 1.001, Math.max(0, j - (v * SEA.frame) / dy));
        const x0 = Math.floor(x);
        const y0 = Math.floor(y);
        const fx = x - x0;
        const fy = y - y0;
        const at = (a, b) => this.foam[b * nx + (((a % nx) + nx) % nx)];
        const back = at(x0, y0) * (1 - fx) * (1 - fy) + at(x0 + 1, y0) * fx * (1 - fy) + at(x0, y0 + 1) * (1 - fx) * fy + at(x0 + 1, y0 + 1) * fx * fy;
        // Thin foam pops and is gone; thick foam lasts: so it tears into lace.
        carried[k] = Math.min(1.5, Math.max(0, back * (d > 0.01 ? 0.994 : 0.9) - 0.006) + foam[k]);
        this.wet[k] = d > 0.01 ? 1 : this.wet[k] * 0.994;
      }
    }
    this.foam = carried;
  }

  /** One step of the shallow-water equations, second order in time (Heun), then friction on the bed. */
  flow(dt) {
    const n = SEA.nx * SEA.ny;
    const [h0, u0, v0] = [this.h, this.hu, this.hv];
    const [dh1, du1, dv1] = this.rates(h0, u0, v0);
    const h1 = new Float32Array(n);
    const u1 = new Float32Array(n);
    const v1 = new Float32Array(n);
    for (let k = 0; k < n; k++) {
      h1[k] = Math.max(0, h0[k] + dt * dh1[k]);
      u1[k] = h1[k] > 1e-4 ? u0[k] + dt * du1[k] : 0;
      v1[k] = h1[k] > 1e-4 ? v0[k] + dt * dv1[k] : 0;
    }
    const [dh2, du2, dv2] = this.rates(h1, u1, v1);
    const { g } = SEA;
    for (let k = 0; k < n; k++) {
      const h = Math.max(0, 0.5 * (h0[k] + h1[k] + dt * dh2[k]));
      this.h[k] = h;
      if (h < 1e-4) {
        this.hu[k] = 0;
        this.hv[k] = 0;
        continue;
      }
      let qu = 0.5 * (u0[k] + u1[k] + dt * du2[k]);
      let qv = 0.5 * (v0[k] + v1[k] + dt * dv2[k]);
      // Manning's friction on the bed, strongest in the thin water of the swash.
      const speed = Math.hypot(qu, qv) / h;
      const drag = 1 / (1 + (dt * g * 0.03 ** 2 * speed) / Math.max(0.02, h) ** (4 / 3));
      this.hu[k] = qu * drag;
      this.hv[k] = qv * drag;
    }
  }

  /**
   * The rates of change of depth and momentum: MUSCL reconstruction (minmod-limited slopes of the surface, depth and
   * velocity) to each face, Rusanov's flux across it of the hydrostatically reconstructed states, and the bed's slope
   * shared so that still water over any bed stays still (Audusse et al.'s second-order scheme). All in flat arrays:
   * this runs four times a frame over every cell.
   */
  rates(h, hu, hv) {
    const { nx, ny, dx, dy, g } = SEA;
    const n = nx * ny;
    const dh = new Float32Array(n);
    const dqu = new Float32Array(n);
    const dqv = new Float32Array(n);
    const eta = new Float32Array(n);
    const u = new Float32Array(n);
    const v = new Float32Array(n);
    for (let k = 0; k < n; k++) {
      eta[k] = h[k] + BED[k];
      u[k] = h[k] > 1e-4 ? hu[k] / h[k] : 0;
      v[k] = h[k] > 1e-4 ? hv[k] / h[k] : 0;
    }
    // Each cell's state at its low and high faces in one direction: depth, surface, velocity across the face and
    // along it.
    const hLo = new Float32Array(n);
    const hHi = new Float32Array(n);
    const eLo = new Float32Array(n);
    const eHi = new Float32Array(n);
    const nLo = new Float32Array(n);
    const nHi = new Float32Array(n);
    const tLo = new Float32Array(n);
    const tHi = new Float32Array(n);
    const minmod = (a, b) => (a * b <= 0 ? 0 : Math.abs(a) < Math.abs(b) ? a : b);
    // `wrap`: along the shore, neighbours round the grid's width; else out to sea, the edge rows their own neighbours.
    const reconstruct = (across, along, wrap) => {
      for (let k = 0; k < n; k++) {
        let p;
        let q;
        if (wrap) {
          const i = k % nx;
          p = i === 0 ? k + nx - 1 : k - 1;
          q = i === nx - 1 ? k - nx + 1 : k + 1;
        } else {
          p = k < nx ? k : k - nx;
          q = k >= n - nx ? k : k + nx;
        }
        let sh = 0.5 * minmod(h[k] - h[p], h[q] - h[k]);
        if (h[k] - sh < 0 || h[k] + sh < 0) sh = 0;
        const se = 0.5 * minmod(eta[k] - eta[p], eta[q] - eta[k]);
        const sn = 0.5 * minmod(across[k] - across[p], across[q] - across[k]);
        const st = 0.5 * minmod(along[k] - along[p], along[q] - along[k]);
        hLo[k] = h[k] - sh;
        hHi[k] = h[k] + sh;
        eLo[k] = eta[k] - se;
        eHi[k] = eta[k] + se;
        nLo[k] = across[k] - sn;
        nHi[k] = across[k] + sn;
        tLo[k] = along[k] - st;
        tHi[k] = along[k] + st;
      }
    };
    // Rusanov's flux across a face of the hydrostatically reconstructed states either side (depth hL, surface eL,
    // velocities nL across and tL along; the same on the right): mass, momentum across, momentum along, and each
    // side's share of the bed's step.
    let fh = 0;
    let fn = 0;
    let ft = 0;
    let sL = 0;
    let sR = 0;
    const flux = (hL, eL, nL, tL, hR, eR, nR, tR) => {
      const z = Math.max(eL - hL, eR - hR);
      const a = Math.max(0, eL - z);
      const b = Math.max(0, eR - z);
      const speed = Math.max(Math.abs(nL) + Math.sqrt(g * a), Math.abs(nR) + Math.sqrt(g * b));
      fh = 0.5 * (a * nL + b * nR) - 0.5 * speed * (b - a);
      fn = 0.5 * (a * nL * nL + 0.5 * g * a * a + b * nR * nR + 0.5 * g * b * b) - 0.5 * speed * (b * nR - a * nL);
      ft = 0.5 * (a * nL * tL + b * nR * tR) - 0.5 * speed * (b * tR - a * tL);
      sL = 0.5 * g * (hL * hL - a * a);
      sR = 0.5 * g * (hR * hR - b * b);
    };
    // The bed's slope within a cell, between its reconstructed faces (zero to first order).
    const within = (k) => -0.5 * g * (hLo[k] + hHi[k]) * (eHi[k] - hHi[k] - (eLo[k] - hLo[k]));

    // Along the shore: the grid wraps round.
    reconstruct(u, v, true);
    for (let k = 0; k < n; k++) {
      const R = k % nx === nx - 1 ? k - nx + 1 : k + 1;
      flux(hHi[k], eHi[k], nHi[k], tHi[k], hLo[R], eLo[R], nLo[R], tLo[R]);
      dh[k] -= fh / dx;
      dh[R] += fh / dx;
      dqu[k] -= (fn + sL) / dx;
      dqu[R] += (fn + sR) / dx;
      dqv[k] -= ft / dx;
      dqv[R] += ft / dx;
      dqu[k] += within(k) / dx;
    }

    // Out to sea and in to shore. The open edge: the swell coming in, and waves going out let through (Flather);
    // the top of the beach a wall the water never reaches.
    reconstruct(v, u, false);
    for (let k = 0; k < n; k++) dqv[k] += within(k) / dy;
    for (let i = 0; i < nx; i++) {
      const X = (i + 0.5) * dx;
      const depth = -seabed(X, 0);
      const ext = this.edge(X);
      const c = Math.sqrt(g / depth);
      flux(depth + ext, ext, ext * c - c * (eta[i] - ext), 0, hLo[i], eLo[i], nLo[i], tLo[i]);
      dh[i] += fh / dy;
      dqv[i] += (fn + sR) / dy;
      dqu[i] += ft / dy;
    }
    for (let k = 0; k < n - nx; k++) {
      const R = k + nx;
      flux(hHi[k], eHi[k], nHi[k], tHi[k], hLo[R], eLo[R], nLo[R], tLo[R]);
      dh[k] -= fh / dy;
      dqv[k] -= (fn + sL) / dy;
      dqu[k] -= ft / dy;
      dh[R] += fh / dy;
      dqv[R] += (fn + sR) / dy;
      dqu[R] += ft / dy;
    }
    return [dh, dqu, dqv];
  }

  draw() {
    const { nx, ny, dx, dy } = SEA;
    const frame = blank();
    const surf = new Float32Array(nx * ny);
    for (let k = 0; k < surf.length; k++) surf[k] = this.h[k] > 0.005 ? BED[k] + this.h[k] : BED[k];
    // Fields sampled between cells: X along the shore (wrapping), Y out from the open edge.
    const sample = (field, X, Y) => {
      const x = X / dx - 0.5;
      const y = Math.min(ny - 1.001, Math.max(0, Y / dy - 0.5));
      const x0 = Math.floor(x);
      const y0 = Math.floor(y);
      const fx = x - x0;
      const fy = y - y0;
      const i0 = ((x0 % nx) + nx) % nx;
      const i1 = (i0 + 1) % nx;
      const r0 = y0 * nx;
      const r1 = r0 + nx;
      return (field[r0 + i0] * (1 - fx) + field[r0 + i1] * fx) * (1 - fy) + (field[r1 + i0] * (1 - fx) + field[r1 + i1] * fx) * fy;
    };
    const height = (X, Y) => (Y >= ny * dy ? seabed(X, Y) : Y < 0 ? 0 : sample(surf, X, Y));
    const ripples = this.phases.subarray(2 + SWELL.length);
    /** What a ray (direction `dir`) shows where it meets the water or the sand, at (X, Y). */
    const hit = (X, Y, dir) => {
      const e = 0.5;
      const gx = (height(X + e, Y) - height(X - e, Y)) / (2 * e);
      const gy = (height(X, Y + e) - height(X, Y - e)) / (2 * e);
      const m = Math.hypot(gx, gy, 1);
      const normal = [-gx / m, -gy / m, 1 / m];
      // The wind's ripples on top, for the sun's glitter.
      const [rx, ry] = ripple(X, Y, ripples);
      const rm = Math.hypot(gx + rx, gy + ry, 1);
      const rough = [-(gx + rx) / rm, -(gy + ry) / rm, 1 / rm];
      const inGrid = Y < ny * dy;
      const depth = inGrid ? sample(this.h, X, Y) : 0;
      if (depth > 0.02) return this.water(normal, rough, dir, sample(this.foam, X, Y), depth);
      return this.sand(normal, dir, inGrid ? sample(this.wet, X, Y) : 0, inGrid ? sample(this.foam, X, Y) : 0);
    };
    /** Beyond the grid, the open sea, flat to the horizon, met at (X, Y). */
    const far = (X, Y, dir) => {
      const [rx, ry] = ripple(X, Y, ripples);
      const m = Math.hypot(rx, ry, 1);
      return this.water([0, 0, 1], [-rx / m, -ry / m, 1 / m], dir, 0, 3);
    };
    const light = new Float32Array(W * H * 3);
    // Each column of rays looks along one upright plane, at `a` across per metre out. Going up the column, each ray
    // meets the surface no nearer than the one below it (the surface is a height field), so one march out along the
    // plane, from the bottom ray to the top, serves the whole column.
    for (let x = 0; x < W; x++) {
      for (const ox of [0.25, 0.75]) {
        const a = (x + ox - W / 2) / VIEW.fx;
        let t = 0.5;
        for (let y = H - 1; y >= 0; y--) {
          for (const oy of [0.75, 0.25]) {
            const r = y + oy - VIEW.horizon;
            let c;
            if (r <= 0) c = sky(-r / VIEW.fy);
            else {
              const slope = r / VIEW.fy;
              const m = Math.hypot(a, 1, slope);
              const dir = [a / m, -1 / m, -slope / m];
              let before = null;
              let beforeT = t;
              for (;;) {
                const Y = EYE.Y - t;
                if (Y < 0) {
                  t = Math.max(t, EYE.z / slope);
                  c = far(64 + a * t, EYE.Y - t, dir);
                  break;
                }
                const gap = EYE.z - slope * t - height(64 + a * t, Y);
                if (gap <= 0) {
                  // Back between this step and the last, where the ray crossed the surface; the next ray up starts
                  // from the last step above it.
                  const at = before === null ? t : beforeT + ((t - beforeT) * before) / (before - gap);
                  c = hit(64 + a * at, EYE.Y - at, dir);
                  if (before !== null) t = beforeT;
                  break;
                }
                before = gap;
                beforeT = t;
                t += Math.max(0.15, t * 0.025);
              }
            }
            const i = (y * W + x) * 3;
            for (let k = 0; k < 3; k++) light[i + k] += c[k] / 4;
          }
        }
      }
    }
    // The sun, half into the sea, and its glow.
    for (let y = 0; y < Math.ceil(VIEW.horizon); y++) {
      for (let x = SUN.x - 6; x <= SUN.x + 6; x++) {
        if (x < 0 || x >= W) continue;
        // Covered by the sea below the horizon.
        const above = Math.min(1, Math.max(0, VIEW.horizon - y));
        const d = Math.hypot(x + 0.5 - (SUN.x + 0.5), y + 0.5 - SUN.y);
        const disc = Math.min(1, Math.max(0, SUN.r + 0.5 - d)) * above;
        const halo = 0.3 * Math.exp(-Math.max(0, d - SUN.r) * 0.6);
        for (let c = 0; c < 3; c++) light[(y * W + x) * 3 + c] = light[(y * W + x) * 3 + c] * (1 - disc) + SUN_DISC[c] * disc + SUNLIGHT[c] * halo;
      }
    }
    for (let p = 0; p < W * H; p++) {
      const [r, g, b] = [light[p * 3], light[p * 3 + 1], light[p * 3 + 2]];
      const top = Math.max(255, r, g, b);
      frame.set(p % W, (p / W) | 0, [(r * 255) / top, (g * 255) / top, (b * 255) / top], 255);
    }
    return frame;
  }

  /**
   * Water: the sky it mirrors (more of it the more grazing the view, Fresnel) off the waves' slopes (`normal`), the
   * sun's glitter off the ripples on them too (`rough`), a little of its own colour, and foam, lit where it faces the sun.
   */
  water(normal, rough, dir, foam, depth) {
    const dn = dir[0] * normal[0] + dir[1] * normal[1] + dir[2] * normal[2];
    const bounce = dir.map((v, k) => v - 2 * dn * normal[k]);
    const fresnel = 0.03 + 0.97 * (1 + dn) ** 5;
    const mirrored = sky(Math.asin(Math.max(0, bounce[2])));
    const half = SUN_DIR.map((v, k) => v - dir[k]);
    const hm = Math.hypot(...half);
    const nh = Math.max(0, (rough[0] * half[0] + rough[1] * half[1] + rough[2] * half[2]) / hm);
    const glitter = nh ** 1500 * 5 + nh ** 200 * 0.35;
    const own = mix(WATER, mix(WATER, SAND, 0.35), Math.max(0, 1 - depth / 1.2));
    const out = [0, 1, 2].map((c) => own[c] * (1 - fresnel) + mirrored[c] * Math.min(1, fresnel * 1.3) + SUNLIGHT[c] * glitter);
    const f = smooth((foam - 0.15) / 0.6);
    const facing = Math.max(0, normal[0] * SUN_DIR[0] + normal[1] * SUN_DIR[1] + normal[2] * SUN_DIR[2]);
    const lit = 0.75 + 0.25 * Math.min(1, facing * 4);
    return out.map((v, c) => v * (1 - f) + FOAM[c] * f * lit);
  }

  /** Sand: warm where dry, dark where wet and mirroring the sky; foam left on it. */
  sand(normal, dir, wet, foam) {
    const facing = Math.max(0, normal[0] * SUN_DIR[0] + normal[1] * SUN_DIR[1] + normal[2] * SUN_DIR[2]);
    const dry = mix(SAND_SHADE, SAND, 0.35 + 0.65 * Math.min(1, facing * 6));
    const dn = dir[0] * normal[0] + dir[1] * normal[1] + dir[2] * normal[2];
    const bounce = dir.map((v, k) => v - 2 * dn * normal[k]);
    const mirrored = sky(Math.asin(Math.max(0, bounce[2])));
    const sheen = Math.min(1, wet) * (0.25 + 0.6 * (1 + dn) ** 5);
    const base = [0, 1, 2].map((c) => dry[c] * (1 - Math.min(1, wet) * 0.6) * (1 - sheen) + mirrored[c] * sheen);
    const f = Math.min(1, foam) * 0.7;
    return base.map((v, c) => v * (1 - f) + FOAM[c] * f);
  }
}

// ---- Lava lamp --------------------------------------------------------------------------------------------------
//
// Wax in oil, heated from below. The wax is a dozen parcels, soft lumps of wax that stick to those they touch, so
// they gather into blobs that stretch, pinch apart and run together; drawn as one field (metaballs), so touching
// parcels flow into one another as wax does. Each parcel warms on the floor over the heater and grows lighter than
// the oil, rises, cools at the top, grows heavier and sinks; touching parcels share their warmth. The oil is
// Navier–Stokes (the same solver as Hearth), thick: parcels drag it along and it drags them back, so their wakes
// swirl. Lorenz's convection moves the heater's warmth left and right, turns it up and down, and stirs the oil, so
// the churn never settles. As a piece is steered back to the hub, each parcel is paired with the nearest of the hub's
// (closest pairs first), so each only drifts a little way, its size easing to its partner's.

const OIL_TOP = rgb("#12083C");
const OIL_LOW = rgb("#3A148C");
const LAMP = rgb("#8A40FF");
const WAX = [
  [0, rgb("#B0084E")],
  [0.45, rgb("#FF2E5A")],
  [0.7, rgb("#FF7A1E")],
  [1, rgb("#FFD84A")],
];

/** The parcels' sizes (px) to start with. */
const PARCELS = (() => {
  const rand = stream(2207);
  return Array.from({ length: 13 }, () => 1.5 + rand() * 1.1);
})();
/** Everything a parcel is: where, how fast, how warm, how big. */
const PARCEL = ["x", "y", "u", "v", "heat", "r"];

export class Lava {
  constructor(seed) {
    this.rand = stream(2203 + seed);
    this.fluid = new Fluid({ viscosity: 0.04, confinement: 0.05, maxSpeed: 0.8 });
    this.box = new Box({ r: 28, state: [1, 2, 20], dt: 0.002 });
    this.stir = lorenzBuoyancy(this.box, 0.0004);
    // The wax starts cold, resting on the floor.
    const n = PARCELS.length;
    this.x = Float64Array.from(PARCELS, (_, i) => 6 + ((i + 0.5) / n) * (W - 12));
    this.y = Float64Array.from(PARCELS, (r) => H - r);
    this.u = new Float64Array(n);
    this.v = new Float64Array(n);
    this.heat = new Float64Array(n).fill(0.2);
    this.r = Float64Array.from(PARCELS);
  }

  snapshot() {
    return { u: this.fluid.u.slice(), v: this.fluid.v.slice(), lorenz: this.box.s.slice(), parcels: PARCEL.map((a) => this[a].slice()) };
  }

  static restore(s, seed) {
    const scene = new Lava(seed);
    scene.fluid.u = s.u.slice();
    scene.fluid.v = s.v.slice();
    scene.box.s = s.lorenz.map((x) => x + (scene.rand() - 0.5) * 2);
    PARCEL.forEach((a, k) => (scene[a] = s.parcels[k].slice()));
    // Each parcel a little warmer or cooler than at the hub: enough that the wax goes its own way.
    for (let i = 0; i < scene.heat.length; i++) scene.heat[i] += (scene.rand() - 0.5) * 0.12;
    return scene;
  }

  pull(s, w) {
    // The first time, pair each parcel with one of the hub's, closest pairs first, and take on that one's place in
    // the order: the same wax, so nothing changes on screen, but each now has only a little way to go.
    if (!this.paired) {
      this.paired = true;
      const [sx, sy] = s.parcels;
      const pairs = [];
      for (let i = 0; i < this.x.length; i++) for (let j = 0; j < this.x.length; j++) pairs.push([Math.hypot(this.x[j] - sx[i], this.y[j] - sy[i]), i, j]);
      pairs.sort((a, b) => a[0] - b[0]);
      const take = new Array(this.x.length).fill(-1);
      const used = new Set();
      for (const [, i, j] of pairs) {
        if (take[i] >= 0 || used.has(j)) continue;
        take[i] = j;
        used.add(j);
      }
      for (const a of PARCEL) this[a] = Float64Array.from(take, (j) => this[a][j]);
    }
    const towards = (a, b) => {
      for (let i = 0; i < a.length; i++) a[i] += (b[i] - a[i]) * w;
    };
    towards(this.fluid.u, s.u);
    towards(this.fluid.v, s.v);
    towards(this.box.s, s.lorenz);
    PARCEL.forEach((a, k) => towards(this[a], s.parcels[k]));
  }

  step() {
    const { fluid, box, x, y, u, v, heat } = this;
    const n = this.r.length;
    box.step();
    // The heater: warmest where Lorenz's convection has moved it, and as strong as it runs.
    const [X, , Z] = box.s;
    const centre = W / 2 + (W / 2.8) * Math.tanh(X / 9);
    const power = 0.012 + 0.012 * Math.min(1, Math.max(0, (Z - 10) / 30));
    const ax = new Float64Array(n);
    const ay = new Float64Array(n);
    const warm = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const r = this.r[i];
      // Warm wax is lighter than the oil, cool wax heavier.
      ay[i] += -0.012 * (heat[i] - 0.5);
      // The oil drags the wax along with it.
      const [ou, ov] = fluid.velocity(x[i], y[i]);
      ax[i] += 0.08 * (ou - u[i]);
      ay[i] += 0.08 * (ov - v[i]);
      // Warmth: from the heater on the floor, lost at the top, and a little everywhere to the oil.
      const floor = Math.max(0, 1 - (H - r - y[i]) / 1.5);
      warm[i] += floor * power * Math.exp(-(((x[i] - centre) / 14) ** 2)) * (1.2 - heat[i]);
      warm[i] -= Math.max(0, 1 - (y[i] - r) / 2) * 0.012 * heat[i];
      warm[i] -= 0.0012 * (heat[i] - 0.3);
      for (let j = i + 1; j < n; j++) {
        const dx = x[j] - x[i];
        const dy = y[j] - y[i];
        const d = Math.hypot(dx, dy) || 1e-6;
        const reach = (r + this.r[j]) * 1.15;
        if (d >= reach) continue;
        // Touching parcels hold together at about their own size apart, and give way to each other if closer.
        const rest = (r + this.r[j]) * 0.75;
        const f = (d < rest ? 0.03 : 0.006) * (d - rest);
        ax[i] += (f * dx) / d;
        ay[i] += (f * dy) / d;
        ax[j] -= (f * dx) / d;
        ay[j] -= (f * dy) / d;
        // And share their warmth, and their motion a little, as one blob.
        const share = 0.01 * (heat[j] - heat[i]);
        warm[i] += share;
        warm[j] -= share;
        const du = 0.02 * (u[j] - u[i]);
        const dv = 0.02 * (v[j] - v[i]);
        ax[i] += du;
        ay[i] += dv;
        ax[j] -= du;
        ay[j] -= dv;
      }
    }
    // The wax pushes the oil as the oil drags it: each parcel's pull spread over the oil around it.
    const push = new Float32Array(W * H * 2);
    for (let i = 0; i < n; i++) {
      const [ou, ov] = fluid.velocity(x[i], y[i]);
      const r = this.r[i];
      for (let py = Math.max(0, Math.floor(y[i] - r)); py <= Math.min(H - 1, Math.ceil(y[i] + r)); py++) {
        for (let px = Math.max(0, Math.floor(x[i] - r)); px <= Math.min(W - 1, Math.ceil(x[i] + r)); px++) {
          const k = Math.exp(-((px + 0.5 - x[i]) ** 2 + (py + 0.5 - y[i]) ** 2) / (r * r));
          push[(py * W + px) * 2] += 0.05 * k * (u[i] - ou);
          push[(py * W + px) * 2 + 1] += 0.05 * k * (v[i] - ov);
        }
      }
    }
    fluid.step(1, (px, py) => [push[(py * W + px) * 2], push[(py * W + px) * 2 + 1] + this.stir(px, py)]);
    for (let i = 0; i < n; i++) {
      const r = this.r[i];
      u[i] = Math.max(-0.5, Math.min(0.5, u[i] + ax[i]));
      v[i] = Math.max(-0.5, Math.min(0.5, v[i] + ay[i]));
      x[i] += u[i];
      y[i] += v[i];
      heat[i] = Math.min(1.2, Math.max(0, heat[i] + warm[i]));
      // The glass: the wax rests against it.
      if (x[i] < r * 0.6) [x[i], u[i]] = [r * 0.6, Math.abs(u[i]) * 0.3];
      if (x[i] > W - r * 0.6) [x[i], u[i]] = [W - r * 0.6, -Math.abs(u[i]) * 0.3];
      if (y[i] < r * 0.7) [y[i], v[i]] = [r * 0.7, Math.abs(v[i]) * 0.3];
      if (y[i] > H - r * 0.7) [y[i], v[i]] = [H - r * 0.7, -Math.abs(v[i]) * 0.3];
    }
  }

  draw() {
    const frame = blank();
    const n = this.r.length;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const acc = [0, 0, 0];
        for (const [ox, oy] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) {
          const px = x + ox;
          const py = y + oy;
          // The oil, lit from the lamp below.
          const low = py / H;
          const oil = mix(OIL_TOP, OIL_LOW, low ** 1.5).map((c, k) => c + LAMP[k] * 0.12 * low ** 4);
          // The wax: where the parcels' fields add up to one, coloured by their warmth near this point, and lit from
          // below, brighter where its surface faces down.
          let field = 0;
          let warmth = 0;
          let below = 0;
          for (let i = 0; i < n; i++) {
            const d2 = (px - this.x[i]) ** 2 + (py - this.y[i]) ** 2;
            const f = (this.r[i] * this.r[i]) / (d2 + 0.6);
            field += f;
            warmth += f * this.heat[i];
            below += (f * (py - this.y[i])) / this.r[i];
          }
          const cover = smooth((field - 0.75) / 0.5);
          const shade = 0.8 + 0.35 * Math.max(-1, Math.min(1, below / Math.max(field, 1e-6)));
          const wax = ramp(WAX, warmth / Math.max(field, 1e-6)).map((c) => c * shade);
          for (let k = 0; k < 3; k++) acc[k] += (oil[k] * (1 - cover) + wax[k] * cover) / 4;
        }
        frame.set(x, y, acc.map((c) => Math.min(255, c)), 255);
      }
    }
    return frame;
  }
}

// ---- Sakura -----------------------------------------------------------------------------------------------------
//
// Cherry boughs in bloom on a spring day, close up, in a gusty wind. The boughs are grown by a stochastic L-system
// (Lindenmayer's, as in The Algorithmic Beauty of Plants), each branch as thick as all it carries (Leonardo's rule:
// the cross-sections add up), so they taper as wood does. Their mechanics are small-step XPBD (extended
// position-based dynamics): every node a mass of wood, every segment held at its length, and every bend resisted as a
// beam resists, by stiffness growing as the fourth power of its radius, so a bough barely gives, branches sway and
// twigs whip; all solved together, so a twig's tug reaches its branch and a bough's sway runs out to the tips. The
// air drags on every piece by the square of its speed through it, taken implicitly so the lightest twig stays
// stable. Blossoms hang on short stems, catch the wind and flicker paler as it turns them; every gust sheds petals,
// which tumble away as bodies with lift (Euler–Lagrange), more of them in the squalls. The wind is Memento Mori's:
// a wind tunnel (Navier–Stokes) with a shear layer, gusting with Lorenz's X and flapped by his Y, with gusts too fine
// for the grid frozen into it (Taylor's hypothesis) so they ripple across the boughs one after another; a second,
// slower Lorenz sets the weather, lulls and squalls.

const SHEAR = 8.5;
const SPRING_TOP = rgb("#2F7FE8");
const SPRING_MID = rgb("#7FB8F4");
const SPRING_LOW = rgb("#DCEBFA");
/** Out of focus behind the boughs: the blossom of trees further off. */
const FAR_BLOOM = rgb("#F4C8DC");
const BARK = rgb("#4A3238");
const BARK_LIT = rgb("#8E6E70");
const BARK_SHADE = rgb("#22141A");
const BLOSSOM = [rgb("#FFB4D2"), rgb("#FF8CBE"), rgb("#FFD2E6"), rgb("#FFF4F8"), rgb("#FF6EAA")];
/** A petal turned edge-on to the light: paler. */
const PETAL_BACK = rgb("#FFFFFF");
/** Branches are drawn this much thicker than the wood the mechanics bend (whose stiffness is set for the sway). */
const GIRTH = 1.3;

/** Light, in linearRgb (not sRGB) terms. */
const linearRgb = (c) => c.map((v) => (v / 255) ** 2.2);
const unitVector = (v) => {
  const m = Math.hypot(...v);
  return v.map((c) => c / m);
};
/** The way to the sun: up to the left, and a little behind the boughs (screen x right, y down, z towards us). */
const SPRING_SUN = unitVector([-0.45, -0.75, -0.3]);
/** The sun's light; the sky's, from above; what bounces up from the ground; and the air between, far off. */
const SPRING_SUNLIGHT = [3.1, 2.75, 2.3];
const SPRING_SKYLIGHT = linearRgb(rgb("#D4E0F2")).map((c) => c * 0.8);
const SPRING_BOUNCE = linearRgb(rgb("#F0C8D0")).map((c) => c * 0.3);
const SPRING_HAZE = linearRgb(rgb("#A8CCF0")).map((c) => c * 0.85);
/** What a thin petal lets through of the light behind it, by colour: the warmer part. */
const PETAL_TRANSMIT = [1, 0.62, 0.72];
const BARK_LIN = linearRgb(BARK).map((c) => c * 1.6);
const FAR_LIN = linearRgb(FAR_BLOOM);
/** The view's focal length, in pixels, for the sky's direction at each pixel. */
const SPRING_LENS = 40;
const SPRING_EXPOSURE = 0.95;
/** XPBD substeps a frame, and gravity (px/frame²). */
const XPBD = { substeps: 20, gravity: 0.0005 };

/**
 * The boughs, the same in every run of a build: a few branches of a tree, each grown by the L-system from where it
 * comes into the frame, at its own depth (0 far, 1 near; the far ones thinner, dimmer, bluer). Nodes (x, y, mass)
 * joined into segments, each with its radius; and leaves, each on a node.
 */
const BOUGH = (() => {
  const rand = stream(3511);
  // The L-system, Lindenmayer's fractal plant made stochastic: X grows a branch; F a length of wood; [ ] a fork;
  // + and - turns. Side branches come off all along each branch.
  const rules = {
    X: () => (rand() < 0.5 ? "F[+X]F[-X]+X" : rand() < 0.5 ? "F[-X]F[+X]-X" : "F[+X][-X]FX"),
    F: () => (rand() < 0.25 ? "FF" : "F"),
  };
  const grow = () => {
    let word = "X";
    for (let n = 0; n < 4; n++) word = [...word].map((c) => (rules[c] ? rules[c]() : c)).join("");
    return word;
  };
  // Each bough comes in from an edge and is fitted into its part of the frame (`box`: left, top, right, bottom).
  const plan = [
    { x: -3, y: 13, angle: -0.45 - rand() * 0.2, step: 1.5, depth: 1, box: [-3, 3, 40 + rand() * 6, 15.5] },
    // Grown but not kept (see below): so the others grow as they did with it.
    { x: W + 3, y: 2, angle: Math.PI + 0.35 + rand() * 0.2, step: 1.25, depth: 0.6, box: [34 + rand() * 6, 0, W + 3, 9 + rand() * 2], drop: true },
    { x: 30, y: -3, angle: Math.PI / 2 + (rand() - 0.5) * 0.6, step: 0.95, depth: 0, box: [16 + rand() * 8, -3, 46 + rand() * 8, 8] },
  ];
  const nodes = [];
  const leaves = [];
  for (const [b, start] of plan.entries()) {
    const word = grow();
    const root = nodes.length;
    nodes.push({ x: start.x, y: start.y, parent: -1, bough: b, depth: start.depth, pinned: true });
    let at = { node: root, angle: start.angle, step: start.step, first: true };
    const stack = [];
    for (const c of word) {
      if (c === "F") {
        const p = nodes[at.node];
        // Twigs bend towards the light as they grow (tropism): their heading turned a little towards up.
        const up = -Math.PI / 2;
        const turn = ((((up - at.angle + Math.PI) % TAU) + TAU) % TAU) - Math.PI;
        const angle = at.angle + 0.05 * turn;
        nodes.push({ x: p.x + at.step * Math.cos(angle), y: p.y + at.step * Math.sin(angle), parent: at.node, bough: b, depth: start.depth, pinned: at.first });
        at = { ...at, node: nodes.length - 1, angle, step: at.step * 0.93, first: false };
      } else if (c === "+" || c === "-") {
        at = { ...at, angle: at.angle + (c === "+" ? 1 : -1) * (0.45 + rand() * 0.35), step: at.step * 0.85 };
      } else if (c === "[") stack.push(at);
      else if (c === "]") at = stack.pop();
      else if (c === "X") at = { ...at, angle: at.angle + (rand() - 0.5) * 0.25 };
    }
    // Fitted into its part of the frame.
    const own = nodes.slice(root);
    const [x0, x1] = [Math.min(...own.map((n) => n.x)), Math.max(...own.map((n) => n.x))];
    const [y0, y1] = [Math.min(...own.map((n) => n.y)), Math.max(...own.map((n) => n.y))];
    const [bl, bt, br, bb] = start.box;
    for (const n of own) {
      n.x = bl + ((n.x - x0) / Math.max(1e-6, x1 - x0)) * (br - bl);
      n.y = bt + ((n.y - y0) / Math.max(1e-6, y1 - y0)) * (bb - bt);
    }
  }
  // Leonardo's rule: each segment as thick as all the tips beyond it, area for area; the far boughs thinner.
  const children = nodes.map(() => []);
  nodes.forEach((n, i) => n.parent >= 0 && children[n.parent].push(i));
  const reach = new Array(nodes.length).fill(0);
  for (let i = nodes.length - 1; i >= 0; i--) reach[i] = children[i].length === 0 ? 1 : children[i].reduce((sum, c) => sum + reach[c], 0);
  const radius = reach.map((r, i) => (0.2 + 0.12 * nodes[i].depth) * Math.sqrt(r));
  const length = nodes.map((n) => (n.parent < 0 ? 0 : Math.hypot(n.x - nodes[n.parent].x, n.y - nodes[n.parent].y)));
  const mass = nodes.map((n, i) => Math.max(0.02, radius[i] * radius[i] * length[i]));
  // Leaves at the twigs' tips, one or two, and now and then along a twig: few enough that the wood shows.
  for (let i = 1; i < nodes.length; i++) {
    if (radius[i] > 0.55 || nodes[i].x < -1 || nodes[i].x > W || nodes[i].y < -1 || nodes[i].y > H) continue;
    const count = children[i].length === 0 ? 1 + (rand() < 0.3 ? 1 : 0) : rand() < 0.12 ? 1 : 0;
    for (let k = 0; k < count; k++) {
      const a = (rand() - 0.5) * 2.4 + (k === 1 ? 1.2 : 0);
      const near = 0.7 + 0.3 * nodes[i].depth;
      leaves.push({ node: i, angle: a, stem: (0.6 + rand() * 0.5) * near, size: (0.7 + rand() * 0.5) * near, color: BLOSSOM[Math.floor(rand() * BLOSSOM.length)], tear: 0.9 + rand() * 1.2 });
    }
  }
  // Only the boughs that are kept: the rest were grown so every random draw falls where it did with them, and
  // the boughs and leaves that are kept look exactly as before.
  const keep = nodes.map((n) => !plan[n.bough].drop);
  const index = [];
  nodes.forEach((n, i) => keep[i] && index.push(i));
  const renumber = new Map(index.map((i, k) => [i, k]));
  const kept = index.map((i) => ({ ...nodes[i], parent: nodes[i].parent < 0 ? -1 : renumber.get(nodes[i].parent) }));
  return {
    nodes: kept,
    children: index.map((i) => children[i].map((c) => renumber.get(c))),
    radius: index.map((i) => radius[i]),
    length: index.map((i) => length[i]),
    mass: index.map((i) => mass[i]),
    leaves: leaves.filter((l) => keep[l.node]).map((l) => ({ ...l, node: renumber.get(l.node) })),
  };
})();
/** At most this many leaves in the air at once. */
const FLYING = 40;
/**
 * Gust waves: turbulence too fine for the grid, frozen into the wind and carried along by it (Taylor's hypothesis),
 * so gusts ripple across the boughs one after another. Each a wave of the given wavenumbers (per px) and share.
 */
const GUST_WAVES = (() => {
  const rand = stream(3527);
  return Array.from({ length: 6 }, () => {
    const k = (TAU / (10 + rand() * 30)) * (rand() < 0.5 ? 1 : -1) ** 0;
    const tilt = (rand() - 0.5) * 1.2;
    return { kx: k * Math.cos(tilt), ky: k * Math.sin(tilt), share: 0.5 + rand(), wobble: 0.3 + rand() * 0.4 };
  });
})();

export class Sakura {
  constructor(seed) {
    this.rand = stream(3517 + seed);
    this.fluid = new Fluid({ tunnel: true, viscosity: 0.002, confinement: 0.45, maxSpeed: 5 });
    this.gusts = new Box({ speed: 1, r: 28, state: [2, 3, 20], dt: 0.012 });
    this.weather = new Box({ speed: 1, r: 28, state: [1, 1, 15], dt: 0.0018 });
    this.lorenz = lorenzBuoyancy(this.gusts, 0.01);
    /** Turbulence: each row of the inlet's wind wandering above and below its mean, so even a breeze sways. */
    this.eddy = new Float64Array(H * 2);
    /** The gust waves' phases: angles, steered back the short way round. */
    this.waves = Float64Array.from(GUST_WAVES, () => this.rand() * TAU);
    // The bough's nodes: where each is, and how fast it is going.
    this.x = Float64Array.from(BOUGH.nodes, (n) => n.x);
    this.y = Float64Array.from(BOUGH.nodes, (n) => n.y);
    this.vx = new Float64Array(BOUGH.nodes.length);
    this.vy = new Float64Array(BOUGH.nodes.length);
    // Each leaf: how it hangs from its node (angle, and how fast that is changing), its twist (showing its paler
    // side), and how far grown it is (1 on the bough, 0 torn off).
    const m = BOUGH.leaves.length;
    this.hang = Float64Array.from(BOUGH.leaves, (l) => l.angle);
    this.hangV = new Float64Array(m);
    this.twist = new Float64Array(m);
    this.held = new Float64Array(m).fill(1);
    /** Leaves in the air: a body each, or null. */
    this.flying = new Array(FLYING).fill(null);
  }

  snapshot() {
    const out = { u: this.fluid.u.slice(), v: this.fluid.v.slice(), gusts: this.gusts.s.slice(), weather: this.weather.s.slice() };
    for (const key of SAKURA_STATE) out[key] = this[key].slice();
    out.waves = this.waves.slice();
    out.flying = this.flying.map((b) => (b ? { ...b } : null));
    return out;
  }

  static restore(s, seed) {
    const scene = new Sakura(seed);
    scene.fluid.u = s.u.slice();
    scene.fluid.v = s.v.slice();
    scene.gusts.s = s.gusts.map((x) => x + (scene.rand() - 0.5) * 2);
    scene.weather.s = s.weather.map((x) => x + (scene.rand() - 0.5) * 2);
    for (const key of SAKURA_STATE) scene[key] = s[key].slice();
    scene.waves = s.waves.slice();
    scene.flying = s.flying.map((b) => (b ? new Body(b) : null));
    return scene;
  }

  /**
   * Pulls the scene `w` of the way to `s`: the air, both Lorenzes, the boughs and their blossoms. Petals in the air
   * can't be averaged: the piece's own fade out as the hub's fade in.
   */
  pull(s, w) {
    const towards = (a, b) => {
      for (let i = 0; i < a.length; i++) a[i] += (b[i] - a[i]) * w;
    };
    towards(this.fluid.u, s.u);
    towards(this.fluid.v, s.v);
    towards(this.gusts.s, s.gusts);
    towards(this.weather.s, s.weather);
    for (const key of SAKURA_STATE) towards(this[key], s[key]);
    towardsAngles(this.waves, s.waves, w);
    this.handover = { flying: s.flying, w };
  }

  /** How stormy it is now (0 a lull, 1 a full gale): the slow Lorenz's Z. */
  storm() {
    return smooth((this.weather.s[2] - 16) / 20);
  }

  /** Where leaf `l` is: out from its node along its stem. */
  leafAt(l) {
    const leaf = BOUGH.leaves[l];
    const reach = leaf.stem + leaf.size * 0.5;
    return [this.x[leaf.node] + reach * Math.cos(this.hang[l]), this.y[leaf.node] + reach * Math.sin(this.hang[l])];
  }

  step() {
    const { fluid, gusts, weather, rand } = this;
    gusts.step();
    weather.step();
    const storm = this.storm();
    // The wind at the inlet: gusting with Lorenz's X; fast above the shear layer, a fifth of that below; the layer
    // flapped by his Y.
    // Always a breeze, so the boughs never stand quite still; the gale on top of it.
    const U = 0.8 * (1 + 0.4 * Math.tanh(gusts.X / 10)) + storm * (0.8 + 0.4 * Math.tanh(gusts.X / 10));
    for (let j = 0; j < H; j++) {
      const y = j + 0.5;
      this.eddy[j] = this.eddy[j] * 0.97 + (rand() - 0.5) * 0.16;
      this.eddy[H + j] = this.eddy[H + j] * 0.97 + (rand() - 0.5) * 0.16;
      fluid.inflow[j] = U * (0.2 + 0.8 * (0.5 + 0.5 * Math.tanh((SHEAR - y) / 1.4))) * (1 + this.eddy[j]);
      fluid.inflowV[j] = storm * 0.4 * Math.tanh(gusts.s[1] / 12) * Math.exp(-(((y - SHEAR) / 2.2) ** 2)) + U * 0.35 * this.eddy[H + j];
    }
    // The leaves hold the wind back where they are thick, and shed eddies behind.
    const crowd = new Float32Array(W * H);
    for (let l = 0; l < BOUGH.leaves.length; l++) {
      const [lx, ly] = this.leafAt(l);
      const px = Math.round(lx);
      const py = Math.round(ly);
      if (px >= 0 && py >= 0 && px < W && py < H) crowd[py * W + px] = Math.min(1, crowd[py * W + px] + 0.2 * this.held[l]);
    }
    fluid.step(1, (x, y) => {
      const lift = storm * this.lorenz(x, y);
      const c = crowd[y * W + x];
      if (!c) return [0, lift];
      const [u, v] = fluid.velocity(x, y);
      return [-0.2 * c * u, lift - 0.2 * c * v];
    });
    // The gust waves travel with the mean wind; a third again of its speed in each direction, by the waves.
    for (const [k, wave] of GUST_WAVES.entries()) this.waves[k] += wave.kx * U * 0.8 + wave.wobble * 0.05;
    const wind = (x, y) => {
      const [u, v] = fluid.velocity(Math.min(W - 1, Math.max(0, x)), Math.min(H - 1, Math.max(0, y)));
      let du = 0;
      let dv = 0;
      for (const [k, wave] of GUST_WAVES.entries()) {
        const phase = wave.kx * x + wave.ky * y - this.waves[k];
        du += wave.share * Math.sin(phase);
        dv += wave.share * 0.6 * Math.cos(phase * 1.3);
      }
      // The boughs feel the gust waves in full and the steady wind only in part: what sways a tree is the gusts.
      const gust = 0.4 * (0.6 + storm);
      return [u * MEAN + gust * du, v * MEAN + gust * dv];
    };

    // The bough: small-step XPBD. Forces (gravity, and the air's drag on each piece by its speed through the air,
    // more where leaves hang), then the constraints: each segment held at its length, and each bend (a node from the
    // one two back) held by a beam's stiffness, as its radius to the fourth.
    const { nodes, radius, length, mass } = BOUGH;
    const n = nodes.length;
    const leafy = new Float64Array(n);
    for (let l = 0; l < BOUGH.leaves.length; l++) leafy[BOUGH.leaves[l].node] += this.held[l];
    const h = 1 / XPBD.substeps;
    // The air each node stands in, and how hard it pulls (per unitVector of speed through it, per unitVector mass).
    const air = new Float64Array(n * 3);
    for (let i = 0; i < n; i++) {
      if (nodes[i].pinned) continue;
      const [u, v] = wind(this.x[i], this.y[i]);
      const area = radius[i] * length[i] * 0.6 + leafy[i] * 0.5;
      air[i * 3] = u;
      air[i * 3 + 1] = v;
      air[i * 3 + 2] = (area * DRAG) / (mass[i] + leafy[i] * 0.02);
    }
    for (let sub = 0; sub < XPBD.substeps; sub++) {
      const px = this.x.slice();
      const py = this.y.slice();
      for (let i = 0; i < n; i++) {
        if (nodes[i].pinned) continue;
        // Drag by the square of the speed through the air, taken implicitly: it brings a piece towards the air's
        // speed and never past it, however light the twig.
        const [u, v, k] = [air[i * 3], air[i * 3 + 1], air[i * 3 + 2]];
        const b = h * k * Math.hypot(u - this.vx[i], v - this.vy[i]);
        this.vx[i] = (this.vx[i] + b * u) / (1 + b);
        this.vy[i] = (this.vy[i] + b * v) / (1 + b) + h * XPBD.gravity;
        this.x[i] += h * this.vx[i];
        this.y[i] += h * this.vy[i];
      }
      // Each bough's root and first length of wood, out of sight, are held fast.
      for (let i = 0; i < n; i++) {
        const p = nodes[i].parent;
        if (p < 0) continue;
        const g = nodes[p].parent;
        if (g >= 0) this.bend(g, p, i, BEND[i], (length[i] / (EI * radius[p] ** 4)) / (h * h));
        this.hold(p, i, length[i], 0);
      }
      for (let i = 0; i < n; i++) {
        if (nodes[i].pinned) continue;
        this.vx[i] = ((this.x[i] - px[i]) / h) * 0.999;
        this.vy[i] = ((this.y[i] - py[i]) / h) * 0.999;
      }
    }

    // The blossoms: each swings on its stem, a light pendulum turned by the wind across it and by gravity, and twists
    // paler side on as the wind lifts it. Gusts shed their petals; the strongest tear a blossom off. In the lulls the
    // boughs bloom again.
    for (let l = 0; l < BOUGH.leaves.length; l++) {
      const leaf = BOUGH.leaves[l];
      const [lx, ly] = this.leafAt(l);
      const [u, v] = wind(lx, ly);
      const a = this.hang[l];
      const across = -Math.sin(a) * (u - this.vx[leaf.node]) + Math.cos(a) * (v - this.vy[leaf.node]);
      this.hangV[l] = this.hangV[l] * 0.82 + 0.12 * across + 0.02 * Math.cos(a) + 0.04 * Math.sin(leaf.angle - a);
      this.hang[l] += this.hangV[l];
      const speed = Math.hypot(u, v);
      this.twist[l] = this.twist[l] * 0.85 + (rand() - 0.5) * speed * 0.6;
      // Every gust sheds petals; a blossom itself only goes in the strongest.
      if (rand() < 0.004 * speed * this.held[l]) {
        const slot = this.flying.indexOf(null);
        if (slot >= 0) this.flying[slot] = new Body({ x: lx, y: ly, vx: u * 0.3, vy: v * 0.3, theta: rand() * TAU, flip: rand() * TAU, m: 0.12, c: 0.25, I: 0.03, cTheta: 0.02, lift: 0.1, e: 0.3, open: true, color: leaf.color });
      }
      if (this.held[l] > 0.5 && speed > leaf.tear * 1.6 && rand() < 0.015 * (speed - leaf.tear * 1.6)) {
        this.held[l] = 0;
        const slot = this.flying.indexOf(null);
        if (slot >= 0) this.flying[slot] = new Body({ x: lx, y: ly, vx: u * 0.5, vy: v * 0.5, theta: rand() * TAU, flip: rand() * TAU, m: 0.25, c: 0.22, I: 0.04, cTheta: 0.02, lift: 0.08, e: 0.35, open: true, color: leaf.color });
      } else if (this.held[l] < 1 && storm < 0.35) {
        this.held[l] = Math.min(1, this.held[l] + 0.004);
      }
    }
    // Petals from trees out of sight upwind, a few even in a breeze, a flurry in the squalls.
    if (rand() < 0.04 + storm * storm * 0.25) {
      const slot = this.flying.indexOf(null);
      const y = 1 + rand() * (H - 3);
      const [u, v] = wind(0, y);
      if (slot >= 0) this.flying[slot] = new Body({ x: -1, y, vx: u, vy: v, theta: rand() * TAU, flip: rand() * TAU, m: 0.25, c: 0.22, I: 0.04, cTheta: 0.02, lift: 0.08, e: 0.35, open: true, color: BLOSSOM[Math.floor(rand() * BLOSSOM.length)] });
    }
    for (let k = 0; k < FLYING; k++) {
      const b = this.flying[k];
      if (!b) continue;
      b.step(fluid);
      b.flip += 0.2 + 0.8 * Math.abs(b.omega);
      if (b.x > W + 2 || b.x < -3 || b.age > 500) this.flying[k] = null;
    }
  }

  /**
   * XPBD: turns the joint at b so that the segment b→c meets a→b at `rest` (radians), as stiff as `compliance`
   * allows: the angle constraint C = (angle of b→c) − (angle of a→b) − rest, and its gradient for each node.
   */
  bend(a, b, c, rest, compliance) {
    const d1x = this.x[b] - this.x[a];
    const d1y = this.y[b] - this.y[a];
    const d2x = this.x[c] - this.x[b];
    const d2y = this.y[c] - this.y[b];
    const l1 = d1x * d1x + d1y * d1y || 1e-9;
    const l2 = d2x * d2x + d2y * d2y || 1e-9;
    let C = Math.atan2(d2y, d2x) - Math.atan2(d1y, d1x) - rest;
    C = ((((C + Math.PI) % TAU) + TAU) % TAU) - Math.PI;
    const ga = [-d1y / l1, d1x / l1].map((v) => v);
    const gc = [-d2y / l2, d2x / l2];
    const gb = [-gc[0] - ga[0], -gc[1] - ga[1]];
    const w = (i) => (BOUGH.nodes[i].pinned ? 0 : 1 / (BOUGH.mass[i] + 0.01));
    const [wa, wb, wc] = [w(a), w(b), w(c)];
    const sum = wa * (ga[0] ** 2 + ga[1] ** 2) + wb * (gb[0] ** 2 + gb[1] ** 2) + wc * (gc[0] ** 2 + gc[1] ** 2);
    if (sum + compliance === 0) return;
    const k = -C / (sum + compliance);
    this.x[a] += wa * ga[0] * k;
    this.y[a] += wa * ga[1] * k;
    this.x[b] += wb * gb[0] * k;
    this.y[b] += wb * gb[1] * k;
    this.x[c] += wc * gc[0] * k;
    this.y[c] += wc * gc[1] * k;
  }

  /** XPBD: moves nodes a and b towards being `rest` apart, as stiff as `compliance` (0 rigid) allows. */
  hold(a, b, rest, compliance) {
    const dx = this.x[b] - this.x[a];
    const dy = this.y[b] - this.y[a];
    const d = Math.hypot(dx, dy) || 1e-9;
    const wa = BOUGH.nodes[a].pinned ? 0 : 1 / (BOUGH.mass[a] + 0.01);
    const wb = BOUGH.nodes[b].pinned ? 0 : 1 / (BOUGH.mass[b] + 0.01);
    if (wa + wb === 0) return;
    const k = -(d - rest) / (wa + wb + compliance);
    this.x[a] -= (wa * k * dx) / d;
    this.y[a] -= (wa * k * dy) / d;
    this.x[b] += (wb * k * dx) / d;
    this.y[b] += (wb * k * dy) / d;
  }

  /**
   * Drawn in light, not paint: everything in linearRgb light (sRGB decoded), lit by a low spring sun up to the left and a
   * little behind the boughs, the blue sky above and a warm bounce from below; then a camera's response (a filmic
   * curve) and sRGB again. Bark is lit as round wood: Lambert's law on the cylinder's normal, so the sun side is warm,
   * the far side takes the sky's blue, and edges turned to the sun catch a rim. Petals are thin: lit from the front
   * they reflect, lit from behind they let the sun through, warm (translucency). Where blossoms crowd, they shade one
   * another and the wood (ambient occlusion). The brightest light blooms a little, as in a lens.
   */
  draw() {
    const frame = blank();
    const hdr = new Float32Array(W * H * 3);
    const over = (x, y, c, k) => {
      if (x < 0 || y < 0 || x >= W || y >= H || k <= 0) return;
      const i = (y * W + x) * 3;
      for (let n = 0; n < 3; n++) hdr[i + n] = hdr[i + n] * (1 - k) + c[n] * k;
    };
    // The sky: Rayleigh's blue, deeper overhead and paler to the horizon, brighter towards the sun (Mie's forward
    // scattering), whose glow spills in from the top left.
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const t = y / (H - 1);
        const base = linearRgb(t < 0.5 ? mix(SPRING_TOP, SPRING_MID, t / 0.5) : mix(SPRING_MID, SPRING_LOW, (t - 0.5) / 0.5));
        const view = unitVector([(x + 0.5 - W / 2) / SPRING_LENS, (y + 0.5 - H / 2) / SPRING_LENS, -1]);
        const cos = view[0] * SPRING_SUN[0] + view[1] * SPRING_SUN[1] + view[2] * SPRING_SUN[2];
        const mie = 0.3 * Math.exp((cos - 1) * 12) + 0.05 * Math.exp((cos - 1) * 3);
        const far = smooth(0.5 + 0.5 * Math.sin(x / 7.3 + 1.1) * Math.sin(x / 3.1 + y / 5)) * smooth((y - 5) / 9);
        const sky = base.map((c, k) => c + SPRING_SUNLIGHT[k] * mie);
        // Out of focus, the blossom of trees further off, lit as the near ones are.
        const bloom = FAR_LIN.map((c, k) => c * (SPRING_SKYLIGHT[k] * 0.9 + SPRING_SUNLIGHT[k] * 0.35));
        over(x, y, sky.map((c, k) => c * (1 - far * 0.3) + bloom[k] * far * 0.3), 1);
      }
    }
    // Where blossoms crowd: their density, spread a little, shades the wood and one another.
    const crowd = new Float32Array(W * H);
    for (let l = 0; l < BOUGH.leaves.length; l++) {
      if (this.held[l] < 0.05) continue;
      const leaf = BOUGH.leaves[l];
      const reach = leaf.stem + leaf.size * 0.5;
      const bx = this.x[leaf.node] + reach * Math.cos(this.hang[l]);
      const by = this.y[leaf.node] + reach * Math.sin(this.hang[l]);
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const x = Math.floor(bx) + dx;
          const y = Math.floor(by) + dy;
          if (x < 0 || y < 0 || x >= W || y >= H) continue;
          crowd[y * W + x] += this.held[l] * Math.exp(-(dx * dx + dy * dy) / 2.5) * 0.35;
        }
      }
    }
    const shade = (x, y) => 1 - 0.55 * Math.min(1, crowd[Math.min(H - 1, Math.max(0, y)) * W + Math.min(W - 1, Math.max(0, x))]);
    // Light falling on a surface facing `n`, of colour `albedo` (linearRgb), in shade `occ`: the sun by Lambert's law,
    // the sky from above, the bounce from below.
    const lit = (n, albedo, occ) => {
      const sun = Math.max(0, n[0] * SPRING_SUN[0] + n[1] * SPRING_SUN[1] + n[2] * SPRING_SUN[2]);
      const up = 0.5 - 0.5 * n[1];
      return albedo.map((a, k) => a * (SPRING_SUNLIGHT[k] * sun * (0.4 + 0.6 * occ) + (SPRING_SKYLIGHT[k] * up + SPRING_BOUNCE[k] * (1 - up)) * occ));
    };
    // The boughs, far to near: each segment a round length of wood, covered smoothly at its edge; the far ones fading
    // into the air between.
    const { nodes, radius } = BOUGH;
    const order = [...nodes.keys()].sort((i, j) => nodes[i].depth - nodes[j].depth);
    for (const i of order) {
      const p = nodes[i].parent;
      if (p < 0) continue;
      const air = (1 - nodes[i].depth) * 0.3;
      const [ax, ay, bx, by] = [this.x[p], this.y[p], this.x[i], this.y[i]];
      const r = Math.max(0.5, radius[i] * GIRTH);
      const len = Math.hypot(bx - ax, by - ay) || 1e-9;
      // Across the wood, in the screen: the cylinder's normal turns from this side, through facing us, to the other.
      const across = [-(by - ay) / len, (bx - ax) / len];
      const x0 = Math.max(0, Math.floor(Math.min(ax, bx) - r - 1));
      const x1 = Math.min(W - 1, Math.ceil(Math.max(ax, bx) + r + 1));
      const y0 = Math.max(0, Math.floor(Math.min(ay, by) - r - 1));
      const y1 = Math.min(H - 1, Math.ceil(Math.max(ay, by) + r + 1));
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const cx = x + 0.5;
          const cy = y + 0.5;
          const t = Math.min(1, Math.max(0, ((cx - ax) * (bx - ax) + (cy - ay) * (by - ay)) / (len * len)));
          const dx = cx - (ax + t * (bx - ax));
          const dy = cy - (ay + t * (by - ay));
          const d = Math.hypot(dx, dy);
          const cover = Math.min(1, Math.max(0, r + 0.5 - d));
          if (cover <= 0) continue;
          const s = Math.max(-0.98, Math.min(0.98, (dx * across[0] + dy * across[1]) / Math.max(r, 0.5)));
          const n = [across[0] * s, across[1] * s, Math.sqrt(1 - s * s)];
          const c = lit(n, BARK_LIN, shade(x, y));
          over(x, y, c.map((v, k) => v * (1 - air) + SPRING_HAZE[k] * air), cover);
        }
      }
    }
    // The blossoms: each a small cluster of petals along its stem, narrowing as it twists edge-on. A petal facing the
    // sun reflects it; one with the sun behind it lets it through, warm.
    const leafOrder = [...BOUGH.leaves.keys()].sort((i, j) => nodes[BOUGH.leaves[i].node].depth - nodes[BOUGH.leaves[j].node].depth);
    for (const l of leafOrder) {
      if (this.held[l] < 0.02) continue;
      const leaf = BOUGH.leaves[l];
      const a = this.hang[l];
      const [ox, oy] = [this.x[leaf.node], this.y[leaf.node]];
      const tw = this.twist[l] * 2;
      const air = (1 - nodes[leaf.node].depth) * 0.2;
      // The petal's face: towards us, turned about the stem by its twist.
      const n = unitVector([Math.sin(tw) * -Math.sin(a), Math.sin(tw) * Math.cos(a) - 0.25, Math.cos(tw)]);
      const width = 0.35 + 0.45 * Math.abs(Math.cos(tw));
      const reach = leaf.stem + leaf.size;
      for (let k = 0; k <= 8; k++) {
        const t = k / 8;
        const along = leaf.stem * 0.6 + t * (reach - leaf.stem * 0.6);
        const cx = ox + along * Math.cos(a);
        const cy = oy + along * Math.sin(a);
        const swell = Math.sin(Math.PI * t) * width;
        for (const side of [-1, 0, 1]) {
          const px = Math.floor(cx - side * swell * Math.sin(a));
          const py = Math.floor(cy + side * swell * Math.cos(a));
          const occ = shade(px, py) ** 0.5;
          const c = this.petal(leaf.color, n, occ);
          over(px, py, c.map((v, kk) => v * (1 - air) + SPRING_HAZE[kk] * air), 0.85 * Math.min(1, this.held[l]));
        }
      }
    }
    // Petals in the air, tumbling, lit as they turn; the piece's own fading out as the hub's come in.
    const w = this.handover?.w ?? 0;
    const flyer = (b, strength) => {
      if (!b || strength <= 0) return;
      const n = unitVector([Math.sin(b.flip) * Math.cos(b.theta), Math.sin(b.flip) * Math.sin(b.theta), Math.cos(b.flip)]);
      const c = this.petal(b.color, n, 1);
      const speed = Math.hypot(b.vx, b.vy);
      if (speed > 1.5) for (let t = 1; t <= Math.min(3, speed); t++) over(Math.floor(b.x - (b.vx * t) / speed), Math.floor(b.y - (b.vy * t) / speed), c, 0.5 * (1 - t / 4) * strength);
      over(Math.floor(b.x), Math.floor(b.y), c, strength);
      if (Math.abs(n[2]) > 0.5) over(Math.floor(b.x + Math.cos(b.theta)), Math.floor(b.y + Math.sin(b.theta)), c, strength * 0.8);
    };
    for (const b of this.flying) flyer(b, 1 - w);
    for (const b of this.handover?.flying ?? []) flyer(b, w);
    // A lens's bloom: the brightest light spilling a little into the pixels around it.
    const glow = new Float32Array(W * H * 3);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 3;
        const bright = Math.max(0, Math.max(hdr[i], hdr[i + 1], hdr[i + 2]) - 1.1);
        if (bright <= 0) continue;
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            const xx = x + dx;
            const yy = y + dy;
            if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
            const k = (0.12 * bright * Math.exp(-(dx * dx + dy * dy) / 2)) / Math.max(hdr[i], hdr[i + 1], hdr[i + 2]);
            for (let c = 0; c < 3; c++) glow[(yy * W + xx) * 3 + c] += hdr[i + c] * k;
          }
        }
      }
    }
    // The camera: exposure, a filmic curve (ACES, as fitted by Narkowicz) on brightness alone, so colours keep their
    // hue and saturation as they brighten, and sRGB.
    const aces = (v) => (v * (2.51 * v + 0.03)) / (v * (2.43 * v + 0.59) + 0.14);
    for (let p = 0; p < W * H; p++) {
      const rgbLin = [0, 1, 2].map((k) => (hdr[p * 3 + k] + glow[p * 3 + k]) * SPRING_EXPOSURE);
      const lum = 0.2126 * rgbLin[0] + 0.7152 * rgbLin[1] + 0.0722 * rgbLin[2];
      const scale = lum > 1e-6 ? Math.min(1, aces(lum)) / lum : 0;
      const mapped = rgbLin.map((v) => v * scale);
      const top = Math.max(1, ...mapped);
      frame.set(p % W, (p / W) | 0, mapped.map((v) => 255 * Math.max(0, v / top) ** (1 / 2.2)), 255);
    }
    return frame;
  }

  /** A petal of colour `color` facing `n`, in shade `occ`: reflecting the light on its face, letting through what is behind it. */
  petal(color, n, occ) {
    const albedo = linearRgb(color);
    const cos = n[0] * SPRING_SUN[0] + n[1] * SPRING_SUN[1] + n[2] * SPRING_SUN[2];
    const front = Math.max(0, cos);
    const through = Math.max(0, -cos) * 0.75;
    const up = 0.5 - 0.5 * n[1];
    return albedo.map((a, k) => a * (SPRING_SUNLIGHT[k] * front * (0.4 + 0.6 * occ) + (SPRING_SKYLIGHT[k] * (0.6 + 0.4 * up) + SPRING_BOUNCE[k] * (1 - up)) * occ) + a ** 0.8 * PETAL_TRANSMIT[k] * SPRING_SUNLIGHT[k] * through * (0.3 + 0.7 * occ));
  }
}
/** The parts of the scene that are steered, besides the air and Lorenz. */
const SAKURA_STATE = ["x", "y", "vx", "vy", "hang", "hangV", "twist", "held", "eddy"];
/** The angle each segment meets the one before it at, at rest: what its joint holds it to. */
const BEND = BOUGH.nodes.map((n) => {
  if (n.parent < 0 || BOUGH.nodes[n.parent].parent < 0) return 0;
  const p = BOUGH.nodes[n.parent];
  const g = BOUGH.nodes[p.parent];
  const d = Math.atan2(n.y - p.y, n.x - p.x) - Math.atan2(p.y - g.y, p.x - g.x);
  return ((((d + Math.PI) % TAU) + TAU) % TAU) - Math.PI;
});
/** The wood's stiffness in bending (px and frames): E × I over a radius to the fourth. */
const EI = 25000;
/** How hard the air pulls on the wood and leaves, by area and the square of its speed through them. */
const DRAG = 0.25;
/** How much of the steady wind the boughs feel (the gusts they feel in full). */
const MEAN = 0.2;

// ---- Pool -------------------------------------------------------------------------------------------------------
//
// Sunlight on the floor of a pool. The water's surface is a sum of travelling waves with deep water's dispersion
// (ω² = g k: the long waves run fastest), spread about the wind's direction, as in Tessendorf's ocean rendering; the
// wind is Lorenz's, which raises and calms them and sets the drift that carries them. Each ray of sunlight is bent
// where it enters the water (Snell's law, n = 1.33) by the surface's slope there, and goes on down to the floor; the
// floor is as bright as the rays crowd there (a photon map), which draws the caustics, the moving net of light. Seen
// from above through the same water, the tiles and the lane line wobble; the water tints the light with depth; and
// the sun glints off the surface where it is turned just so. The waves are phases, steered back the short way round.

const POOL = { depth: 30, photons: 4, margin: 8 };
const TILE = rgb("#7EDCF2");
const GROUT = rgb("#3E9EC4");
const LANE = rgb("#1038B8");
const WATER_TINT = [0.42, 0.88, 1];
/** The waves: each a direction and wavelength (px), its share of the height, and its phase speed from ω² = g k. */
const POOL_WAVES = (() => {
  const rand = stream(3701);
  // Short ripples crossing every way, as on a pool: curved enough to bring the light to a focus near the floor.
  return Array.from({ length: 16 }, () => {
    const length = 5 + rand() * 11;
    const k = TAU / length;
    const dir = rand() * TAU;
    return { kx: k * Math.cos(dir), ky: k * Math.sin(dir), share: (0.5 + 0.7 * rand()) / k ** 1.6, omega: Math.sqrt(0.02 * k) };
  });
})();

export class Pool {
  constructor(seed) {
    this.rand = stream(3709 + seed);
    this.box = new Box({ r: 28, state: [2, 2, 20], dt: 0.004 });
    this.phases = Float64Array.from(POOL_WAVES, () => this.rand() * TAU);
    /** How rough the water is, eased towards what the wind makes it. */
    this.rough = 0.04;
  }

  snapshot() {
    return { lorenz: this.box.s.slice(), phases: this.phases.slice(), rough: [this.rough] };
  }

  static restore(s, seed) {
    const scene = new Pool(seed);
    scene.box.s = s.lorenz.map((x) => x + (scene.rand() - 0.5) * 2);
    scene.phases = s.phases.slice();
    [scene.rough] = s.rough;
    return scene;
  }

  pull(s, w) {
    for (let i = 0; i < 3; i++) this.box.s[i] += (s.lorenz[i] - this.box.s[i]) * w;
    towardsAngles(this.phases, s.phases, w);
    this.rough += (s.rough[0] - this.rough) * w;
  }

  step() {
    const { box } = this;
    box.step();
    const [X, , Z] = box.s;
    this.rough += 0.01 * (0.03 + 0.03 * smooth((Z - 12) / 30) - this.rough);
    // Each wave runs at its own speed, and the wind's drift carries them all along with it.
    const drift = 0.08 * Math.tanh(X / 10);
    for (const [i, wave] of POOL_WAVES.entries()) this.phases[i] += wave.omega + wave.kx * drift;
  }

  /** The surface's slope at a point (dh/dx, dh/dy). */
  slope(x, y) {
    let sx = 0;
    let sy = 0;
    for (let i = 0; i < POOL_WAVES.length; i++) {
      const wave = POOL_WAVES[i];
      const a = this.rough * wave.share * Math.cos(wave.kx * x + wave.ky * y - this.phases[i]);
      sx -= a * wave.kx;
      sy -= a * wave.ky;
    }
    return [sx, sy];
  }

  draw() {
    const frame = blank();
    const { depth, photons, margin } = POOL;
    // The photon map: a ray of sunlight from every point of a fine grid over the surface, bent at the surface and
    // followed to the floor.
    const light = new Float32Array(W * H);
    const step = 1 / photons;
    // The waves' numbers, laid out flat for the loop below (it runs 45 000 times a frame): the same sums, in the same
    // order, as `slope`, so the light is the same to the last bit.
    const n = POOL_WAVES.length;
    const kx = Float64Array.from(POOL_WAVES, (w) => w.kx);
    const ky = Float64Array.from(POOL_WAVES, (w) => w.ky);
    const amp = Float64Array.from(POOL_WAVES, (w) => this.rough * w.share);
    const add = (px, py, k) => {
      if (px >= 0 && py >= 0 && px < W && py < H) light[py * W + px] += k * step * step;
    };
    for (let y = -margin; y < H + margin; y += step) {
      for (let x = -margin; x < W + margin; x += step) {
        let sx = 0;
        let sy = 0;
        for (let i = 0; i < n; i++) {
          const a = amp[i] * Math.cos(kx[i] * x + ky[i] * y - this.phases[i]);
          sx -= a * kx[i];
          sy -= a * ky[i];
        }
        // Snell's law for a ray straight down through a surface tilted by (sx, sy): small slopes, so the ray leaves
        // tilted by (1 - 1/n) of the slope, and travels `depth` to the floor.
        const fx = x + (1 - 1 / 1.33) * sx * depth;
        const fy = y + (1 - 1 / 1.33) * sy * depth;
        const ix = Math.floor(fx);
        const iy = Math.floor(fy);
        const ax = fx - ix;
        const ay = fy - iy;
        add(ix, iy, (1 - ax) * (1 - ay));
        add(ix + 1, iy, ax * (1 - ay));
        add(ix, iy + 1, (1 - ax) * ay);
        add(ix + 1, iy + 1, ax * ay);
      }
    }
    // The floor seen from above through the water: each pixel shows the floor a little to one side, by the slope.
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const acc = [0, 0, 0];
        for (const [ox, oy] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) {
          const [sx, sy] = this.slope(x + ox, y + oy);
          const fx = x + ox - sx * depth * 0.12;
          const fy = y + oy - sy * depth * 0.12;
          // Tiles 8 px square, their grout lines, and a lane line across the floor.
          const gx = Math.abs(((fx % 8) + 8) % 8 - 4);
          const gy = Math.abs(((fy % 8) + 8) % 8 - 4);
          const grout = smooth((gx - 3.55) / 0.35) + smooth((gy - 3.55) / 0.35);
          const lane = smooth(1 - Math.abs(fy - 8) / 1.6);
          const albedo = linearRgb(mix(mix(TILE, GROUT, Math.min(1, grout)), LANE, lane));
          const caustic = light[Math.min(H - 1, Math.max(0, Math.floor(fy))) * W + Math.min(W - 1, Math.max(0, Math.floor(fx)))];
          const lit = albedo.map((a, k) => a * (0.12 + 0.45 * caustic) * WATER_TINT[k]);
          // The sun's glint off the surface, where its slope turns the sunlight up to us.
          const glint = Math.exp(-((sx + 0.05) ** 2 + (sy + 0.08) ** 2) / 0.0006) * 2.5;
          for (let k = 0; k < 3; k++) acc[k] += (lit[k] + glint) / 4;
        }
        // Exposed like a camera: light compressed softly towards white, never clipped flat.
        frame.set(x, y, acc.map((v) => 255 * (1 - Math.exp(-2.4 * v)) ** (1 / 2.2)), 255);
      }
    }
    return frame;
  }
}

/** The scenes, and how each one's graph is built (GRAPH, for any setting a scene leaves out). */
export const SCENES = {
  hearth: { ...GRAPH, Scene: Hearth, variants: 8 },
  aurora: { ...GRAPH, Scene: Aurora, join: 120, min: 10 * FPS, max: 15 * FPS, variants: 7 },
  lava: { ...GRAPH, Scene: Lava, join: 200, min: 14 * FPS, max: 22 * FPS, variants: 7, warmup: 60 * FPS, window: 20 * FPS },
  sakura: { ...GRAPH, Scene: Sakura, join: 120, min: 10 * FPS, max: 16 * FPS, variants: 7, warmup: 30 * FPS },
  plasma: { ...GRAPH, Scene: Plasma, join: 100, min: 10 * FPS, max: 16 * FPS, variants: 7, warmup: 10 * FPS },
  blackhole: { ...GRAPH, Scene: BlackHole, join: 100, min: 12 * FPS, max: 18 * FPS, variants: 7, warmup: 40 * FPS },
  galaxy: { ...GRAPH, Scene: Galaxy, join: 375, min: 22 * FPS, max: 28 * FPS, variants: 7, warmup: 60 * FPS },
  rain: { ...GRAPH, Scene: Rain, join: 100, min: 10 * FPS, max: 16 * FPS, variants: 7, warmup: 60 * FPS },
  spirals: { ...GRAPH, Scene: Spirals, join: 100, min: 10 * FPS, max: 16 * FPS, variants: 7, warmup: 40 * FPS },
  coral: { ...GRAPH, Scene: Coral, join: 100, min: 10 * FPS, max: 16 * FPS, variants: 7, warmup: 60 * FPS },
  slime: { ...GRAPH, Scene: Slime, join: 100, min: 10 * FPS, max: 16 * FPS, variants: 7, warmup: 40 * FPS },
  murmuration: { ...GRAPH, Scene: Murmuration, join: 300, min: 22 * FPS, max: 30 * FPS, variants: 7, warmup: 45 * FPS },
  fireflies: { ...GRAPH, Scene: Fireflies, join: 75, min: 10 * FPS, max: 16 * FPS, variants: 7, warmup: 20 * FPS },
  storm: { ...GRAPH, Scene: Storm, join: 60, min: 10 * FPS, max: 16 * FPS, variants: 7, window: 60 * FPS, warmup: 10 * FPS },
  pool: { ...GRAPH, Scene: Pool, join: 100, min: 10 * FPS, max: 16 * FPS, variants: 7, warmup: 10 * FPS },
  undertow: { ...GRAPH, Scene: Undertow, join: 200, min: 20 * FPS, max: 30 * FPS, variants: 6, window: 60 * FPS, warmup: 15 * FPS },
};
