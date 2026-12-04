// ---- Black hole -------------------------------------------------------------------------------------------------
//
// A black hole and its accretion disc, seen from just above the disc's plane. Every ray of light on the screen is
// traced back through Schwarzschild's curved spacetime (Einstein, 1915; Schwarzschild, 1916), as the null geodesic it
// is, so the picture is what the hole does to light: the far side of the disc is bent up over the top of the hole and
// under it, rays that skim the photon sphere wrap round it into a thin bright ring, those that cross the horizon
// never return (the shadow), and the stars behind are lensed. The light each ray brings from the disc is shifted, as
// the gas sending it moves: its orbit, at nearly half the speed of light, beams the side coming towards us bright and
// blue and leaves the side going away dim and red (Doppler beaming, g⁴), and climbing out of the hole's well reddens
// it more (gravitational redshift). The disc glows as Novikov–Thorne's thin disc does: hottest just outside the
// innermost stable orbit, at three Schwarzschild radii, inside which the gas falls in and no longer shines.
//
// The disc's gas turns as Kepler's law has it, the inner orbits fastest, so every clump of it is drawn out into a
// trailing spiral arc and wound tighter, drifting inwards as it goes. The turbulence that makes accretion discs
// accrete (the magnetorotational instability) stirs up clumps as fast as Lorenz's convection makes it, and each time
// the convection flips its roll a flare goes up near the innermost orbit, as the hot spots seen circling Sagittarius
// A* do. Steered back to the hub, the gas is pulled.
//
// The camera is still, so each ray is traced once, when the scene is first made: where on the disc it lands, how its
// light is shifted, or which star it sees.

import { blank, smooth, stream } from "../common.mjs";
import { Box, H, TAU, W } from "../engine.mjs";

/** Lengths are in Schwarzschild radii. The disc runs from the innermost stable orbit out to ROUT. */
const RIN = 3;
const ROUT = 22;
/** The camera: how far away, how high above the disc's plane (radians), and how wide a pixel is at the hole. */
const DISTANCE = 60;
const ELEVATION = 0.1;
const PIXEL = 0.62;
/** Rays a pixel, SUB × SUB, so that the photon ring and the lensed arcs, thinner than a pixel, still show. */
const SUB = 4;
/** The gas, on a polar grid: rings spaced evenly in log radius, cells round each. */
const NR = 48;
const NPHI = 256;
const DLN = Math.log(ROUT / RIN) / (NR - 1);
const DPHI = TAU / NPHI;
/** Frames an orbit at the innermost stable orbit takes; Kepler's law sets the rest. */
const INNER_ORBIT = 110;
const OMEGA = Array.from({ length: NR }, (_, i) => {
  const r = RIN * Math.exp(i * DLN);
  return (Math.sqrt(0.5 / r ** 3) / Math.sqrt(0.5 / RIN ** 3)) * (TAU / INNER_ORBIT);
});
/** How fast the gas drifts in (log radius a frame), and how long a clump lasts before the disc evens it out (frames). */
const INFLOW = 0.0012;
const SETTLE = 260;
/** The disc's hottest colour temperature (kelvin), just outside the innermost orbit, seen at rest. */
const HOTTEST = 4600;
const EXPOSURE = 0.75;
/** Its colours a little richer than a camera's: the LEDs' white washes out a warm glow. */
const RICHER = 1.5;

/** A blackbody's colour at `t` kelvin (Tanner Helland's fit), in linear light, scaled to unit luminance. */
function blackbody(t) {
  const k = t / 100;
  const r = k <= 66 ? 255 : 329.7 * (k - 60) ** -0.1332;
  const g = k <= 66 ? 99.47 * Math.log(k) - 161.1 : 288.1 * (k - 60) ** -0.0755;
  const b = k >= 66 ? 255 : k <= 19 ? 0 : 138.5 * Math.log(k - 10) - 305;
  const lin = [r, g, b].map((c) => (Math.min(255, Math.max(0, c)) / 255) ** 2.2);
  const lum = 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
  return lin.map((c) => Math.max(0, 1 + (c / Math.max(1e-6, lum) - 1) * RICHER));
}
/** Blackbody colours from 0 to 30 000 K, every 100 K. */
const COLOURS = Array.from({ length: 301 }, (_, i) => blackbody(Math.max(800, i * 100)));
const colourAt = (t) => COLOURS[Math.min(300, Math.max(0, Math.round(t / 100)))];

