import { textWidth, type DisplayDrawParams } from "@busy-app/busy-lib";
import { device } from "@shared/device";
import { loadValues, type SettingsValues } from "@shared/settings";
import manifest from "./appmeta/manifest.json";
import graph from "./graph.json";

/** The name the app draws under; the device clears elements by this id. */
const APP = manifest.id;

type Element = DisplayDrawParams["elements"][number];
interface SceneGraph {
  fps: number;
  /** How far apart, in frames, the ways into a piece part-way through are, and how near its end the last may be. */
  entry: number;
  tail: number;
  pieces: Piece[];
}
interface Piece {
  section: string;
  from: number;
  to: number;
  frames: number;
}

/**
 * The scenes. Each is a graph of pieces in one animation file (tools/make-anims.mjs): every piece starts at the
 * scene's hub and ends there, so any piece can follow any other. Each scene lives on its own whether it is on screen
 * or not: it has a life, the pieces it plays one after another, chosen at random and timed by the clock, so turning
 * back to a scene finds it where it has got to, part-way through a piece, never back at the start. On screen, the
 * app queues each next piece of that life with `await_previous_end`, and the firmware switches on the frame.
 */
const ALL: { id: string; name: string; physics: string[] }[] = [
  { id: "hearth", name: "HEARTH", physics: ["Fire on a bed of coals.", "Navier-Stokes buoyancy,", "Lorenz convection."] },
  { id: "aurora", name: "AURORA", physics: ["Curtains in sheared air.", "Kelvin-Helmholtz folds,", "Lorenz-driven winds."] },
  { id: "undertow", name: "UNDERTOW", physics: ["Saint-Venant shallow water,", "Lorenz sets the swell,", "Fresnel mirrors the sky."] },
  { id: "lava", name: "LAVA LAMP", physics: ["Metaball wax parcels,", "Navier-Stokes oil,", "Lorenz heater and stir."] },
  { id: "sakura", name: "SAKURA", physics: ["L-system boughs, XPBD wood,", "stiff as radius to the 4th;", "gusts scatter petals."] },
  { id: "plasma", name: "PLASMA", physics: ["Streamers in neon gas,", "Coulomb-repelled, rising", "hot; a finger draws them."] },
  { id: "blackhole", name: "BLACK HOLE", physics: ["Rays traced through", "Schwarzschild spacetime;", "Kepler shears the disc."] },
  { id: "pool", name: "POOL", physics: ["Ripples bend sunlight", "by Snell's law into", "caustics on the floor."] },
  { id: "storm", name: "STORM", physics: ["Dielectric breakdown:", "bolts fork as Laplace's", "field draws them down."] },
  { id: "fireflies", name: "FIREFLIES", physics: ["Pulse-coupled oscillators", "(Mirollo-Strogatz) fall", "into step in waves."] },
  { id: "murmuration", name: "MURMURATION", physics: ["3D starlings heed their", "seven nearest, bank to", "turn; a falcon's waves."] },
  { id: "slime", name: "SLIME MOULD", physics: ["Physarum agents sense", "and lay trail (Jones);", "veins reroute to food."] },
  { id: "coral", name: "CORAL", physics: ["Gray-Scott reaction-", "diffusion; Lorenz walks", "it through its regimes."] },
  { id: "spirals", name: "SPIRALS", physics: ["Belousov-Zhabotinsky", "waves (Barkley's model)", "curl into spirals."] },
  { id: "rain", name: "RAIN", physics: ["Surface tension rounds", "the drops; heavy ones", "run. Each is a lens."] },
  { id: "galaxy", name: "GALAXY", physics: ["Stars and gas orbit a", "rotating bar; arms form", "at its resonances."] },
];
/** The scenes in this build (tools/make-anims.mjs can build any of them), in the order above. */
const GRAPH = graph as unknown as Record<string, SceneGraph>;
const SCENES = ALL.filter((s) => s.id in GRAPH);

/** localStorage key for the scene last on screen, for "Opens on: the last scene you watched". */
const SCENE_KEY = "scene";
/** How long after the wheel stops the scene on screen is remembered (ms): rarely, as each write goes to flash. */
const REMEMBER = 10_000;

/** The settings (src/appmeta/settings.json); the defaults here must match it. */
interface Settings {
  /** "last", "random", or a scene's id. */
  opensOn: string;
  /** Minutes between scenes on their own; 0 for only when the wheel turns. */
  nextScene: number;
  backScreen: "physics" | "name" | "dark";
  /** Scenes switched off. */
  hidden: Set<string>;
}

