// ---- Rain -------------------------------------------------------------------------------------------------------
//
// Rain on a window at night, the street's lights out of focus beyond it. The water on the glass is a field: rain lands
// on it in small blobs (as hard as Lorenz's convection makes the shower); surface tension draws it into round drops
// (Allen–Cahn's phase-field equation, its total held fixed: water is neither made nor lost but to the rain and the
// sill), so neighbouring drops run together as real ones do; and a drop heavy enough to overcome its grip on the glass
// runs down it, gathering what it touches and leaving a beaded trail. Each drop is a little lens: the glass's slope
// bends the view through it, so it shows the lights behind, magnified and upside down, with a highlight where the
// light from above catches its top and a dark rim below. Steered back to the hub, the field is pulled and surface
// tension keeps its drops round: they swell and shrink into place.

import { blank, smooth, stream } from "../common.mjs";
import { Box, H, W, mix, rgb } from "../engine.mjs";

const FINE = 3;
const GW = W * FINE;
const GH = H * FINE;
const NIGHT = rgb("#0A0C1E");
const STREET = rgb("#1A1430");
const LIGHTS = [rgb("#FFB040"), rgb("#FF5A3A"), rgb("#3AD8FF"), rgb("#FFE6A0"), rgb("#C048FF"), rgb("#60FF9A")];

/** The street beyond the glass, the same in every run of a build: out-of-focus lights, each a soft disc. */
const BOKEH = (() => {
  const rand = stream(5301);
  const lights = Array.from({ length: 26 }, () => ({ x: rand() * W, y: 3 + rand() * 12, r: 1.2 + rand() * 2.6, c: LIGHTS[Math.floor(rand() * LIGHTS.length)], k: 0.35 + rand() * 0.65 }));
  // Seen at the glass's resolution, so drops can look through it.
  const img = new Float32Array(GW * GH * 3);
  for (let y = 0; y < GH; y++) {
    for (let x = 0; x < GW; x++) {
      const px = (x + 0.5) / FINE;
      const py = (y + 0.5) / FINE;
      let c = mix(NIGHT, STREET, py / H);
      for (const l of lights) {
        const d = Math.hypot(px - l.x, py - l.y);
        c = c.map((v, k) => v + l.c[k] * l.k * smooth((l.r - d) / 0.6) * 0.9);
      }
      img.set(c, (y * GW + x) * 3);
    }
  }
  return img;
})();

export class Rain {
  constructor(seed) {
    this.rand = stream(5311 + seed);
    this.box = new Box({ r: 28, state: [1, 3, 18], dt: 0.003 });
    this.water = new Float32Array(GW * GH);
  }

  snapshot() {
    return { lorenz: this.box.s.slice(), water: this.water.slice() };
  }

  static restore(s, seed) {
    const scene = new Rain(seed);
    scene.box.s = s.lorenz.map((x) => x + (scene.rand() - 0.5) * 3);
    scene.water = s.water.slice();
    return scene;
  }

  pull(s, w) {
    for (let i = 0; i < 3; i++) this.box.s[i] += (s.lorenz[i] - this.box.s[i]) * w;
    for (let i = 0; i < this.water.length; i++) this.water[i] += (s.water[i] - this.water[i]) * w;
  }