/** The disc's glow at radius r (Novikov–Thorne's, far from the hole: r⁻³(1 − √(rin/r))), 1 at its brightest. */
const glowAt = (r) => (r ** -3 * (1 - Math.sqrt(RIN / r))) / ((49 / 36) * RIN) ** -3 / (1 - Math.sqrt(36 / 49)) * smooth((ROUT - r) / 6);

/**
 * Traces one ray back from the camera along its null geodesic. In Schwarzschild's spacetime a ray keeps to a plane
 * through the hole, and its path is the straight line's bent by an acceleration −(3/2) h² x / r⁵ (rs = 1, h = |x × v|,
 * conserved): exact for the path, integrated by fourth-order Runge–Kutta, finer near the hole. It stops on the disc
 * (front or back), at the horizon, or far away.
 */
function trace(origin, dir) {
  let x = origin.slice();
  let v = dir.slice();
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const h = cross(x, v);
  const h2 = h[0] ** 2 + h[1] ** 2 + h[2] ** 2;
  const acc = (p) => {
    const r2 = p[0] ** 2 + p[1] ** 2 + p[2] ** 2;
    const f = (-1.5 * h2) / r2 ** 2.5;
    return [p[0] * f, p[1] * f, p[2] * f];
  };
  for (let n = 0; n < 20000; n++) {
    const r = Math.hypot(...x);
    if (r < 1.0005) return { kind: "hole" };
    if (r > DISTANCE * 1.5 && x[0] * v[0] + x[1] * v[1] + x[2] * v[2] > 0) {
      const s = Math.hypot(...v);
      return { kind: "sky", dir: v.map((c) => c / s) };
    }
    const dt = Math.min(1.5, 0.03 * r * Math.max(1, (r - 1) * 0.6));
    // RK4 on (x, v).
    const a1 = acc(x);
    const x2 = x.map((c, i) => c + (v[i] * dt) / 2);
    const v2 = v.map((c, i) => c + (a1[i] * dt) / 2);
    const a2 = acc(x2);
    const x3 = x.map((c, i) => c + (v2[i] * dt) / 2);
    const v3 = v.map((c, i) => c + (a2[i] * dt) / 2);
    const a3 = acc(x3);
    const x4 = x.map((c, i) => c + v3[i] * dt);
    const v4 = v.map((c, i) => c + a3[i] * dt);
    const a4 = acc(x4);
    const nx = x.map((c, i) => c + ((v[i] + 2 * v2[i] + 2 * v3[i] + v4[i]) * dt) / 6);
    const nv = v.map((c, i) => c + ((a1[i] + 2 * a2[i] + 2 * a3[i] + a4[i]) * dt) / 6);
    // Through the disc's plane: where, and is there disc there?
    if ((x[2] > 0) !== (nx[2] > 0)) {
      const f = x[2] / (x[2] - nx[2]);
      const px = x[0] + (nx[0] - x[0]) * f;
      const py = x[1] + (nx[1] - x[1]) * f;
      const pr = Math.hypot(px, py);
      if (pr >= RIN && pr <= ROUT) return { kind: "disc", r: pr, phi: (Math.atan2(py, px) + TAU) % TAU };
    }
    x = nx;
    v = nv;
  }
  return { kind: "hole" };
}

