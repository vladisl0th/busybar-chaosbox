# Chaosbox

**Chaos in a box: nine living physics simulations for the BUSY Bar. Procedurally generated, every pixel of them.**

<p align="center">
  <img src="docs/blackhole.gif" width="720" alt="A black hole: its accretion disc lensed over and under the shadow, one side beamed bright">
</p>

Nobody drew a single frame of Chaosbox. Every scene is **procedurally generated**: grown by code from a random seed,
then brought to life by the equations of physics (fluids, waves, light, flight), with Lorenz's chaos keeping each one
changing. The scenery itself comes from the seed: build it again and you get a new bough, a new ridge of pines, new
stars, a new sandbar.

- **Procedural, top to bottom.** Scenery, weather and motion all follow from one seed. Nothing is hand-drawn, filmed
  or faked with noise.
- **Real physics.** Navier–Stokes fluids, shallow-water surf, beam mechanics, Coulomb's law, light traced through
  curved spacetime, a 3D starling flock.
- **Driven by chaos.** In every scene, Lorenz's convection (1963), the three equations that started chaos theory, sets
  the winds, the swell, the heat and the gusts.
- **It never loops.** Each scene is cut into many pieces that can follow one another in any order, and the bar plays
  them as an ever-changing path. Come back tomorrow and it is somewhere new.

## The nine scenes

### Hearth
A fire on a bed of coals. Fuel flares and dies down in log-sized patches, flames lean and roll along the ceiling with
the room's air, and embers ride the flow as they cool.

<img src="docs/hearth.gif" width="720" alt="Hearth: flames over glowing coals">

### Aurora
Curtains of light over a ridge of pines. Winds in the upper air shear against each other, folding the curtains into
waves that flare where they are squeezed. Each night has its own mood, from a quiet arc to a storm of rays.

<img src="docs/aurora.gif" width="720" alt="Aurora: green curtains over pines">

### Undertow
Surf at sunset, seen from the beach. Sets of swell break over a sandbar, run up the sand and drain back, and the foam
is dragged out by the undertow. The water mirrors the sky.

<img src="docs/undertow.gif" width="720" alt="Undertow: waves breaking under a sunset sky">

### Lava lamp
Wax warms over the heater, rises, cools and sinks through thick oil, its blobs stretching, pinching apart and
running together.

<img src="docs/lava.gif" width="720" alt="Lava lamp: orange wax in purple oil">

### Sakura
A cherry bough in a gusty spring wind. Boughs barely give, branches sway and twigs whip, and every gust sheds petals
that tumble away.

<img src="docs/sakura.gif" width="720" alt="Sakura: blossoming branches against a blue sky">

### Plasma
A plasma globe. Filaments of charged gas push each other apart, bow upwards and fork as they reach for the glass,
glowing argon's violet near the electrode and neon's orange-pink at the tips. Now and then a fingertip touches the
glass and draws them together.

<img src="docs/plasma.gif" width="720" alt="Plasma: forking filaments, violet to orange, in a globe">

### Black hole
Light from the accretion disc, bent through curved spacetime: the far side of the disc lensed over the top, the
photon ring, the shadow. The side coming towards you blazes brighter, and flares go up near the innermost orbit.

<img src="docs/blackhole.gif" width="720" alt="Black hole with a lensed accretion disc">

### Pool
Sunlight on the floor of a swimming pool. The wind ripples the surface, and the surface bends the light into a moving
net of caustics.

<img src="docs/pool.gif" width="720" alt="Pool: caustics on a tiled floor">

### Murmuration
1,500 starlings over a reed bed at dusk. When a falcon strikes, a dark wave of banking birds runs through the
flock.

<img src="docs/murmuration.gif" width="720" alt="Murmuration: a dark flock against the dusk sky">

The back screen names the scene and the physics behind it.

## How it's generated

1. **A seed.** Each build draws a random 31-bit seed, and every random choice follows from it: the shape of the
   bough (a stochastic L-system), the ridge and the stars, the sandbar, the weather. The published build is seed
   `700776454`.
2. **The simulations.** On a computer, `tools/` runs each scene's physics from that seed at 25 frames a second.
3. **The pieces.** Each scene has a *hub*, one moment of its simulation. Every piece (6 to 27 seconds) starts at the
   hub, lives freely with its own weather, then is *steered* back to the hub through the physics itself, never by
   fading between pictures: fluids are pulled, birds paired with their nearest partners, wave phases turned the short
   way round. So any piece can follow any other, and every join is physics.
4. **The bar.** It picks piece after piece at random (never one of the last few) and switches on the exact frame.
   Each scene keeps time even while it's off screen, so it has moved on when you come back.

Frames are stored exactly, with no lossy compression: on LEDs in a dark room, even a one-level error shows as tearing.

## The mathematics

Every scene's motion comes from **Lorenz's convection**, integrated with fourth-order Runge–Kutta, 0.03 time units a
frame:

```math
\dot x = \sigma (y - x), \qquad \dot y = x(\rho - z) - y, \qquad \dot z = xy - \beta z, \qquad \sigma = 10,\ \rho = 28,\ \beta = \tfrac{8}{3}
```

