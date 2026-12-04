// Draws every scene's graph (tools/scenes.mjs) and writes it out:
//   src/animations/<scene>.anim  every piece, one section each, for the firmware to play
//   src/graph.json               each piece's section name, start hub and end hub, for the app to choose from, how
//                                far apart its ways in are (`entry`), and the build's seed
//
// Besides each piece, a section starts every ENTRY frames into it and runs to its end, "<piece>e<k>", the last at
// least TAIL frames before the end: ways into a scene part-way through a piece, so the app can show it where it has
// got to on its own (src/main.ts).
//
//   node tools/make-anims.mjs [--size lite|standard|full] [--pieces N] [--scenes a,b,...] [--jobs N] [--compact] [preview-dir]
//
// The size is how many pieces each scene has (SIZES): more, more variety and a bigger app. --pieces gives every scene
// the same number instead. With the same seed, a smaller build's pieces are the first of a bigger one's. --scenes
// builds only those scenes (the app shows whichever the build has). Frames are encoded exactly; --compact lets bright
// pixels differ by a level or two (tools/anim.mjs, UNSEEN), about a fifth smaller, but in a dark room even that
// can show, so it is off unless asked for.
//
// Every build is new: its seed comes from the system's randomness (the kernel's, as /dev/urandom), and every random
// choice in the scenes follows from it. CHAOSBOX_SEED=<seed> rebuilds one exactly. The hubs and pieces are drawn in
// parallel, each on its own thread (tools/worker.mjs).

import { randomBytes } from "node:crypto";
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { Worker } from "node:worker_threads";
import { Frame, previewPng } from "./anim.mjs";

process.env.CHAOSBOX_SEED ??= String(randomBytes(4).readUInt32LE(0) >>> 1);
const { FPS, SCENES, SEED, lengthsOf } = await import("./scenes.mjs");

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ENTRY = 2 * FPS;
const TAIL = 3 * FPS;
/** Pieces per scene at each size. */
const SIZES = {
  lite: { hearth: 5, aurora: 5, lava: 5, sakura: 5, pool: 5, undertow: 5, storm: 5, fireflies: 5, murmuration: 5, slime: 5, coral: 5, spirals: 5, rain: 5, galaxy: 5, blackhole: 5, plasma: 5 },
  standard: { hearth: 8, aurora: 7, lava: 7, sakura: 7, pool: 6, undertow: 6, storm: 7, fireflies: 6, murmuration: 6, slime: 6, coral: 6, spirals: 6, rain: 6, galaxy: 6, blackhole: 7, plasma: 7 },
  full: { hearth: 12, aurora: 10, lava: 10, sakura: 10, pool: 9, undertow: 8, storm: 10, fireflies: 9, murmuration: 9, slime: 9, coral: 9, spirals: 9, rain: 9, galaxy: 9, blackhole: 10, plasma: 10 },
};
/**
 * The fewest pieces a scene may have: the app never plays a piece again within three of itself (src/main.ts), and
 * with fewer than five that leaves one choice, so the scene would go round the same way for ever.
 */
const FEWEST = 5;
const { values: flags, positionals } = parseArgs({ allowPositionals: true, options: { size: { type: "string", default: "standard" }, pieces: { type: "string" }, scenes: { type: "string" }, compact: { type: "boolean", default: false }, jobs: { type: "string" } } });
const chosen = flags.scenes ? flags.scenes.split(",") : Object.keys(SCENES);
for (const name of chosen) if (!SCENES[name]) throw new Error(`--scenes: no scene "${name}"; there are ${Object.keys(SCENES).join(", ")}`);
if (!SIZES[flags.size]) throw new Error(`--size must be one of ${Object.keys(SIZES).join(", ")}`);
for (const name of chosen) {
  const pieces = flags.pieces === undefined ? SIZES[flags.size][name] : Number(flags.pieces);
  if (!Number.isInteger(pieces) || pieces < FEWEST) throw new Error(`${name}: ${flags.pieces} pieces; it needs at least ${FEWEST}`);
  SCENES[name].variants = pieces;
}
const PREVIEW = positionals[0];
mkdirSync(join(ROOT, "src", "animations"), { recursive: true });
console.log(`seed ${SEED}, ${flags.pieces === undefined ? `size ${flags.size}` : `${flags.pieces} pieces a scene`}`);