function readSettings(values: SettingsValues | null): Settings {
  const v = values ?? {};
  const scenes = (typeof v.scenes === "object" && v.scenes !== null ? v.scenes : {}) as Record<string, unknown>;
  const back = v.back_screen;
  return {
    opensOn: typeof v.opens_on === "string" ? v.opens_on : "last",
    nextScene: typeof v.next_scene === "string" && v.next_scene !== "off" ? Number(v.next_scene) || 0 : 0,
    backScreen: back === "name" || back === "dark" ? back : "physics",
    hidden: new Set(Object.keys(scenes).filter((id) => scenes[id] === false)),
  };
}

const BACK_WIDTH = 146;
const WHITE = "#FFFFFFFF";
const GREY = "#9A9A9AFF";
/** How often, in pieces, the next piece is asked for: a little more often than pieces end (see `schedule`). */
const PACE = 0.95;

/** A scene's life: the pieces it plays, on screen or not, and when (by the clock, ms) each one began. */
interface Life {
  walk: Piece[];
  starts: number[];
}

/**
 * How many pieces back a life never repeats: enough that the player, running a little behind its life (about a piece
 * an hour), never shows one twice, and few enough to leave a choice at every step.
 */
const MEMORY = 3;
/** How far into its life a scene is when first seen, at most (ms): never at its start. */
const AGE = 120_000;

const report = (err: unknown) => console.error(`${APP}: ${err instanceof Error ? err.message : String(err)}`);

function main(): void {
  // The settings first, or their defaults if they can't be read; then the scenes.
  void loadValues(APP)
    .then(readSettings, () => readSettings(null))
    .then(run)
    .catch(report);
}