/** What each of the screen's rays sees, traced once: built the first time a black hole is made. */
let RAYS = null;
function rays() {
  if (RAYS) return RAYS;
  const n = W * H * SUB * SUB;
  const ring = new Float32Array(n).fill(-1);
  const round = new Float32Array(n);
  const bright = new Float32Array(n);
  const heat = new Float32Array(n);
  const sky = new Float32Array(n);
  const camera = [0, -DISTANCE * Math.cos(ELEVATION), DISTANCE * Math.sin(ELEVATION)];
  const forward = [0, Math.cos(ELEVATION), -Math.sin(ELEVATION)];
  const right = [1, 0, 0];
  const up = [0, Math.sin(ELEVATION), Math.cos(ELEVATION)];
  // The stars behind, the same in every run of a build.
  const rand = stream(5601);
  const stars = Array.from({ length: 500 }, () => {
    const z = rand() * 2 - 1;
    const a = rand() * TAU;
    const s = Math.sqrt(1 - z * z);
    return { d: [s * Math.cos(a), s * Math.sin(a), z], k: rand() ** 3 };
  });
  const starSize = ((PIXEL / DISTANCE) * 0.6) ** 2;
  for (let y = 0; y < H * SUB; y++) {
    for (let x = 0; x < W * SUB; x++) {
      const i = y * W * SUB + x;
      const sx = ((x + 0.5) / SUB - W / 2) * PIXEL;
      // Aimed a little below the hole, so the arc under it shows.
      const sy = (H / 2 + 0.6 - (y + 0.5) / SUB) * PIXEL;
      let dir = [0, 1, 2].map((k) => forward[k] * DISTANCE + right[k] * sx + up[k] * sy);
      const len = Math.hypot(...dir);
      dir = dir.map((c) => c / len);
      const hit = trace(camera, dir);
      if (hit.kind === "disc") {
        // The light's shift, g = E seen / E sent: the gas on its circular orbit, Ω = √(M/r³), against the ray's
        // angular momentum about the disc's axis (conserved, and the photon's is the traced ray's reversed).
        const lz = -(camera[0] * dir[1] - camera[1] * dir[0]);
        const omega = Math.sqrt(0.5 / hit.r ** 3);
        const g = Math.sqrt(1 - 1.5 / hit.r) / (1 - omega * lz);
        ring[i] = Math.log(hit.r / RIN) / DLN;
        round[i] = hit.phi / DPHI;
        bright[i] = glowAt(hit.r) * g ** 4;
        heat[i] = HOTTEST * Math.max(0, glowAt(hit.r)) ** 0.25 * g;
      } else if (hit.kind === "sky") {
        let light = 0;
        for (const s of stars) {
          const d = (hit.dir[0] - s.d[0]) ** 2 + (hit.dir[1] - s.d[1]) ** 2 + (hit.dir[2] - s.d[2]) ** 2;
          if (d < starSize * 9) light += s.k * Math.exp(-d / starSize);
        }
        sky[i] = light * 0.35;
      }
    }
  }
  RAYS = { ring, round, bright, heat, sky };
  return RAYS;
}

export class BlackHole {
  constructor(seed) {
    this.rand = stream(5611 + seed);
    const place = stream(5603);
    this.box = new Box({ r: 28, state: [-3, -2, 22], dt: 0.004 });
    this.lobe = -1;
    // The gas: a little lumpy from the start.
    this.gas = Float32Array.from({ length: NR * NPHI }, () => 0.3 + place() * 0.2);
    for (let n = 0; n < 60; n++) this.clump(place, 0.8 + place() * 1.6);
  }

  snapshot() {
    return { lorenz: this.box.s.slice(), gas: this.gas.slice(), lobe: this.lobe };
  }

  static restore(s, seed) {
    const scene = new BlackHole(seed);
    scene.box.s = s.lorenz.map((x) => x + (scene.rand() - 0.5) * 3);
    scene.gas = s.gas.slice();
    scene.lobe = Math.sign(scene.box.s[0]) || 1;
    return scene;
  }

  pull(s, w) {
    for (let i = 0; i < 3; i++) this.box.s[i] += (s.lorenz[i] - this.box.s[i]) * w;
    for (let i = 0; i < this.gas.length; i++) this.gas[i] += (s.gas[i] - this.gas[i]) * w;
    // The pull itself flares nothing: only the convection's own flips do.
    this.lobe = Math.sign(this.box.s[0]) || 1;
  }

