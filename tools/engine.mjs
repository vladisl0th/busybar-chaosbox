// The physics shared by every scene: Memento Mori's engine (tools/make-anims.mjs there), lifted as it is.
//
//   Fire       the classic heat-grid fire ("Doom fire"), and heat-to-colour
//   Box        Lorenz's convection (1963): three numbers, integrated with RK4, that drive the rolls
//   Fluid      incompressible Navier–Stokes on the screen's grid (Stam's stable fluids, vorticity confinement)
//   Body       leaves, embers, droplets: Euler–Lagrange bodies in the flow
//
// The grid is the screen, W × H; the edges are the walls of the box.

/** Seeded random numbers, so every run draws the same frames. */
function random(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rgb = (hex) => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

// ---- Fire -------------------------------------------------------------------------------------------------------
//
// The classic "Doom fire": a grid of heat, fed along its bottom row. Every step, each cell's heat rises one row,
// drifts a pixel left or right and cools a little at random, so flames lick up and flicker. The grid is the screen
// plus a few rows below it, so the feed row itself is never seen.

/** The box's width: the whole screen, 72 px, or a narrower box over just the digits that change. */
let W = 72;
const H = 16;
const BELOW = 3;
const MAX_HEAT = 36;

/** Heat to colour: black, deep red, orange, yellow, near white; cool heat is translucent so flame tips are soft. */
const STOPS = [
  [0, rgb("#000000")],
  [4, rgb("#5A0A04")],
  [10, rgb("#B3200B")],
  [17, rgb("#E8550F")],
  [24, rgb("#FF9A1F")],
  [30, rgb("#FFD24A")],
  [36, rgb("#FFF6C8")],
];
function heatColor(h) {
  for (let i = 1; i < STOPS.length; i++) {
    const [h1, c1] = STOPS[i];
    const [h0, c0] = STOPS[i - 1];
    if (h <= h1) return mix(c0, c1, (h - h0) / (h1 - h0));
  }
  return STOPS[STOPS.length - 1][1];
}
const heatAlpha = (h) => (h <= 0 ? 0 : h >= 4 ? 255 : 70 + (h - 1) * 60);

class Fire {
  constructor(rand) {
    this.rand = rand;
    this.heat = Array.from({ length: H + BELOW }, () => new Float32Array(W));
  }

  /** Sets the feed row: `feed(x)` gives the heat fed in at column x. */
  feed(fn) {
    for (let x = 0; x < W; x++) this.heat[H + BELOW - 1][x] = fn(x);
  }

  /**
   * One step, in place as in the original: going up each column, every cell's heat moves to the row above, shifted
   * by up to a pixel sideways and cooled by 0 to `cooling`. Writing in place keeps the flames whole; the columns are
   * walked left to right and right to left in turn, so the flames do not lean one way. `drift` is the chance that
   * heat moves sideways at all: low for a small, steady flame, 1 for a wild fire.
   */
  step(cooling = 1, drift = 1) {
    this.flip = !this.flip;
    for (let i = 0; i < W; i++) {
      const x = this.flip ? i : W - 1 - i;
      for (let y = 1; y < H + BELOW; y++) {
        const h = this.heat[y][x];
        const r = this.rand() < drift ? Math.floor(this.rand() * 3) : 1;
        const nx = Math.min(W - 1, Math.max(0, x - r + 1));
        this.heat[y - 1][nx] = h <= 0 ? 0 : Math.max(0, h - Math.floor(this.rand() * (cooling + 1)));
      }
    }
  }

  draw(frame) {
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const h = this.heat[y][x];
        if (h > 0) frame.set(x, y, heatColor(h), heatAlpha(h));
      }
    }
  }

  hotCells(min) {
    const out = [];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (this.heat[y][x] >= min) out.push([x, y]);
    return out;
  }
}

/** An ember: rises, drifts with the heat, cools from yellow through red to grey ash, and fades out. */
const EMBER = [rgb("#FFE082"), rgb("#FF9800"), rgb("#E64A19"), rgb("#6D6D6D")];
class Ember {
  constructor(x, y, vx, vy, life) {
    Object.assign(this, { x, y, vx, vy, life, age: 0 });
  }
  step() {
    this.x += this.vx;
    this.y += this.vy;
    this.age++;
  }
  draw(frame) {
    const t = this.age / this.life;
    if (t >= 1) return;
    const k = t * (EMBER.length - 1);
    const i = Math.min(EMBER.length - 2, Math.floor(k));
    frame.set(this.x, this.y, mix(EMBER[i], EMBER[i + 1], k - i), t < 0.6 ? 255 : 255 * (1 - (t - 0.6) / 0.4));
  }
  get alive() {
    return this.age < this.life && this.y > -1;
  }
}


