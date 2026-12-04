// Draws the app's icons (src/appmeta): Lorenz's attractor, the butterfly whose chaos drives every scene, traced from
// its equations. The front icon (8×8, in colour) shows its two lobes in two colours, the rolls it flips between; the
// back icon (11×11) is grey, as the back screen is.
//
//   node tools/make-icons.mjs

import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Frame, png } from "./anim.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const LEFT = [176, 64, 255];
const RIGHT = [255, 140, 40];
const GREY = [200, 200, 200];

/** The attractor's path, projected on (x, z): a long run of Lorenz's equations (σ 10, ρ 28, β 8/3), by RK4. */
function trace() {
  const d = ([x, y, z]) => [10 * (y - x), x * (28 - z) - y, x * y - (8 / 3) * z];
  let s = [1, 1, 20];
  const h = 0.002;
  const points = [];
  for (let n = 0; n < 400000; n++) {
    const a = d(s);
    const b = d(s.map((v, i) => v + (a[i] * h) / 2));
    const c = d(s.map((v, i) => v + (b[i] * h) / 2));
    const e = d(s.map((v, i) => v + c[i] * h));
    s = s.map((v, i) => v + ((a[i] + 2 * b[i] + 2 * c[i] + e[i]) * h) / 6);
    if (n > 5000) points.push([s[0], s[2]]);
  }
  return points;
}

/**
 * Each wing's outer loop: around its fixed point (±√(β(ρ−1)), ρ−1) = (±8.49, 27), how far out the path goes at each
 * angle (nine times in ten no further). Two closed curves, so the wings show their eyes, as the whole of the path is too dense to.
 */
function wings(points) {
  const BINS = 48;
  return [-1, 1].map((side) => {
    const cx = side * Math.sqrt((8 / 3) * 27);
    const by = Array.from({ length: BINS }, () => []);
    for (const [x, z] of points) {
      if (Math.sign(x) !== side) continue;
      const a = Math.atan2(z - 27, x - cx);
      by[Math.floor(((a + Math.PI) / (2 * Math.PI)) * BINS) % BINS].push(Math.hypot(x - cx, z - 27));
    }
    return by.map((list, k) => {
      list.sort((p, q) => p - q);
      const r = list[Math.floor(list.length * 0.9)];
      const a = ((k + 0.5) / BINS) * 2 * Math.PI - Math.PI;
      return [cx + r * Math.cos(a), 27 + r * Math.sin(a)];
    });
  });
}

/** The wings drawn `size` px square, each loop a line a pixel wide, smoothed at its edges; coloured by wing. */
function icon(loops, size, colour) {
  const frame = new Frame(size, size);
  const fine = 8;
  // Fitted to the loops, the same scale across and up.
  const all = loops.flat();
  const [x0, x1] = [Math.min(...all.map((p) => p[0])), Math.max(...all.map((p) => p[0]))];
  const [z0, z1] = [Math.min(...all.map((p) => p[1])), Math.max(...all.map((p) => p[1]))];
  const span = Math.max(x1 - x0, z1 - z0);
  const [mx, mz] = [(x0 + x1) / 2, (z0 + z1) / 2];
  const fit = (x, z) => [size / 2 + ((x - mx) / span) * (size - 1), size / 2 - ((z - mz) / span) * (size - 1)];
  const lines = loops.map((loop) => loop.map(([x, z]) => fit(x, z)));
  const near = (px, py, line) => {
    let best = Infinity;
    for (let i = 0; i < line.length; i++) {
      const [ax, ay] = line[i];
      const [bx, by] = line[(i + 1) % line.length];
      const t = Math.max(0, Math.min(1, ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2 || 1)));
      best = Math.min(best, Math.hypot(px - ax - t * (bx - ax), py - ay - t * (by - ay)));
    }
    return best;
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const hits = [0, 0];
      for (let dy = 0; dy < fine; dy++) {
        for (let dx = 0; dx < fine; dx++) {
          const [px, py] = [x + (dx + 0.5) / fine, y + (dy + 0.5) / fine];
          for (const w of [0, 1]) if (near(px, py, lines[w]) < 0.5) hits[w]++;
        }
      }
      const cover = (hits[0] + hits[1]) / (fine * fine);
      if (cover < 0.3) continue;
      const c = colour(hits[0] / (hits[0] + hits[1]));
      frame.data.set([...c, Math.round(255 * Math.min(1, cover * 1.6))], (y * size + x) * 4);
    }
  }
  return frame;
}

const loops = wings(trace());
const front = icon(loops, 8, (left) => LEFT.map((v, i) => Math.round(v * left + RIGHT[i] * (1 - left))));
const back = icon(loops, 11, () => GREY);
writeFileSync(join(ROOT, "src", "appmeta", "icon_front_8x8.png"), png(front));
writeFileSync(join(ROOT, "src", "appmeta", "icon_back_11x11.png"), png(back));
for (const [name, f] of [["front", front], ["back", back]]) {
  console.log(name);
  for (let y = 0; y < f.height; y++) console.log([...Array(f.width).keys()].map((x) => (f.data[(y * f.width + x) * 4 + 3] > 0 ? (f.data[(y * f.width + x) * 4] > 200 ? "o" : "#") : ".")).join(" "));
}
