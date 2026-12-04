// ---- Murmuration ------------------------------------------------------------------------------------------------
//
// Starlings at dusk over a reed bed, seen from the ground, as a watcher sees a murmuration: a cloud of birds that
// stretches, folds and pours across the sky. The flock is three-dimensional, as Hemelrijk and Hildenbrandt's
// StarDisplay model has it: each bird heeds its seven nearest neighbours however far they are (Ballerini et al.,
// 2008: topological, not metric), keeping clear of the nearest, flying as they fly and closing on them; it flies at a
// starling's speed, and it turns as a bird does, by banking, its lift tipped into the turn; and the roost below draws
// the flock round and round above it. Seen from the ground, the flock's shape is its sheets turned towards you or
// edge-on: each bird darkens the sky by the wing it shows you, so a sheet turning edge-on goes dark.
//
// A peregrine attacks when Lorenz's convection flips its roll. Birds near it escape in a zig-zag, banking hard one way
// and the other; their neighbours, seeing them, do the same a moment later, and so on through the flock: a dark band
// of banking birds runs through it, as the agitation waves filmed over Rome do (Procaccini et al., 2011; Hemelrijk et
// al., 2015, show the banking alone makes them). The watcher turns and zooms to keep the flock in view, as anyone
// filming one does. Birds are all alike: steered back to the hub, each is paired with the nearest of the hub's
// (closest pairs first), so each only moves a little way, and the watcher turns the short way round.

import { blank, smooth, stream, towardsAngles } from "../common.mjs";
import { Box, H, TAU, W, mix, rgb } from "../engine.mjs";

const BIRDS = 1500;
const NEIGHBOURS = 7;
/** Seconds a frame, and the steps a frame is taken in. */
const DT = 1 / 25;
const SUB = 2;
/** A starling's cruising speed (m/s), and gravity. */
const SPEED = 10;
const G = 9.81;
/** How hard a bird keeps clear of a neighbour nearer than CLEAR (m), flies as its neighbours do, and closes on them. */
const CLEAR = 1.1;
const SEPARATION = 14;
const ALIGNMENT = 3;
const COHESION = 0.9;
/** The roost: the flock is drawn back over it once beyond ROAM (m), and holds to about ALTITUDE (m) above the ground. */
const ROAM = 60;
const ALTITUDE = 38;
/** How hard a bird on the flock's edge is drawn in towards its middle (StarDisplay's birds keep to the middle). */
const CENTRE = 0.04;
/** And how much it flies as the flock does as a whole, so parted flocks don't circle each other but rejoin. */
const TOGETHER = 0.35;
/** How far a bird banks at most, and how fast it rolls into a bank. */
const MAX_BANK = 1.2;
const ROLL = 7;
/** An escape: how near the falcon sets one off (m), how long it lasts and how often it zig-zags (s), how long until a
 * bird escapes again, and how long after seeing a neighbour escape a bird copies it. */
const FRIGHT = 16;
const ESCAPE = 0.5;
const ZIG = 0.25;
const REST = 2.2;
const REACT = 0.12;
/** How long a falcon's hunt lasts (s), from coming in to gone. */
const HUNT = 7;
/** The watcher: where they stand (m), and how much of the screen the flock fills. */
const WATCHER = [-160, 0, 1.6];
const FILL = 0.8;
/** How dark a bird is: its wing's area (m²), and how much each counts for (far fewer birds than a real murmuration). */
const WING = 0.04;
const PRESENCE = 11;
const SKY = [
  [-0.02, rgb("#FFC07A")],
  [0.06, rgb("#FF9058")],
  [0.16, rgb("#E0607A")],
  [0.3, rgb("#8A4A90")],
  [0.5, rgb("#3A2A6A")],
  [0.8, rgb("#1A1640")],
];
const BIRD = rgb("#0C0812");
const LAND = rgb("#0A0610");
/** The sun's glow, set below the horizon at this bearing (radians from the watcher's first view). */
const SUN_BEARING = 0.5;

function sky(elevation, bearing) {
  let c = SKY[0][1];
  for (let i = 1; i < SKY.length; i++) {
    if (elevation <= SKY[i][0]) {
      c = mix(SKY[i - 1][1], SKY[i][1], smooth((elevation - SKY[i - 1][0]) / (SKY[i][0] - SKY[i - 1][0])));
      break;
    }
    c = SKY[i][1];
  }
  const away = Math.abs(((((bearing - SUN_BEARING + Math.PI) % TAU) + TAU) % TAU) - Math.PI);
  const glow = Math.exp(-away * away * 3) * Math.exp(-Math.max(0, elevation) * 9);
  return mix(c, rgb("#FFD9A0"), glow * 0.55);
}