const TAU = Math.PI * 2;
const easeOut = (t) => 1 - (1 - Math.min(1, Math.max(0, t))) ** 2;
const easeIn = (t) => Math.min(1, Math.max(0, t)) ** 2;

// ---- The box ----------------------------------------------------------------------------------------------------
//
// Every effect happens inside the screen, taken as a closed box 72 × 16 px: its edges are walls. Things that reach
// them stop, bounce, splash or pile up against them.
//
// Fire, wind and water are moved by Lorenz's convection (1963). Lorenz modelled a fluid layer in a box heated from
// below: a row of convection rolls, warm fluid rising on one side of each roll and cool fluid sinking on the other,
// reduced to three numbers that change in time:
//
//   dX/dt = σ (Y − X),   dY/dt = X (r − Z) − Y,   dZ/dt = X Y − β Z,     σ = 10, β = 8/3.
//
// X is how fast the rolls turn (its sign: which way), Y and Z the warm and cool pattern. The fluid moves by his stream
// function ψ = A · X · sin(k x) · sin(m y), with u = ∂ψ/∂y and v = −∂ψ/∂x, so no fluid crosses the walls. Here the box
// is the screen: k = 3π / 72 puts three rolls across it (k / m = 0.67, near the 0.71 at which rolls first form), and
// m = π / 16 one roll from floor to ceiling. r is how hard the box is heated: below 24.74 the rolls turn steadily;
// above it they surge, slacken and reverse without warning, harder the higher r goes.

const SIGMA = 10;
const BETA = 8 / 3;
/** Lorenz time per frame: a reversal of the rolls every second or so. */
const LORENZ_DT = 0.03;

class Box {
  /**
   * `rolls` across a box `width` wide; `speed` is how fast the fluid moves, in px a frame, when X is 15 (X runs up to
   * about ±20 at r = 28 and ±27 at r = 48).
   */
  constructor({ rolls = Math.max(1, Math.round(W / 24)), width = W, speed = 1, r = 28, state = [1, 1, 20], dt = LORENZ_DT }) {
    this.dt = dt;
    this.k = (rolls * Math.PI) / width;
    this.m = Math.PI / H;
    this.A = speed / (15 * this.m);
    this.r = r;
    this.s = state.slice();
  }
  d([x, y, z]) {
    return [SIGMA * (y - x), x * (this.r - z) - y, x * y - BETA * z];
  }
  /** One frame of Lorenz time, in fourth-order Runge–Kutta steps. */
  step(sub = 6) {
    const h = this.dt / sub;
    for (let i = 0; i < sub; i++) {
      const s = this.s;
      const a = this.d(s);
      const b = this.d(s.map((v, j) => v + (a[j] * h) / 2));
      const c = this.d(s.map((v, j) => v + (b[j] * h) / 2));
      const e = this.d(s.map((v, j) => v + c[j] * h));
      this.s = s.map((v, j) => v + ((a[j] + 2 * b[j] + 2 * c[j] + e[j]) * h) / 6);
    }
  }
  get X() {
    return this.s[0];
  }
  /** Fluid velocity at a pixel, in px a frame; the walls run along the screen's edges, half a pixel out. */
  velocity(x, y) {
    const xx = x + 0.5;
    const yy = y + 0.5;
    const X = this.s[0];
    return [this.A * X * Math.sin(this.k * xx) * this.m * Math.cos(this.m * yy), -this.A * X * this.k * Math.cos(this.k * xx) * Math.sin(this.m * yy)];
  }
  /** How warm the fluid is at a pixel, against the average: positive rising, negative sinking. */
  temperature(x, y) {
    const xx = x + 0.5;
    const yy = y + 0.5;
    const [, Y, Z] = this.s;
    return Y * Math.cos(this.k * xx) * Math.sin(this.m * yy) - ((Z - (this.r - 1)) * Math.sin(2 * this.m * yy)) / 2;
  }
}

