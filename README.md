# Chaosbox

Chaos in a box: nine physics simulations for the BUSY Bar, each driven by Lorenz's equations.

![Chaosbox's nine scenes, three seconds each, as the bar plays them](docs/scenes.png)

Chaosbox fills the BUSY Bar's 72×16 screen with nine living scenes:
- a fire on a bed of coals;
- aurora over a ridge of pines;
- surf at sunset;
- a lava lamp;
- a cherry bough in a gusty wind;
- a plasma globe;
- a black hole;
- sunlight on the floor of a pool;
- a starling murmuration.

None of it is drawn by hand or faked with noise. Each scene is a physical simulation, run offline and stored as exact frames. In every one, the thing that keeps it changing is Lorenz's convection (1963), the three equations that started chaos theory: they set the winds, the swell, the heat and the gusts.

## The scenes

| Scene | What moves it |
|---|---|
| **Hearth**<br><img src="docs/hearth.png" width="216" alt="Hearth"> | **Fuel and air.** Fuel burns in log-sized patches that flare and die down. The heat rises by buoyancy through incompressible Navier–Stokes (Stam's stable fluids). Lorenz's convection rolls the room's air, so the flames lean, gutter and surge, and embers ride the flow as they cool. |
| **Aurora**<br><img src="docs/aurora.png" width="216" alt="Aurora"> | **Shearing winds.** Curtains of light hang in upper air sheared by Lorenz-driven winds. The shear rolls up into Kelvin–Helmholtz waves that fold the curtains, which flare where the flow squeezes them. Each piece has its own mood: a quiet arc, a substorm, high red oxygen glow, pulsating patches or a storm of rays. |
| **Undertow**<br><img src="docs/undertow.png" width="216" alt="Undertow"> | **Swell over a sandbar.** Surf is the shallow-water (Saint-Venant) equations on a 128 m × 60 m beach: finite volumes, MUSCL and Heun, Rusanov fluxes with hydrostatic reconstruction, so water runs up the sand and drains back. The swell arrives in sets that Lorenz sizes and swings. Waves break over a sandbar with rip channels, and their foam is dragged back by the undertow. Each pixel is a ray from the eye, and the water mirrors the sky by Fresnel's law. |
| **Lava lamp**<br><img src="docs/lava.png" width="216" alt="Lava lamp"> | **Warmth from below.** Wax parcels, drawn as metaballs, warm over the heater, rise, cool and sink. The oil is Navier–Stokes, thick, and dragged by the wax. Lorenz moves and stirs the heater's warmth. |
| **Sakura**<br><img src="docs/sakura.png" width="216" alt="Sakura"> | **Gusts.** A cherry bough is grown by a stochastic L-system, tapering by Leonardo's rule. Its mechanics are XPBD, with every bend as stiff as a beam's, by the fourth power of its radius: boughs barely give and twigs whip. The wind is a Navier–Stokes wind tunnel gusting with Lorenz. Shed petals tumble away as bodies with lift. |
| **Plasma**<br><img src="docs/plasma.png" width="216" alt="Plasma"> | **Charge.** Filaments of ionised neon and argon are pulled straight by their current and pushed apart by Coulomb's law. They bow upwards as their hot gas rises. When Lorenz's convection flips, a fingertip touches the glass and the filaments bend to it and merge. |
| **Black hole**<br><img src="docs/blackhole.png" width="216" alt="Black hole"> | **Gravity.** Every pixel's rays are traced back through Schwarzschild spacetime as null geodesics, giving the lensed far side of the disc, the photon ring, the shadow and lensed stars. The disc glows as a Novikov–Thorne thin disc, Doppler-beamed and gravitationally redshifted. Its gas shears into spirals by Kepler's law, and flares go up when Lorenz flips. |
| **Pool**<br><img src="docs/pool.png" width="216" alt="Pool"> | **Wind on water.** The surface is travelling waves with deep water's dispersion (ω² = gk), as in Tessendorf's ocean rendering, raised by Lorenz's wind. Sunlight is refracted through the surface by Snell's law (n = 1.33) and photon-mapped onto the floor, which draws the moving net of caustics. |
| **Murmuration**<br><img src="docs/murmuration.png" width="216" alt="Murmuration"> | **A falcon.** A three-dimensional flock follows the StarDisplay model (Hemelrijk and Hildenbrandt). Each starling heeds its seven nearest neighbours (Ballerini et al., 2008) and turns by banking. When Lorenz flips, a peregrine attacks, and a dark agitation wave of banking birds runs through the flock, as filmed over Rome. |

The pictures are the bar's own frames, read back from the app's animation files (`npm run docs`). The back screen names the scene and the physics behind it.

## How it runs on a small bar

The bar can't run a fluid solver at 25 frames a second, so the physics runs ahead of time, in `tools/`, and the bar plays the results. To stop the result from looping like a GIF, it is played as a graph:
- **The hub.** Each scene has a *hub*: one moment of its simulation.
- **Pieces.** Each piece (6–27 seconds) starts at the hub and lives freely, with its own Lorenz weather. Then it is *steered* back to the hub through the physics itself, never by fading between images: fluid fields are pulled, birds paired with their nearest partners, wave phases turned the short way round. So any piece can follow any other, and every join is physics.
- **The order.** On the bar, each scene leads a life of its own. It picks piece after piece at random, never one of the last few, and keeps time by the clock even while it's off screen. Turn back to a scene and it is where it has got to, part-way through a piece, not back at the start.
- **The player.** The firmware's player switches pieces on the frame (`await_previous_end`).

Frames are stored exactly, without lossy compression: on LEDs in a dark room, even a one-level error shows as tearing.

## Using it

| Control | |
|---|---|
| Wheel | The next or previous scene |
| Back | Leave |

**Settings:**
- **Opens on:** the last scene you watched, a random one, or a scene of your choice.
- **Next scene:** only when you turn the wheel, or as a slideshow every 1, 5, 15 or 60 minutes.
- **Back screen:** the scene and its physics, its name only, or dark.
- **Scenes:** switch any of them off.

## Building

```sh
npm install
npm run anims    # simulate every scene into src/animations/ and src/graph.json (several minutes, all cores)
npm run build    # dist/app.vladisl0th.chaosbox.tgz
npm run app:install
```

Every `npm run anims` draws a new random seed, and the seed shapes the scenery: the bough, the ridge, the stars, the sandbar. The published build is seed `700776454`:

```sh
CHAOSBOX_SEED=700776454 npm run anims
```

`tools/scenes/` also holds seven more scenes that aren't in this build:
- a lightning storm (dielectric breakdown);
- fireflies (Mirollo–Strogatz);
- a slime mould (Jones's Physarum);
- coral (Gray–Scott);
- Belousov–Zhabotinsky spirals;
- rain on a window;
- a barred spiral galaxy.

Build them with `npm run anims -- --scenes storm,fireflies`.

The shared engine in `tools/engine.mjs`, which covers Lorenz, stable fluids and Euler–Lagrange bodies, is the same as in [Memento Mori](https://github.com/vladisl0th/busybar-memento-mori).

## License

MIT