// Jobs run on threads, as many at once as the machine has cores to spare, or as --jobs says (fewer on a machine
// short of memory or cooling: each thread holds a piece's frames).
const slots = flags.jobs === undefined ? Math.max(1, availableParallelism() - 2) : Number(flags.jobs);
if (!Number.isInteger(slots) || slots < 1) throw new Error(`--jobs must be a whole number from 1: ${flags.jobs}`);
let running = 0;
const waiting = [];
function run(workerData, decode) {
  return new Promise((resolve, reject) => {
    const start = () => {
      running++;
      const worker = new Worker(new URL("./worker.mjs", import.meta.url), { workerData });
      worker.once("message", (m) => resolve(decode(m)));
      worker.once("error", reject);
      worker.once("exit", () => {
        running--;
        waiting.shift()?.();
      });
    };
    if (running < slots) start();
    else waiting.push(start);
  });
}
const toFrames = (data) => data.map((d) => Object.assign(new Frame(72, 16), { data: d }));

const table = {};
await Promise.all(
  chosen.map(async (name) => {
    const started = Date.now();
    const hub = await run({ job: "hub", name }, (m) => m);
    const lengths = lengthsOf(name);
    const drawn = await Promise.all(lengths.map((length, v) => run({ job: "piece", name, hub, v, length }, toFrames)));
    // Every piece must end on the hub, the same frame to the last value, or the joins would show.
    const hubFrame = drawn[0][drawn[0].length - 1].data;
    for (const [v, piece] of drawn.entries()) {
      const end = piece[piece.length - 1].data;
      if (end.some((value, k) => value !== hubFrame[k])) throw new Error(`${name}: piece ${v} does not end on the hub`);
    }
    const frames = drawn.flat();
    const pieces = [];
    let first = 0;
    for (const [v, piece] of drawn.entries()) {
      pieces.push({ name: `p${String(v).padStart(2, "0")}`, from: 0, to: 0, first, last: first + piece.length - 1 });
      first += piece.length;
    }
    const sections = {};
    for (const p of pieces) {
      sections[p.name] = [p.first, p.last];
      for (let k = 1; k * ENTRY <= p.last - p.first + 1 - TAIL; k++) sections[`${p.name}e${k}`] = [p.first + k * ENTRY, p.last];
    }
    // Encoded on a thread of its own too, so the scenes encode side by side.
    const file = await run({ job: "encode", frames: frames.map((f) => f.data), fps: FPS, sections, compact: flags.compact }, (m) => Buffer.from(m));
    writeFileSync(join(ROOT, "src", "animations", `${name}.anim`), file);
    table[name] = { fps: FPS, seed: SEED, entry: ENTRY, tail: TAIL, pieces: pieces.map(({ name: section, from, to, first, last }) => ({ section, from, to, frames: last - first + 1 })) };
    console.log(`${name}.anim: ${pieces.length} pieces, ${Object.keys(sections).length} sections, ${frames.length} frames, ${(file.length / 1048576).toFixed(1)} MiB, ${((Date.now() - started) / 1000).toFixed(0)} s`);

    if (PREVIEW) {
      // A walk through the graph, as the bar would take it, and every junction on it: 3 frames either side.
      let at = pieces[Math.floor(Math.random() * pieces.length)];
      const walk = [at];
      for (let i = 0; i < 5; i++) {
        const next = pieces.filter((p) => p.from === at.to && p !== at);
        at = next[Math.floor(Math.random() * next.length)];
        walk.push(at);
      }
      const seams = [];
      for (let i = 0; i + 1 < walk.length; i++) seams.push(...frames.slice(walk[i].last - 2, walk[i].last + 1), ...frames.slice(walk[i + 1].first, walk[i + 1].first + 3));
      mkdirSync(PREVIEW, { recursive: true });
      writeFileSync(join(PREVIEW, `${name}-seams.png`), previewPng(seams, { scale: 4, cols: 6 }));
      writeFileSync(join(PREVIEW, `${name}-walk.png`), previewPng(walk.flatMap((p) => frames.slice(p.first, p.last + 1).filter((_, i) => i % 25 === 0)), { scale: 4, cols: 4 }));
    }
  }),
);
// The scenes in the order they are listed, whichever finished first.
const ordered = Object.fromEntries(chosen.map((name) => [name, table[name]]));
// Only this build's scenes: any other scene's animation left from an earlier build would be packed for nothing.
for (const file of readdirSync(join(ROOT, "src", "animations"))) {
  if (file.endsWith(".anim") && !chosen.includes(file.slice(0, -".anim".length))) rmSync(join(ROOT, "src", "animations", file));
}
writeFileSync(join(ROOT, "src", "graph.json"), JSON.stringify(ordered, null, 1) + "\n");