/** A field over the screen, sampled between pixels; outside the box, its edge value (the walls). */
function sample(field, x, y) {
  const cx = Math.min(W - 1.001, Math.max(0, x));
  const cy = Math.min(H - 1.001, Math.max(0, y));
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const fx = cx - x0;
  const fy = cy - y0;
  const i = y0 * W + x0;
  return field[i] * (1 - fx) * (1 - fy) + field[i + 1] * fx * (1 - fy) + field[i + W] * (1 - fx) * fy + field[i + W + 1] * fx * fy;
}

/** Carries a field along a flow for `dt` frames: each pixel takes its value from where its fluid came from. */
function advect(field, velocity, dt = 1) {
  const out = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const [u, v] = velocity(x, y);
      out[y * W + x] = sample(field, x - u * dt, y - v * dt);
    }
  }
  return out;
}

/**
 * The screen shaking: impacts add to it, it dies away within a few frames. The picture moves by a pixel, the gap
 * filled from its edge, so nothing behind it shows.
 */
class Shake {
  constructor(rand) {
    this.rand = rand;
    this.energy = 0;
  }
  hit(amount) {
    this.energy = Math.min(2.5, this.energy + amount);
  }
  apply(frame) {
    const e = this.energy;
    this.energy *= 0.7;
    this.dx = 0;
    this.dy = 0;
    if (e < 0.35) return frame;
    // A pixel for a knock, two for the hardest blows.
    const reach = e > 1.6 ? 2 : 1;
    const dx = Math.round((this.rand() * 2 - 1) * Math.min(reach, e));
    const dy = this.rand() < 0.5 ? 0 : Math.round((this.rand() * 2 - 1) * Math.min(reach, e * 0.6));
    this.dx = dx;
    this.dy = dy;
    return this.shift(frame);
  }
  /** Moves a frame by the same offset as the last one shaken (for a layer drawn over it). */
  shift(frame) {
    const { dx = 0, dy = 0 } = this;
    if (dx === 0 && dy === 0) return frame;
    const out = new Frame(W, H);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const sx = Math.min(W - 1, Math.max(0, x - dx));
        const sy = Math.min(H - 1, Math.max(0, y - dy));
        out.data.set(frame.data.subarray((sy * W + sx) * 4, (sy * W + sx) * 4 + 4), (y * W + x) * 4);
      }
    }
    return out;
  }
}

// ---- Navier–Stokes ----------------------------------------------------------------------------------------------
//
// Fire, wind and water are solved with the incompressible Navier–Stokes equations on the screen's own grid, 72 × 16
// cells, one per pixel, the screen's edges the walls of the box:
//
//   ∂u/∂t + (u·∇)u = −∇p + ν ∇²u + f,     ∇·u = 0.
//
// Stam's "stable fluids" scheme: each step adds the forces f, diffuses by the viscosity ν, projects the velocity onto
// its divergence-free part (a Poisson solve for the pressure p, so no fluid is created, lost, or let through a wall),
// carries the velocity along itself (the nonlinear term), and projects again. On a grid this coarse, small swirls
// would be smeared out, so vorticity confinement (Fedkiw, Stam and Jensen) puts their spin back. The walls are slip
// walls, as in Lorenz's model: nothing crosses them, fluid may slide along them.
//
// Lorenz space: Lorenz's three equations are this same system (Navier–Stokes with buoyancy, the Boussinesq
// approximation, in a box heated from below) cut down to its three largest modes. The Lorenz state (X, Y, Z), integrated
// alongside, is the forcing: its temperature pattern T_L = Y·cos(kx)·sin(my) − Z'·sin(2my)/2 pushes the fluid up where
// warm and down where cool (f = −β·T_L, up), and X sets the gusts and the rocking. Navier–Stokes then does the rest:
// the rolls Lorenz describes, and everything his three numbers leave out.