function run(settings: Settings): void {
  /** The scenes the wheel turns through: those switched on, or all of them if none is. */
  const shown = SCENES.filter((s) => !settings.hidden.has(s.id));
  const scenes = shown.length > 0 ? shown : SCENES;
  let scene = 0;
  if (settings.opensOn === "random") scene = Math.floor(Math.random() * scenes.length);
  else {
    let id: string | null = settings.opensOn;
    if (id === "last") {
      try {
        id = localStorage.getItem(SCENE_KEY);
      } catch (err) {
        report(err);
      }
    }
    scene = Math.max(0, scenes.findIndex((s) => s.id === id));
  }
  const lives: Life[] = scenes.map(() => ({ walk: [], starts: [] }));
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Turns to the next scene on its own, if the settings say to. */
  let slideshow: ReturnType<typeof setTimeout> | undefined;
  /** Remembers the scene on screen, once the wheel has stopped. */
  let remembering: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  /** Draw requests go one at a time, in order. */
  let chain: Promise<void> = Promise.resolve();

  const table = (s = scene): SceneGraph => GRAPH[scenes[s].id];
  /** A piece's length in ms. */
  const lasts = (p: Piece, s = scene) => (p.frames / table(s).fps) * 1000;
  /** How often the next piece is asked for (see `schedule`): a little more often than the shortest piece lasts. */
  const pace = () => PACE * Math.min(...table().pieces.map((p) => lasts(p)));

  /**
   * Scene `s`'s life, lived on until it reaches `until` (ms): each next piece any that may follow, but none of the last
   * MEMORY. Returns the index of the piece playing at `at`. Pieces long past are forgotten.
   */
  function live(s: number, at: number, until = at): number {
    const life = lives[s];
    const all = table(s).pieces;
    if (life.walk.length === 0) {
      life.walk.push(all[Math.floor(Math.random() * all.length)]);
      life.starts.push(at - Math.random() * AGE);
    }
    for (;;) {
      const last = life.walk.length - 1;
      if (life.starts[last] + lasts(life.walk[last], s) > until) break;
      const recent = life.walk.slice(-Math.min(MEMORY, all.length - 1));
      const options = all.filter((p) => p.from === life.walk[last].to && !recent.includes(p));
      life.walk.push(options[Math.floor(Math.random() * options.length)]);
      life.starts.push(life.starts[last] + lasts(life.walk[last], s));
    }
    let i = life.walk.length - 1;
    while (i > 0 && life.starts[i] > at) i--;
    // Forget all but the last few pieces before this one.
    const drop = Math.max(0, i - MEMORY);
    life.walk.splice(0, drop);
    life.starts.splice(0, drop);
    return i - drop;
  }

  function draw(elements: Element[]): void {
    chain = chain
      .then(() => device.DisplayDraw({ application_name: APP, priority: 50, elements }))
      .then(() => undefined, report);
  }

  /** The scene's animation, playing `section`: at once, or (`await_previous_end`) once the current piece ends. */
  function sceneElement(section: string, after: boolean): Element {
    const path = `animations/${scenes[scene].id}.anim`;
    // `loop`: should the next request come late, the piece plays again from the hub, where it ended.
    return { type: "animation", id: "scene", path, section, loop: true, await_previous_end: after, x: 0, y: 0, z_index: 1 } as Element;
  }

  /** The back screen, as the settings have it: the scene and its physics, its name alone, or nothing. */
  function backElements(): Element[] {
    const back = { display: "back" as const };
    // With nothing of the app's on the back, the firmware shows its own mirror of the front there (canvas.c): one black
    // pixel keeps the back dark.
    if (settings.backScreen === "dark") {
      return [{ type: "rectangle", id: "b_dark", x: 0, y: 0, width: 1, height: 1, fill: "solid", fill_colors: ["#000000FF"], border_width: 0, ...back }];
    }
    const s = scenes[scene];
    const count = `${scene + 1}/${scenes.length}`;
    const out: Element[] = [
      { type: "text", id: "b_title", text: "CHAOSBOX", font: "small", color: GREY, x: 4, y: 3, ...back },
      { type: "text", id: "b_count", text: count, font: "small", color: GREY, x: BACK_WIDTH - textWidth(count, "small"), y: 3, ...back },
      { type: "text", id: "b_name", text: s.name, font: "large", color: WHITE, x: 4, y: 14, ...back },
    ];
    if (settings.backScreen === "physics") {
      s.physics.forEach((line, i) => out.push({ type: "text", id: `b_line${i}`, text: line, font: "small", color: GREY, x: 4, y: 36 + i * 11, ...back }));
    }
    return out;
  }

  function remember(): void {
    remembering = undefined;
    try {
      localStorage.setItem(SCENE_KEY, scenes[scene].id);
    } catch (err) {
      report(err);
    }
  }

  /** Turns to `to`, shows it where its life has got to, and times the slideshow and the remembering afresh. */
  function turn(to: number): void {
    scene = (to + scenes.length) % scenes.length;
    start();
    if (remembering !== undefined) clearTimeout(remembering);
    remembering = setTimeout(remember, REMEMBER);
    slide();
  }

  /** The next scene on its own, every `nextScene` minutes, if the settings say so. */
  function slide(): void {
    if (slideshow !== undefined) clearTimeout(slideshow);
    slideshow = undefined;
    if (settings.nextScene <= 0 || scenes.length < 2) return;
    slideshow = setTimeout(() => {
      slideshow = undefined;
      if (!stopped) turn(scene + 1);
    }, settings.nextScene * 60_000);
  }

  /**
   * Queues the next piece of the scene's life every `pace`, from `delay` on. The app can't see where the player is;
   * the player runs a frame per timer tick, never ahead of 25 fps, and only falls behind under load, and it joins the
   * life a little behind (`start`): so the piece after the one the life is at now is never the one on screen, and
   * asking a little more often than pieces end puts a request in every piece. One that lands while another is still
   * pending replaces it, which does no harm, as every piece begins and ends at the hub.
   */
  function schedule(delay: number): void {
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      if (stopped) return;
      const now = Date.now();
      const longest = Math.max(...table().pieces.map((p) => lasts(p)));
      const i = live(scene, now, now + longest);
      draw([sceneElement(lives[scene].walk[i + 1].section, true)]);
      schedule(pace());
    }, delay);
  }

  /**
   * Shows the scene where its life has got to: part-way through a piece, by the last way in (every `entry` frames)
   * at or before that point, so the player is a moment behind the life, never ahead.
   */
  function start(): void {
    const now = Date.now();
    const { entry, tail, fps } = table();
    const i = live(scene, now);
    const life = lives[scene];
    const piece = life.walk[i];
    const into = ((now - life.starts[i]) / 1000) * fps;
    const k = Math.min(Math.floor(into / entry), Math.floor((piece.frames - tail) / entry));
    const section = k > 0 ? `${piece.section}e${k}` : piece.section;
    draw([sceneElement(section, false), ...backElements()]);
    schedule(lasts({ ...piece, frames: piece.frames - k * entry }) / 2);
  }

  const unbind = listen("input", (event) => {
    if (stopped) return;
    if (event.key === "encoder") {
      turn(scene + event.delta);
      return;
    }
    if (event.key === "back" && event.action === "short") {
      stopped = true;
      if (timer !== undefined) clearTimeout(timer);
      if (slideshow !== undefined) clearTimeout(slideshow);
      // Leaving: remember the scene now, if the wheel turned since it was last remembered.
      if (remembering !== undefined) {
        clearTimeout(remembering);
        remember();
      }
      // The unbind is the last handle: scheduled, so this handler returns first.
      setTimeout(unbind, 0);
    }
  });

  start();
  slide();
}

main();