/** The skyline (the elevation, radians, of the trees and reeds at each bearing), the same in every run of a build. */
const SKYLINE = (() => {
  const rand = stream(4501);
  const bumps = Array.from({ length: 9 }, () => ({ k: 1 + Math.floor(rand() * 9), p: rand() * TAU, a: 0.002 + rand() * 0.006 }));
  return (bearing) => 0.008 + bumps.reduce((sum, b) => sum + b.a * (1 + Math.sin(b.k * bearing + b.p)), 0);
})();

export class Murmuration {
  constructor(seed) {
    this.rand = stream(4511 + seed);
    const place = stream(4503);
    this.box = new Box({ r: 28, state: [2, 1, 22], dt: 0.006 });
    this.lobe = 1;
    // The flock, a cloud above the roost, all flying the same way.
    this.p = new Float64Array(BIRDS * 3);
    this.v = new Float64Array(BIRDS * 3);
    for (let i = 0; i < BIRDS; i++) {
      this.p.set([(place() - 0.5) * 16, (place() - 0.5) * 30, ALTITUDE + (place() - 0.5) * 8], i * 3);
      this.v.set([(place() - 0.5) * 1, SPEED, (place() - 0.5) * 0.5], i * 3);
    }
    /** Each bird's bank (radians), how long it has been escaping (s; negative: resting after one, 0: not). */
    this.bank = new Float64Array(BIRDS);
    this.escape = new Float64Array(BIRDS);
    /** The falcon: where, how fast, and how long it has been in the air (s; 0 when it is not). */
    this.falcon = new Float64Array(7);
    /** The watcher's view: bearing and elevation of its middle (radians), and its focal length (px a radian). */
    this.view = Float64Array.from([0, 0.35, 60]);
    this.aim();
  }

  /** No falcon is sent in a piece's last stretch, so it has gone before the piece is steered back. */
  plan(length, join) {
    this.end = length - join - Math.ceil(HUNT / DT);
    this.frames = 0;
  }

  snapshot() {
    return { lorenz: this.box.s.slice(), lobe: this.lobe, p: this.p.slice(), v: this.v.slice(), bank: this.bank.slice(), escape: this.escape.slice(), falcon: this.falcon.slice(), view: this.view.slice() };
  }

  static restore(s, seed) {
    const scene = new Murmuration(seed);
    scene.box.s = s.lorenz.map((x) => x + (scene.rand() - 0.5) * 2);
    for (const key of ["p", "v", "bank", "escape", "falcon", "view"]) scene[key] = s[key].slice();
    scene.lobe = Math.sign(scene.box.s[0]) || 1;
    return scene;
  }

  pull(s, w) {
    // The first time, pair each bird with one of the hub's, closest pairs first.
    if (!this.paired) {
      this.paired = true;
      const pairs = [];
      for (let i = 0; i < BIRDS; i++) {
        for (let j = 0; j < BIRDS; j++) {
          const d = (this.p[j * 3] - s.p[i * 3]) ** 2 + (this.p[j * 3 + 1] - s.p[i * 3 + 1]) ** 2 + (this.p[j * 3 + 2] - s.p[i * 3 + 2]) ** 2;
          if (d < 400) pairs.push([d, i, j]);
        }
      }
      pairs.sort((a, b) => a[0] - b[0]);
      const take = new Int32Array(BIRDS).fill(-1);
      const used = new Uint8Array(BIRDS);
      for (const [, i, j] of pairs) {
        if (take[i] >= 0 || used[j]) continue;
        take[i] = j;
        used[j] = 1;
      }
      // Any left over (none near enough) take whichever birds are left.
      let next = 0;
      for (let i = 0; i < BIRDS; i++) {
        if (take[i] >= 0) continue;
        while (used[next]) next++;
        take[i] = next;
        used[next] = 1;
      }
      const reorder = (a, n) => Float64Array.from({ length: BIRDS * n }, (_, k) => a[take[Math.floor(k / n)] * n + (k % n)]);
      this.p = reorder(this.p, 3);
      this.v = reorder(this.v, 3);
      this.bank = reorder(this.bank, 1);
      this.escape = reorder(this.escape, 1);
    }
    for (let i = 0; i < 3; i++) this.box.s[i] += (s.lorenz[i] - this.box.s[i]) * w;
    for (const key of ["p", "v", "bank", "escape", "falcon"]) for (let i = 0; i < this[key].length; i++) this[key][i] += (s[key][i] - this[key][i]) * w;
    towardsAngles(this.view.subarray(0, 1), s.view.subarray(0, 1), w);
    for (let i = 1; i < 3; i++) this.view[i] += (s.view[i] - this.view[i]) * w;
    // The pull itself sends no falcon: only the convection's own flips do.
    this.lobe = Math.sign(this.box.s[0]) || 1;
  }