class Fluid {
  /**
   * `tunnel`: the left and right edges are open, a wind tunnel: air comes in on the left at `inflow` (per row; and
   * `inflowV` across), and leaves freely on the right (no pressure there, the flow carrying on as it is).
   */
  constructor({ viscosity = 0.01, confinement = 0.25, iterations = 30, maxSpeed = 7, tunnel = false } = {}) {
    this.tunnel = tunnel;
    this.inflow = new Float32Array(H);
    this.inflowV = new Float32Array(H);
    this.n = (W + 2) * (H + 2);
    this.u = new Float32Array(this.n);
    this.v = new Float32Array(this.n);
    this.viscosity = viscosity;
    this.confinement = confinement;
    this.iterations = iterations;
    this.maxSpeed = maxSpeed;
  }
  ix(i, j) {
    return i + (W + 2) * j;
  }
  /**
   * Edges: b = 1 for x-velocity (reversed at the side walls), 2 for y-velocity (at floor and ceiling), 3 for pressure,
   * 0 for anything else. In a tunnel the sides are an inlet (velocity given) and an outlet (zero pressure, the flow
   * unchanged across it).
   */
  bound(b, x) {
    for (let j = 1; j <= H; j++) {
      if (this.tunnel) {
        x[this.ix(0, j)] = b === 1 ? this.inflow[j - 1] : b === 2 ? this.inflowV[j - 1] : x[this.ix(1, j)];
        x[this.ix(W + 1, j)] = b === 3 ? -x[this.ix(W, j)] : x[this.ix(W, j)];
        continue;
      }
      x[this.ix(0, j)] = b === 1 ? -x[this.ix(1, j)] : x[this.ix(1, j)];
      x[this.ix(W + 1, j)] = b === 1 ? -x[this.ix(W, j)] : x[this.ix(W, j)];
    }
    for (let i = 1; i <= W; i++) {
      x[this.ix(i, 0)] = b === 2 ? -x[this.ix(i, 1)] : x[this.ix(i, 1)];
      x[this.ix(i, H + 1)] = b === 2 ? -x[this.ix(i, H)] : x[this.ix(i, H)];
    }
    x[this.ix(0, 0)] = 0.5 * (x[this.ix(1, 0)] + x[this.ix(0, 1)]);
    x[this.ix(0, H + 1)] = 0.5 * (x[this.ix(1, H + 1)] + x[this.ix(0, H)]);
    x[this.ix(W + 1, 0)] = 0.5 * (x[this.ix(W, 0)] + x[this.ix(W + 1, 1)]);
    x[this.ix(W + 1, H + 1)] = 0.5 * (x[this.ix(W, H + 1)] + x[this.ix(W + 1, H)]);
  }
  /** Viscous diffusion, implicit: (1 − ν dt ∇²) x = x0, by Gauss–Seidel. */
  diffuse(b, x, dt) {
    const a = dt * this.viscosity;
    if (a <= 0) return;
    const x0 = x.slice();
    for (let k = 0; k < 12; k++) {
      for (let j = 1; j <= H; j++) {
        for (let i = 1; i <= W; i++) {
          const c = this.ix(i, j);
          x[c] = (x0[c] + a * (x[c - 1] + x[c + 1] + x[c - W - 2] + x[c + W + 2])) / (1 + 4 * a);
        }
      }
      this.bound(b, x);
    }
  }
  /** Semi-Lagrangian transport: each cell takes the value from where its fluid was dt ago. */
  transport(b, d, d0, dt) {
    for (let j = 1; j <= H; j++) {
      for (let i = 1; i <= W; i++) {
        const c = this.ix(i, j);
        const x = Math.min(W + 0.5, Math.max(0.5, i - dt * this.u[c]));
        const y = Math.min(H + 0.5, Math.max(0.5, j - dt * this.v[c]));
        const i0 = Math.floor(x);
        const j0 = Math.floor(y);
        const s = x - i0;
        const t = y - j0;
        d[c] =
          (1 - s) * ((1 - t) * d0[this.ix(i0, j0)] + t * d0[this.ix(i0, j0 + 1)]) +
          s * ((1 - t) * d0[this.ix(i0 + 1, j0)] + t * d0[this.ix(i0 + 1, j0 + 1)]);
      }
    }
    this.bound(b, d);
  }
  /** Pressure projection: solve ∇²p = ∇·u, subtract ∇p, leaving ∇·u = 0. */
  project() {
    const div = new Float32Array(this.n);
    const p = new Float32Array(this.n);
    for (let j = 1; j <= H; j++) {
      for (let i = 1; i <= W; i++) {
        const c = this.ix(i, j);
        div[c] = -0.5 * (this.u[c + 1] - this.u[c - 1] + this.v[c + W + 2] - this.v[c - W - 2]);
      }
    }
    this.bound(0, div);
    for (let k = 0; k < this.iterations; k++) {
      for (let j = 1; j <= H; j++) {
        for (let i = 1; i <= W; i++) {
          const c = this.ix(i, j);
          p[c] = (div[c] + p[c - 1] + p[c + 1] + p[c - W - 2] + p[c + W + 2]) / 4;
        }
      }
      this.bound(3, p);
    }
    for (let j = 1; j <= H; j++) {
      for (let i = 1; i <= W; i++) {
        const c = this.ix(i, j);
        this.u[c] -= 0.5 * (p[c + 1] - p[c - 1]);
        this.v[c] -= 0.5 * (p[c + W + 2] - p[c - W - 2]);
      }
    }
    this.bound(1, this.u);
    this.bound(2, this.v);
  }
  curl(c) {
    return 0.5 * (this.v[c + 1] - this.v[c - 1] - (this.u[c + W + 2] - this.u[c - W - 2]));
  }
  /** Vorticity confinement: a force along N × ω, N pointing up the gradient of |ω|, that keeps swirls turning. */
  confine(dt) {
    if (!this.confinement) return;
    const w = new Float32Array(this.n);
    for (let j = 1; j <= H; j++) for (let i = 1; i <= W; i++) w[this.ix(i, j)] = this.curl(this.ix(i, j));
    for (let j = 2; j < H; j++) {
      for (let i = 2; i < W; i++) {
        const c = this.ix(i, j);
        const nx = 0.5 * (Math.abs(w[c + 1]) - Math.abs(w[c - 1]));
        const ny = 0.5 * (Math.abs(w[c + W + 2]) - Math.abs(w[c - W - 2]));
        const len = Math.hypot(nx, ny) + 1e-5;
        this.u[c] += dt * this.confinement * (ny / len) * w[c];
        this.v[c] -= dt * this.confinement * (nx / len) * w[c];
      }
    }
  }
  /** One step of dt frames; `force(x, y)` gives [fx, fy] in px/frame² at a pixel (y grows downwards). */
  step(dt, force) {
    for (let j = 1; j <= H; j++) {
      for (let i = 1; i <= W; i++) {
        const c = this.ix(i, j);
        const [fx, fy] = force(i - 1, j - 1);
        this.u[c] += dt * fx;
        this.v[c] += dt * fy;
      }
    }
    this.confine(dt);
    this.diffuse(1, this.u, dt);
    this.diffuse(2, this.v, dt);
    this.project();
    const u0 = this.u.slice();
    const v0 = this.v.slice();
    this.transport(1, this.u, u0, dt);
    this.transport(2, this.v, v0, dt);
    this.project();
    // A ceiling on speed, so one wild cell cannot outrun the grid.
    for (let c = 0; c < this.n; c++) {
      const s = Math.hypot(this.u[c], this.v[c]);
      if (s > this.maxSpeed) {
        this.u[c] *= this.maxSpeed / s;
        this.v[c] *= this.maxSpeed / s;
      }
    }
  }
  /** Velocity at a pixel position (fractional), in px/frame. */
  velocity(x, y) {
    const fx = Math.min(W + 0.5, Math.max(0.5, x + 1));
    const fy = Math.min(H + 0.5, Math.max(0.5, y + 1));
    const i0 = Math.floor(fx);
    const j0 = Math.floor(fy);
    const s = fx - i0;
    const t = fy - j0;
    const at = (a) =>
      (1 - s) * ((1 - t) * a[this.ix(i0, j0)] + t * a[this.ix(i0, j0 + 1)]) + s * ((1 - t) * a[this.ix(i0 + 1, j0)] + t * a[this.ix(i0 + 1, j0 + 1)]);
    return [at(this.u), at(this.v)];
  }
  /** Spin of the fluid at a pixel (vorticity, rad/frame). */
  spin(x, y) {
    const i = Math.min(W, Math.max(1, Math.round(x) + 1));
    const j = Math.min(H, Math.max(1, Math.round(y) + 1));
    return this.curl(this.ix(i, j));
  }
  /** Sets the velocity in a pixel (an inlet, a drain). */
  set(x, y, u, v) {
    const c = this.ix(x + 1, y + 1);
    this.u[c] = u;
    this.v[c] = v;
  }
  /** Carries a pixel field (W × H) along the flow for dt frames. */
  carry(field, dt = 1, extra) {
    return advect(field, extra ? (x, y) => { const [u, v] = this.velocity(x, y); const [a, b] = extra(x, y); return [u + a, v + b]; } : (x, y) => this.velocity(x, y), dt);
  }
}