  /** A clump of gas stirred up somewhere on the disc (or, `near`, close to the innermost orbit), as bright as `amount`. */
  clump(rand, amount, near = false) {
    const at = near ? rand() * 0.18 * (NR - 1) : rand() ** 1.6 * (NR - 1);
    const phi = rand() * NPHI;
    const r = RIN * Math.exp(at * DLN);
    // Round-ish: about a Schwarzschild radius across, wider out where the disc is.
    const across = (0.35 + r * 0.08) / (r * DLN);
    const along = (0.5 + r * 0.1) / (r * DPHI);
    for (let i = Math.max(0, Math.floor(at - 3 * across)); i <= Math.min(NR - 1, Math.ceil(at + 3 * across)); i++) {
      for (let dj = -Math.ceil(3 * along); dj <= Math.ceil(3 * along); dj++) {
        const j = (((Math.round(phi) + dj) % NPHI) + NPHI) % NPHI;
        this.gas[i * NPHI + j] += amount * Math.exp(-(((i - at) / across) ** 2) - ((Math.round(phi) + dj - phi) / along) ** 2);
      }
    }
  }

  step() {
    const { rand } = this;
    this.box.step();
    const [X, , Z] = this.box.s;
    const stir = smooth((Z - 12) / 26);
    // The convection flipping its roll: a flare near the innermost orbit.
    if ((Math.sign(X) || 1) !== this.lobe) {
      this.lobe = Math.sign(X) || 1;
      this.clump(rand, 4 + rand() * 3, true);
    }
    // Turbulence stirring up clumps.
    if (rand() < 0.4 + 1.2 * stir) this.clump(rand, 0.8 + rand() * 1.6);
    // Kepler's shear: each ring turned by its own orbit (Catmull–Rom round the ring, so clumps stay sharp), the gas
    // drifting in a little from the ring outside, and settling towards the disc's mean.
    const level = 0.3 + 0.25 * stir;
    const next = new Float32Array(NR * NPHI);
    const drift = INFLOW / DLN;
    const turned = (i, j0) => {
      const t = j0 - Math.floor(j0);
      const base = Math.floor(j0);
      const row = i * NPHI;
      const p = (k) => this.gas[row + ((((base + k) % NPHI) + NPHI) % NPHI)];
      const [a, b, c, d] = [p(-1), p(0), p(1), p(2)];
      return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
    };
    for (let i = 0; i < NR; i++) {
      const shift = OMEGA[i] / DPHI;
      for (let j = 0; j < NPHI; j++) {
        const here = turned(i, j - shift);
        const outside = i + 1 < NR ? turned(i + 1, j - OMEGA[i + 1] / DPHI) : level;
        const g = here + (outside - here) * drift;
        next[i * NPHI + j] = Math.max(0.05, g + (level - g) / SETTLE);
      }
    }
    this.gas = next;
  }

  draw() {
    const frame = blank();
    const { ring, round, bright, heat, sky } = rays();
    const gas = this.gas;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const acc = [0, 0, 0];
        for (let sy = 0; sy < SUB; sy++) {
          for (let sx = 0; sx < SUB; sx++) {
            const i = (y * SUB + sy) * W * SUB + x * SUB + sx;
            if (ring[i] >= 0) {
              // The gas where this ray lands on the disc.
              const ri = Math.min(NR - 1.001, ring[i]);
              const r0 = Math.floor(ri);
              const fr = ri - r0;
              const j0 = Math.floor(round[i]);
              const fj = round[i] - j0;
              const j1 = (j0 + 1) % NPHI;
              const a = gas[r0 * NPHI + j0] * (1 - fj) + gas[r0 * NPHI + j1] * fj;
              const b = gas[(r0 + 1) * NPHI + j0] * (1 - fj) + gas[(r0 + 1) * NPHI + j1] * fj;
              const density = a + (b - a) * fr;
              // Denser gas shines more, and a little hotter.
              const c = colourAt(heat[i] * density ** 0.12);
              const light = bright[i] * density ** 1.4;
              for (let k = 0; k < 3; k++) acc[k] += c[k] * light;
            } else if (sky[i] > 0) {
              for (let k = 0; k < 3; k++) acc[k] += sky[i] * (k === 2 ? 1.1 : 1);
            }
          }
        }
        // Exposed like a camera: light compressed softly towards white, never clipped flat.
        frame.set(x, y, acc.map((v) => 255 * (1 - Math.exp((-EXPOSURE * v) / (SUB * SUB))) ** (1 / 2.2)), 255);
      }
    }
    return frame;
  }
}