  step() {
    const { rand } = this;
    this.box.step();
    const shower = 0.15 + 0.85 * smooth((this.box.s[2] - 12) / 28);
    let p = this.water;
    // Rain lands: small blobs, more in a heavier shower.
    for (let n = 0; n < 3; n++) {
      if (rand() > shower * 0.9) continue;
      const cx = Math.floor(rand() * GW);
      const cy = Math.floor(rand() * GH);
      const r = 1 + rand() * 1.5;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        const x = cx + dx;
        const y = cy + dy;
        if (x < 0 || y < 0 || x >= GW || y >= GH) continue;
        if (dx * dx + dy * dy <= r * r) p[y * GW + x] = Math.min(1, p[y * GW + x] + 0.9);
      }
    }
    // Surface tension (Allen–Cahn): water spreading a little, and drawn to all-water or none, so drops round up and
    // run together; the water's total held, so the rounding neither makes nor loses any.
    let total = 0;
    for (const v of p) total += v;
    const next = new Float32Array(GW * GH);
    let edge = 0;
    let after = 0;
    for (let y = 0; y < GH; y++) {
      for (let x = 0; x < GW; x++) {
        const i = y * GW + x;
        const v = p[i];
        const l = x > 0 ? p[i - 1] : v;
        const r = x < GW - 1 ? p[i + 1] : v;
        const t = y > 0 ? p[i - GW] : v;
        const d = y < GH - 1 ? p[i + GW] : v;
        next[i] = v + 0.07 * (l + r + t + d - 4 * v) + 0.25 * v * (1 - v) * (v - 0.5);
        edge += next[i] * (1 - next[i]);
        after += next[i];
      }
    }
    const fix = edge > 0 ? (total - after) / edge : 0;
    for (let i = 0; i < next.length; i++) next[i] = Math.min(1, Math.max(0, next[i] + fix * next[i] * (1 - next[i])));
    p = next;
    // Gravity: a drop heavy enough (its water within a few cells) slides down, faster the heavier, wavering a little;
    // a little is left behind as it goes. The sill below takes what runs off.
    const mass = new Float32Array(GW * GH);
    for (let y = 0; y < GH; y++) {
      for (let x = 0; x < GW; x++) {
        let m = 0;
        for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx >= 0 && yy >= 0 && xx < GW && yy < GH) m += p[yy * GW + xx];
        }
        mass[y * GW + x] = m;
      }
    }
    const moved = new Float32Array(GW * GH);
    for (let y = GH - 1; y >= 0; y--) {
      for (let x = 0; x < GW; x++) {
        const i = y * GW + x;
        const v = p[i];
        if (v < 0.02) continue;
        const speed = Math.max(0, (mass[i] - 22) / 18);
        if (speed <= 0) {
          moved[i] += v;
          continue;
        }
        const fall = Math.min(1, speed * 0.6);
        const stay = v * (1 - fall) + v * fall * 0.06;
        moved[i] += stay;
        const ny = y + 1;
        if (ny >= GH) continue;
        const nx = Math.min(GW - 1, Math.max(0, x + (rand() < 0.08 ? (rand() < 0.5 ? -1 : 1) : 0)));
        moved[ny * GW + nx] += v * fall * 0.94;
      }
    }
    for (let i = 0; i < moved.length; i++) moved[i] = Math.min(1, moved[i]);
    this.water = moved;
  }

  draw() {
    const frame = blank();
    const p = this.water;
    // Each drop's dome: the water smoothed, so its surface curves right across it.
    const dome = new Float32Array(GW * GH);
    for (let y = 0; y < GH; y++) {
      for (let x = 0; x < GW; x++) {
        let sum = 0;
        let n = 0;
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= GW || yy >= GH) continue;
          sum += p[yy * GW + xx];
          n++;
        }
        dome[y * GW + x] = sum / n;
      }
    }
    const at = (f, x, y) => f[Math.min(GH - 1, Math.max(0, y)) * GW + Math.min(GW - 1, Math.max(0, x))];
    const street = (x, y) => {
      const i = (Math.min(GH - 1, Math.max(0, y)) * GW + Math.min(GW - 1, Math.max(0, x))) * 3;
      return [BOKEH[i], BOKEH[i + 1], BOKEH[i + 2]];
    };
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const acc = [0, 0, 0];
        for (let dy = 0; dy < FINE; dy++) {
          for (let dx = 0; dx < FINE; dx++) {
            const fx = x * FINE + dx;
            const fy = y * FINE + dy;
            const lens = smooth((at(p, fx, fy) - 0.3) / 0.4);
            // The dry glass is misted: the street dim and soft through it.
            const mist = street(fx, fy).map((c, k) => c * 0.28 + 10 * (k === 2 ? 1.4 : 1));
            // Through a drop, a little lens: the street the other way round (its dome tilts the view across it),
            // magnified, clear and bright.
            const gx = at(dome, fx + 1, fy) - at(dome, fx - 1, fy);
            const gy = at(dome, fx, fy + 1) - at(dome, fx, fy - 1);
            const clear = street(Math.round(fx + gx * 30), Math.round(fy + gy * 30)).map((c) => c * 1.6 + 12);
            // Its top catches the light from above; its rim below is dark.
            const top = Math.max(0, -gy) * 3 * lens;
            const rim = Math.max(0, gy) * 2.4 * lens;
            for (let k = 0; k < 3; k++) acc[k] += ((mist[k] * (1 - lens) + clear[k] * lens) * (1 - Math.min(0.7, rim)) + 255 * Math.min(0.5, top)) / (FINE * FINE);
          }
        }
        frame.set(x, y, acc.map((v) => Math.min(255, v)), 255);
      }
    }
    return frame;
  }
}