// ---- Euler–Lagrange ---------------------------------------------------------------------------------------------
//
// Leaves, twigs, pebbles, bubbles, droplets and embers are bodies with coordinates q = (x, y, θ) and the Lagrangian
//
//   L = ½ (m + m_a) (ẋ² + ẏ²) + ½ I θ̇² − (m − m_f) g h,
//
// m their mass, m_a the added mass of fluid they drag along (half the displaced mass, for a bubble), m_f the mass of
// fluid displaced (buoyancy), h their height. The fluid acts through Rayleigh's dissipation function
//
//   D = ½ c |q̇_xy − u|² + ½ c_θ (θ̇ − ω/2)²,
//
// u the fluid's velocity and ω its vorticity where the body is, and, on a leaf, a lift force across the relative wind.
// The Euler–Lagrange equations d/dt ∂L/∂q̇ − ∂L/∂q = −∂D/∂q̇ + Q give, with y downwards,
//
//   (m + m_a) ẍ = −c (ẋ − u) + Q_x,   (m + m_a) ÿ = −c (ẏ − v) + (m − m_f) g + Q_y,   I θ̈ = −c_θ (θ̇ − ω/2),
//
// integrated with semi-implicit Euler steps. Walls stop bodies with a coefficient of restitution.

const GRAVITY = 0.06; // px/frame²