**Hearth, Lava lamp, Sakura's wind: incompressible Navier–Stokes**, solved by Stam's stable fluids (semi-Lagrangian
advection, viscous diffusion, then a pressure projection). The force **f** is the heat's buoyancy plus Lorenz's
rolls, whose temperature field pushes the air up and down:

```math
\frac{\partial \mathbf u}{\partial t} + (\mathbf u \cdot \nabla)\mathbf u = -\nabla p + \nu \nabla^2 \mathbf u + \mathbf f, \qquad \nabla \cdot \mathbf u = 0
```

**Undertow: the shallow-water (Saint-Venant) equations** for depth h, velocity **u** and seabed b, on a 128 m × 60 m
beach. It uses finite volumes, MUSCL with Heun steps and Rusanov fluxes, and hydrostatic reconstruction, so the water
runs up dry sand:

```math
\frac{\partial h}{\partial t} + \nabla \cdot (h\mathbf u) = 0, \qquad \frac{\partial (h\mathbf u)}{\partial t} + \nabla \cdot \left(h\,\mathbf u \otimes \mathbf u + \tfrac12 g h^2 \mathbf I\right) = -g h \nabla b
```

**Lava lamp: metaballs.** The wax is wherever the parcels' fields add up to one:

```math
\varphi(\mathbf x) = \sum_i \frac{r_i^2}{\lvert \mathbf x - \mathbf x_i \rvert^2 + 0.6} \ \ge\ 1
```

**Sakura: a beam-stiff tree.**
- The bough tapers by Leonardo's rule: a branch's cross-section is its children's, r² = Σ rᵢ².
- It moves by XPBD, and each joint's bending stiffness grows as the fourth power of its radius, k ∝ E·I ∝ r⁴, so
  twigs whip while the boughs barely give.
- Air drag goes with the square of the speed through the air.

**Plasma: Coulomb's law and dielectric breakdown.** The filaments carry like charge and push each other apart,
F = k q₁q₂ / r², while their current pulls them straight and their hot gas bows them upwards.

They fork as a spark does, by the dielectric breakdown model (Niemeyer, Pietronero and Wiesmann, 1984):
1. Every other frame, the potential φ in the globe is solved from Laplace's equation, with the electrode and the
   filaments at 0 and the glass at 1.
2. Branches grow from each filament's outer part, one grid step at a time. Each step goes to a neighbouring point i,
   chosen with probability as its potential to the power η, so they fork and reach for the glass where the field is
   strongest.

```math
\nabla^2 \varphi = 0, \qquad P(i) = \frac{\varphi_i^{\,\eta}}{\sum_j \varphi_j^{\,\eta}}
```

**Black hole: Schwarzschild null geodesics.** Every pixel's ray is traced backwards through curved spacetime with
r_s = 1 (h is the ray's angular momentum):

```math
\ddot{\mathbf x} = -\frac{3}{2}\, h^2\, \frac{\mathbf x}{\lvert \mathbf x \rvert^5}, \qquad \mathbf h = \mathbf x \times \dot{\mathbf x}
```

The disc glows as Novikov–Thorne's thin disc, brightest just outside the innermost stable orbit (r = 3 r_s). Each
ray's light is scaled by g⁴, Doppler beaming with gravitational redshift. The gas turns at Kepler's Ω = √(GM / r³),
so clumps wind into spirals:

```math
F(r) \propto r^{-3}\left(1 - \sqrt{r_{\text{in}} / r}\right), \qquad I_{\text{seen}} = g^4\, I_{\text{emitted}}
```

**Pool: deep-water waves and refraction.** The surface is travelling waves with deep water's dispersion, as in
Tessendorf's ocean rendering, and sunlight is bent at the surface by Snell's law (n = 1.33). It is then photon-mapped
onto the floor:

```math
\omega^2 = g k, \qquad n_1 \sin\theta_1 = n_2 \sin\theta_2
```

**Murmuration: the StarDisplay model** (Hemelrijk and Hildenbrandt).
- Each starling heeds its seven nearest neighbours, however far away they are (Ballerini et al., 2008): it keeps
  clear of them, flies as they fly and closes on them.
- It turns by banking, its lift tipped into the turn.
- When Lorenz's roll flips, a peregrine attacks, and the escape manoeuvre spreads from bird to bird as a wave.

## Using it

| Control | Action |
|---|---|
| **Wheel** | Next or previous scene |
| **Back** | Exit |

| Setting | Choices |
|---|---|
| **Opens on** | The last scene you watched, a random one, or a scene of your choice |
| **Next scene** | Only when you turn the wheel, or a slideshow every 1, 5, 15 or 60 minutes |
| **Back screen** | The scene and its physics, its name only, or dark |
| **Scenes** | Switch any of them off |

## Building

```sh
npm install
npm run anims    # simulate every scene into src/animations/ (several minutes, all cores): a new seed each time
npm run build    # dist/app.vladisl0th.chaosbox.tgz
npm run app:install
```

To rebuild the published scenery exactly:

```sh
CHAOSBOX_SEED=700776454 npm run anims
```

The engine in `tools/engine.mjs` (Lorenz, stable fluids and Euler–Lagrange bodies) grew out of the effects of
[Memento Mori](https://github.com/vladisl0th/busybar-memento-mori).

## License

MIT