  /**
   * The seven nearest of each bird, found through a grid of cells: shells of cells outwards from a bird's own until
   * seven are found within the shell's reach. Each cell lists its birds in order, and the shells are walked in order,
   * so ties fall as they always have.
   */
  neighbours() {
    const { p } = this;
    const CELL = 3;
    // The grid over the flock: each bird's cell, then the cells' birds in one list (a counting sort), in bird order.
    const cx = new Int32Array(BIRDS);
    const cy = new Int32Array(BIRDS);
    const cz = new Int32Array(BIRDS);
    let [x0, y0, z0, x1, y1, z1] = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (let i = 0; i < BIRDS; i++) {
      cx[i] = Math.floor(p[i * 3] / CELL);
      cy[i] = Math.floor(p[i * 3 + 1] / CELL);
      cz[i] = Math.floor(p[i * 3 + 2] / CELL);
      x0 = Math.min(x0, cx[i]);
      y0 = Math.min(y0, cy[i]);
      z0 = Math.min(z0, cz[i]);
      x1 = Math.max(x1, cx[i]);
      y1 = Math.max(y1, cy[i]);
      z1 = Math.max(z1, cz[i]);
    }
    const [nx, ny, nz] = [x1 - x0 + 1, y1 - y0 + 1, z1 - z0 + 1];
    const cellOf = (x, y, z) => (x < x0 || y < y0 || z < z0 || x > x1 || y > y1 || z > z1 ? -1 : ((x - x0) * ny + (y - y0)) * nz + (z - z0));
    const start = new Int32Array(nx * ny * nz + 1);
    for (let i = 0; i < BIRDS; i++) start[cellOf(cx[i], cy[i], cz[i]) + 1]++;
    for (let c = 0; c < nx * ny * nz; c++) start[c + 1] += start[c];
    const fill = start.slice(0, nx * ny * nz);
    const order = new Int32Array(BIRDS);
    for (let i = 0; i < BIRDS; i++) order[fill[cellOf(cx[i], cy[i], cz[i])]++] = i;
    const near = new Int32Array(BIRDS * NEIGHBOURS);
    const nearD = new Float64Array(NEIGHBOURS);
    const found = new Int32Array(NEIGHBOURS);
    for (let i = 0; i < BIRDS; i++) {
      const [x, y, z] = [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]];
      const visit = (cell) => {
        if (cell < 0) return;
        for (let o = start[cell]; o < start[cell + 1]; o++) {
          const j = order[o];
          if (j === i) continue;
          const d = (p[j * 3] - x) ** 2 + (p[j * 3 + 1] - y) ** 2 + (p[j * 3 + 2] - z) ** 2;
          if (d >= nearD[NEIGHBOURS - 1]) continue;
          let k = NEIGHBOURS - 1;
          while (k > 0 && nearD[k - 1] > d) {
            nearD[k] = nearD[k - 1];
            found[k] = found[k - 1];
            k--;
          }
          nearD[k] = d;
          found[k] = j;
        }
      };
      nearD.fill(Infinity);
      for (let reach = 1; reach <= 12; reach++) {
        // The shell `reach` cells out (the whole cube at the first): every cell of it, in order of dx, dy, dz.
        for (let dx = -reach; dx <= reach; dx++) {
          for (let dy = -reach; dy <= reach; dy++) {
            if (reach === 1 || Math.abs(dx) === reach || Math.abs(dy) === reach) {
              for (let dz = -reach; dz <= reach; dz++) visit(cellOf(cx[i] + dx, cy[i] + dy, cz[i] + dz));
            } else {
              visit(cellOf(cx[i] + dx, cy[i] + dy, cz[i] - reach));
              visit(cellOf(cx[i] + dx, cy[i] + dy, cz[i] + reach));
            }
          }
        }
        if (nearD[NEIGHBOURS - 1] <= ((reach - 1) * CELL) ** 2) break;
      }
      near.set(found, i * NEIGHBOURS);
    }
    return near;
  }

  step() {
    const { p, v, bank, escape, falcon, rand } = this;
    this.box.step();
    this.frames = (this.frames ?? 0) + 1;
    const [LX, LY] = this.box.s;
    // The convection flipping its roll: a falcon comes in from out of the dusk, at the flock.
    let [mx, my, mz] = [0, 0, 0];
    const mv = [0, 0, 0];
    for (let i = 0; i < BIRDS; i++) {
      mx += p[i * 3] / BIRDS;
      my += p[i * 3 + 1] / BIRDS;
      mz += p[i * 3 + 2] / BIRDS;
      for (let q = 0; q < 3; q++) mv[q] += v[i * 3 + q] / BIRDS;
    }
    if ((Math.sign(LX) || 1) !== this.lobe) {
      this.lobe = Math.sign(LX) || 1;
      if (falcon[6] === 0 && !(this.frames >= this.end)) {
        const a = rand() * TAU;
        falcon.set([mx + 70 * Math.cos(a), my + 70 * Math.sin(a), mz + 15 + rand() * 20, 0, 0, 0, DT]);
      }
    }
    if (falcon[6] > 0) {
      // A stoop at the flock's middle, swerving as the convection has it; it passes through and is gone.
      const to = [mx - falcon[0], my - falcon[1], mz - falcon[2]];
      const d = Math.hypot(...to) || 1;
      const chase = falcon[6] < 4;
      for (let k = 0; k < 3; k++) {
        const want = chase ? (to[k] / d) * 22 + (k === 0 ? LY * 0.15 : 0) : falcon[3 + k];
        falcon[3 + k] += (want - falcon[3 + k]) * 0.08;
        falcon[k] += falcon[3 + k] * DT;
      }
      falcon[6] += DT;
      if (falcon[6] > HUNT) falcon.fill(0);
    }
    const near = this.neighbours();
    const away = Math.hypot(mx, my) || 1e-6;
    const h = DT / SUB;
    for (let sub = 0; sub < SUB; sub++) {
      const nv = new Float64Array(BIRDS * 3);
      const startle = new Uint8Array(BIRDS);
      for (let i = 0; i < BIRDS; i++) {
        const o = i * 3;
        const [x, y, z] = [p[o], p[o + 1], p[o + 2]];
        const [u, w, s] = [v[o], v[o + 1], v[o + 2]];
        const sp = Math.hypot(u, w, s) || 1e-6;
        const f = [u / sp, w / sp, s / sp];
        let F = [0, 0, 0];
        // The seven nearest: clear of the closest, flying as they fly, closing on them.
        const c = [0, 0, 0];
        const hd = [0, 0, 0];
        let copying = 0;
        for (let k = 0; k < NEIGHBOURS; k++) {
          const j = near[i * NEIGHBOURS + k];
          const d = [p[j * 3] - x, p[j * 3 + 1] - y, p[j * 3 + 2] - z];
          const r = Math.hypot(...d) || 1e-6;
          if (r < CLEAR) for (let q = 0; q < 3; q++) F[q] -= (d[q] / r) * SEPARATION * (1 - r / CLEAR);
          for (let q = 0; q < 3; q++) {
            c[q] += d[q] / NEIGHBOURS;
            hd[q] += v[j * 3 + q] / NEIGHBOURS;
          }
          if (escape[j] > REACT) copying++;
        }
        for (let q = 0; q < 3; q++) F[q] += ALIGNMENT * (hd[q] - v[o + q]) + COHESION * c[q];
        // In towards the flock's middle, the more the further out; the roost draws the flock back over it, wheeling
        // as one.
        F[0] += CENTRE * (mx - x);
        F[1] += CENTRE * (my - y);
        F[2] += CENTRE * (mz - z);
        for (let q = 0; q < 3; q++) F[q] += TOGETHER * (mv[q] - v[o + q]);
        if (away > ROAM) {
          F[0] -= (mx / away) * 3 * Math.min(1, (away - ROAM) / ROAM);
          F[1] -= (my / away) * 3 * Math.min(1, (away - ROAM) / ROAM);
        }
        F[2] += 0.6 * (ALTITUDE - z) * (z < 15 ? 3 : 1);
        // The falcon: away from it, and a fright that sets off an escape.
        if (falcon[6] > 0) {
          const d = [x - falcon[0], y - falcon[1], z - falcon[2]];
          const r = Math.hypot(...d);
          if (r < FRIGHT * 1.5) for (let q = 0; q < 3; q++) F[q] += (d[q] / (r + 1)) * 12 * (1 - r / (FRIGHT * 1.5));
          if (r < FRIGHT && escape[i] === 0) startle[i] = 1;
        }
        // Seeing two of its seven escape sets a bird off too, a moment after them.
        if (copying >= 2 && escape[i] === 0) startle[i] = 1;
        for (let q = 0; q < 3; q++) F[q] += (rand() - 0.5) * 0.6;
        // Turning by banking: the steering's sideways part sets the bank the bird rolls towards; its lift, tipped by
        // the bank, turns it. Up and down it pitches; along, it holds its speed.
        const side = [-f[1], f[0], 0];
        const sm = Math.hypot(side[0], side[1]) || 1e-6;
        side[0] /= sm;
        side[1] /= sm;
        const lateral = F[0] * side[0] + F[1] * side[1];
        let want = Math.atan2(lateral, G);
        if (escape[i] > 0) want = (Math.floor(escape[i] / ZIG) % 2 ? 1 : -1) * MAX_BANK;
        want = Math.max(-MAX_BANK, Math.min(MAX_BANK, want));
        bank[i] += (want - bank[i]) * Math.min(1, ROLL * h);
        const turn = G * Math.tan(bank[i]) * (escape[i] > 0 ? 0.3 : 1);
        const climb = F[2] - f[2] * (F[0] * f[0] + F[1] * f[1] + F[2] * f[2]);
        const along = (SPEED * (1 + (escape[i] > 0 ? 0.25 : 0)) - sp) * 1.2;
        for (let q = 0; q < 3; q++) nv[o + q] = v[o + q] + h * (side[q] * turn + (q === 2 ? climb * 0.5 : 0) + f[q] * along);
      }
      for (let i = 0; i < BIRDS; i++) {
        if (escape[i] > 0) escape[i] = escape[i] + h > ESCAPE ? -REST : escape[i] + h;
        else if (escape[i] < 0) escape[i] = Math.min(0, escape[i] + h);
        else if (startle[i]) escape[i] = h;
        for (let q = 0; q < 3; q++) {
          v[i * 3 + q] = nv[i * 3 + q];
          p[i * 3 + q] += v[i * 3 + q] * h;
        }
      }
    }
    this.aim();
  }

  /** Where each bird is on the screen, as the watcher sees it: column, row, distance; NaN behind them. */
  project(x, y, z) {
    const [bearing, elevation, focal] = this.view;
    const d = [x - WATCHER[0], y - WATCHER[1], z - WATCHER[2]];
    const fwd = [Math.cos(elevation) * Math.cos(bearing), Math.cos(elevation) * Math.sin(bearing), Math.sin(elevation)];
    const right = [Math.sin(bearing), -Math.cos(bearing), 0];
    const up = [-Math.sin(elevation) * Math.cos(bearing), -Math.sin(elevation) * Math.sin(bearing), Math.cos(elevation)];
    const along = d[0] * fwd[0] + d[1] * fwd[1] + d[2] * fwd[2];
    if (along <= 1) return [NaN, NaN, along];
    const sx = (d[0] * right[0] + d[1] * right[1]) / along;
    const sy = (d[0] * up[0] + d[1] * up[1] + d[2] * up[2]) / along;
    return [W / 2 + sx * focal, H / 2 - sy * focal, along];
  }

  /** The watcher turns, tilts and zooms, smoothly, to keep the flock framed. */
  aim() {
    const { p, view } = this;
    const bearings = [];
    const elevations = [];
    for (let i = 0; i < BIRDS; i += 5) {
      const d = [p[i * 3] - WATCHER[0], p[i * 3 + 1] - WATCHER[1], p[i * 3 + 2] - WATCHER[2]];
      bearings.push(Math.atan2(d[1], d[0]));
      elevations.push(Math.atan2(d[2], Math.hypot(d[0], d[1])));
    }
    bearings.sort((a, b) => a - b);
    elevations.sort((a, b) => a - b);
    const q = (a, f) => a[Math.floor(f * (a.length - 1))];
    const mid = [(q(bearings, 0.03) + q(bearings, 0.97)) / 2, (q(elevations, 0.03) + q(elevations, 0.97)) / 2];
    const span = [q(bearings, 0.97) - q(bearings, 0.03), q(elevations, 0.97) - q(elevations, 0.03)];
    // Never so low that the skyline climbs past the bottom row and a half.
    const lowest = (H / 2 - 1.5) / view[2];
    const focal = Math.min(320, (W * FILL) / Math.max(1e-3, span[0]), (H * FILL) / Math.max(1e-3, span[1]));
    view[0] += towardsDelta(view[0], mid[0]) * 0.07;
    view[1] += (Math.max(lowest, mid[1]) - view[1]) * 0.07;
    view[2] += (focal - view[2]) * 0.03;
  }

  draw() {
    const frame = blank();
    const [bearing, elevation, focal] = this.view;
    const shade = new Float32Array(W * H);
    const { p, v, bank } = this;
    const splat = (sx, sy, k) => {
      const x0 = Math.floor(sx - 0.5);
      const y0 = Math.floor(sy - 0.5);
      const fx = sx - 0.5 - x0;
      const fy = sy - 0.5 - y0;
      for (const [dx, dy, wgt] of [[0, 0, (1 - fx) * (1 - fy)], [1, 0, fx * (1 - fy)], [0, 1, (1 - fx) * fy], [1, 1, fx * fy]]) {
        const xx = x0 + dx;
        const yy = y0 + dy;
        if (xx >= 0 && yy >= 0 && xx < W && yy < H) shade[yy * W + xx] += k * wgt;
      }
    };
    for (let i = 0; i < BIRDS; i++) {
      const o = i * 3;
      const [sx, sy, r] = this.project(p[o], p[o + 1], p[o + 2]);
      if (Number.isNaN(sx)) continue;
      // The wing's face: the bird's up, rolled by its bank about its heading; the watcher sees it as much as it
      // faces them.
      const sp = Math.hypot(v[o], v[o + 1], v[o + 2]) || 1e-6;
      const f = [v[o] / sp, v[o + 1] / sp, v[o + 2] / sp];
      const sm = Math.hypot(f[0], f[1]) || 1e-6;
      const side = [-f[1] / sm, f[0] / sm, 0];
      // Level, its wings face straight up, square to its heading (heading × side).
      const up = [-f[0] * f[2] / sm, -f[1] * f[2] / sm, sm];
      const [c, s] = [Math.cos(bank[i]), Math.sin(bank[i])];
      const n = [0, 1, 2].map((q) => up[q] * c + side[q] * s);
      const look = [p[o] - WATCHER[0], p[o + 1] - WATCHER[1], p[o + 2] - WATCHER[2]];
      const lm = Math.hypot(...look);
      const facing = Math.abs((n[0] * look[0] + n[1] * look[1] + n[2] * look[2]) / lm);
      // Its share of a pixel: its wing as seen, over the patch of sky a pixel covers that far off.
      splat(sx, sy, (PRESENCE * WING * (0.08 + 0.92 * facing) * focal * focal) / (r * r));
    }
    const fal = this.falcon;
    if (fal[6] > 0) {
      const [sx, sy, r] = this.project(fal[0], fal[1], fal[2]);
      if (!Number.isNaN(sx)) splat(sx, sy, (PRESENCE * 0.25 * focal * focal) / (r * r));
    }
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const a = bearing - (x + 0.5 - W / 2) / focal;
        const e = elevation + (H / 2 - y - 0.5) / focal;
        let c = sky(e, a);
        // Far birds fade into the dusk a little; each pixel as dark as the wing it holds.
        c = mix(c, BIRD, (1 - Math.exp(-shade[y * W + x])) * 0.93);
        if (e < SKYLINE(a)) c = LAND;
        frame.set(x, y, c, 255);
      }
    }
    return frame;
  }
}

/** The short way round from angle `a` to `b`. */
function towardsDelta(a, b) {
  return ((((b - a + Math.PI) % TAU) + TAU) % TAU) - Math.PI;
}