class Body {
  constructor(o) {
    Object.assign(this, { vx: 0, vy: 0, theta: 0, omega: 0, m: 1, ma: 0, mf: 0, c: 0.3, I: 0.2, cTheta: 0.1, lift: 0, e: 0.4, age: 0 }, o);
  }
  /** One frame through `fluid`; returns the speed of any impact with a wall (0 if none). */
  step(fluid) {
    const [u, v] = fluid.velocity(this.x, this.y);
    const w = fluid.spin(this.x, this.y);
    const M = this.m + this.ma;
    let qx = 0;
    let qy = 0;
    if (this.lift) {
      // Lift on a flat plate: across the relative wind, strongest at 45° of attack: it flutters and tumbles.
      const rx = u - this.vx;
      const ry = v - this.vy;
      const rs = Math.hypot(rx, ry);
      if (rs > 1e-3) {
        const attack = Math.atan2(ry, rx) - this.theta;
        const k = this.lift * rs * Math.sin(2 * attack);
        qx = -ry * k;
        qy = rx * k;
      }
    }
    this.vx += (-this.c * (this.vx - u) + qx) / M;
    this.vy += (-this.c * (this.vy - v) + (this.m - this.mf) * GRAVITY + qy) / M;
    this.omega += (-this.cTheta * (this.omega - w / 2)) / this.I;
    this.x += this.vx;
    this.y += this.vy;
    this.theta += this.omega;
    this.age++;
    let impact = 0;
    if (!this.open && (this.x < 0 || this.x > W - 1)) {
      impact = Math.max(impact, Math.abs(this.vx));
      this.x = Math.min(W - 1, Math.max(0, this.x));
      this.vx = -this.vx * this.e;
    }
    if (this.y < 0 || this.y > H - 1) {
      impact = Math.max(impact, Math.abs(this.vy));
      this.y = Math.min(H - 1, Math.max(0, this.y));
      this.vy = -this.vy * this.e;
    }
    return impact;
  }
}

/** The Lorenz forcing on a fluid at a pixel: buoyancy from Lorenz's temperature, scaled by `beta`, as [fx, fy]. */
const lorenzBuoyancy = (box, beta) => (x, y) => -beta * box.temperature(x, y);

/** A variant's Lorenz starting point: the base state nudged by its seed, so each variant follows its own trajectory. */
function nudged(state, seed) {
  const r = random(seed * 7919 + 13);
  return state.map((v) => v + (r() - 0.5) * 3);
}

export { random, rgb, mix, W, H, BELOW, MAX_HEAT, heatColor, heatAlpha, Fire, EMBER, Ember, TAU, easeOut, easeIn,
  SIGMA, BETA, LORENZ_DT, Box, sample, advect, Shake, Fluid, GRAVITY, Body, lorenzBuoyancy, nudged };
