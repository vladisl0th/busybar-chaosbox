// The README's pictures, read back from the built animations (src/animations, src/graph.json), so they show exactly
// the frames the bar plays: docs/<scene>.png, a few seconds of each scene, and docs/scenes.png, every scene in turn.
// Animated PNGs: lossless, unlike GIF's 256 colours.
//
//   node tools/make-docs.mjs

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { apng, readAnim } from "./read-anim.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const graph = JSON.parse(readFileSync(join(ROOT, "src/graph.json"), "utf8"));
/** Seconds of each scene on its own, and in the tour of them all. */
const ALONE = 6;
const TOUR = 3;

mkdirSync(join(ROOT, "docs"), { recursive: true });
const tour = [];
let fps = 25;
for (const [scene, { pieces }] of Object.entries(graph)) {
  const anim = readAnim(readFileSync(join(ROOT, "src/animations", `${scene}.anim`)));
  fps = anim.fps;
  // The longest piece, from a third of the way in: well clear of the hub, where the scene is most its own.
  const piece = pieces.reduce((a, b) => (b.frames > a.frames ? b : a));
  const [first, last] = anim.sections[piece.section];
  const from = first + Math.floor((last - first) / 3);
  const frames = anim.frames.slice(from, Math.min(last + 1, from + ALONE * fps));
  writeFileSync(join(ROOT, "docs", `${scene}.png`), apng(frames, fps));
  tour.push(...frames.slice(0, TOUR * fps));
  console.log(`docs/${scene}.png: ${frames.length} frames`);
}
writeFileSync(join(ROOT, "docs/scenes.png"), apng(tour, fps, { scale: 6 }));
console.log(`docs/scenes.png: ${tour.length} frames`);
