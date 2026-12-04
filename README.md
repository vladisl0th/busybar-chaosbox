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

The back screen names the scene and the mathematics behind it.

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

Every scene's motion comes from **[Lorenz's convection](https://en.wikipedia.org/wiki/Lorenz_system)**, the system that started
[chaos theory](https://en.wikipedia.org/wiki/Chaos_theory), integrated with fourth-order [Runge–Kutta](https://en.wikipedia.org/wiki/Runge%E2%80%93Kutta_methods), 0.03 time units
a frame:

```math
\dot x = \sigma (y - x), \qquad \dot y = x(\rho - z) - y, \qquad \dot z = xy - \beta z, \qquad \sigma = 10,\ \rho = 28,\ \beta = \tfrac{8}{3}
```

**Hearth, Lava lamp, Sakura's wind: incompressible [Navier–Stokes](https://en.wikipedia.org/wiki/Navier%E2%80%93Stokes_equations)**, solved by
[Stam's stable fluids](https://www.dgp.toronto.edu/public_user/stam/reality/Research/pdf/ns.pdf) (semi-Lagrangian
advection, viscous diffusion, then a pressure projection). The force **f** is the heat's buoyancy plus Lorenz's
rolls, whose temperature field pushes the air up and down:

```math
\frac{\partial \mathbf u}{\partial t} + (\mathbf u \cdot \nabla)\mathbf u = -\nabla p + \nu \nabla^2 \mathbf u + \mathbf f, \qquad \nabla \cdot \mathbf u = 0
```

**Aurora: a shear layer and [Kelvin–Helmholtz](https://en.wikipedia.org/wiki/Kelvin%E2%80%93Helmholtz_instability) waves.** The upper air is driven
towards a tanh shear, one way above and the other below, as strong as Lorenz's X; the shear rolls up into waves.
Each curtain is a line carried by the flow, and it flares where the flow along it squeezes it (u, v the air's
velocity, y_c the curtain's height, b its brightness):

```math
U(y) = U_0 \tanh\frac{y - y_0}{\delta},\ \ U_0 \propto X(t), \qquad \frac{\partial y_c}{\partial t} + u\,\frac{\partial y_c}{\partial x} = v, \qquad \frac{\partial b}{\partial t} + u\,\frac{\partial b}{\partial x} \propto \max\!\left(0, -\frac{\partial u}{\partial x}\right)
```

**Undertow: the [shallow-water (Saint-Venant) equations](https://en.wikipedia.org/wiki/Shallow_water_equations)** for depth h, velocity **u** and
seabed b, on a 128 m × 60 m beach. It uses finite volumes, [MUSCL](https://en.wikipedia.org/wiki/MUSCL_scheme) with Heun steps and Rusanov fluxes,
and hydrostatic reconstruction, so the water runs up dry sand. The water mirrors the sky by the
[Fresnel equations](https://en.wikipedia.org/wiki/Fresnel_equations).

```math
\frac{\partial h}{\partial t} + \nabla \cdot (h\mathbf u) = 0, \qquad \frac{\partial (h\mathbf u)}{\partial t} + \nabla \cdot \left(h\,\mathbf u \otimes \mathbf u + \tfrac12 g h^2 \mathbf I\right) = -g h \nabla b
```

**Lava lamp: [metaballs](https://en.wikipedia.org/wiki/Metaballs).** The wax is wherever the parcels' fields add up to one:

```math
\varphi(\mathbf x) = \sum_i \frac{r_i^2}{\lvert \mathbf x - \mathbf x_i \rvert^2 + 0.6} \ \ge\ 1
```

**Sakura: a beam-stiff tree.** The bough is grown by a stochastic [L-system](https://en.wikipedia.org/wiki/L-system) and tapers by Leonardo's
rule: a branch's cross-section is its children's together. It moves by
[small-step XPBD](https://matthias-research.github.io/pages/publications/XPBD.pdf).
- Every joint holds its rest angle, C = θ − θ_rest, as stiffly as its compliance α allows. A beam's bending
  stiffness is E·I, with I growing as the fourth power of the radius, so twigs whip while boughs barely give.
- In each of 20 substeps of length h, each joint's nodes j (inverse masses w_j) move by:

```math
r_{\text{parent}}^2 = \sum_i r_i^2, \qquad \Delta\lambda = \frac{-C}{\sum_j w_j \lvert \nabla_j C \rvert^2 + \alpha / h^2}, \qquad \Delta\mathbf x_j = w_j\, \nabla_j C\, \Delta\lambda, \qquad \alpha = \frac{L}{E I},\ \ I \propto r^4
```

The air [drags](https://en.wikipedia.org/wiki/Drag_equation) on each piece by the square of its speed through it, taken implicitly so the
lightest twig stays stable. Shed petals are free bodies by the [Euler–Lagrange equations](https://en.wikipedia.org/wiki/Euler%E2%80%93Lagrange_equation),
with y downwards: drag towards the wind, gravity less buoyancy, a flat plate's lift across the relative wind, and a
spin that follows the air's vorticity ω:

```math
\frac{d\mathbf v}{dt} = -k\,\lvert \mathbf v - \mathbf u \rvert (\mathbf v - \mathbf u), \qquad (m + m_a)\,\ddot{\mathbf x} = -c\,(\dot{\mathbf x} - \mathbf u) + (m - m_f)\,\mathbf g + \mathbf Q_{\text{lift}}, \qquad I\ddot\theta = -c_\theta \left(\dot\theta - \tfrac{\omega}{2}\right)
```

**Plasma: [Coulomb's law](https://en.wikipedia.org/wiki/Coulomb%27s_law) and [dielectric breakdown](https://en.wikipedia.org/wiki/Dielectric_breakdown_model).** The filaments
carry like charge and push each other apart, F = k q₁q₂ / r², while their current pulls them straight and their hot
gas bows them upwards.

They fork as a spark does, by the dielectric breakdown model (Niemeyer, Pietronero and Wiesmann, 1984):
1. Every other frame, the potential φ in the globe is solved from [Laplace's equation](https://en.wikipedia.org/wiki/Laplace%27s_equation), with
   the electrode and the filaments at 0 and the glass at 1.
2. Branches grow from each filament's outer part, one grid step at a time. Each step goes to a neighbouring point i,
   chosen with probability as its potential to the power η, so they fork and reach for the glass where the field is
   strongest.

```math
\nabla^2 \varphi = 0, \qquad P(i) = \frac{\varphi_i^{\,\eta}}{\sum_j \varphi_j^{\,\eta}}
```

**Black hole: [Schwarzschild null geodesics](https://en.wikipedia.org/wiki/Schwarzschild_geodesics).** Every pixel's ray is traced backwards
through curved spacetime with r_s = 1 (h is the ray's angular momentum):

```math
\ddot{\mathbf x} = -\frac{3}{2}\, h^2\, \frac{\mathbf x}{\lvert \mathbf x \rvert^5}, \qquad \mathbf h = \mathbf x \times \dot{\mathbf x}
```

The [accretion disc](https://en.wikipedia.org/wiki/Accretion_disk) glows as Novikov–Thorne's thin disc, brightest just outside the innermost
stable orbit (r = 3 r_s). Each ray's light is scaled by g⁴: [Doppler beaming](https://en.wikipedia.org/wiki/Relativistic_beaming) with
[gravitational redshift](https://en.wikipedia.org/wiki/Gravitational_redshift). The gas turns at [Kepler's](https://en.wikipedia.org/wiki/Kepler%27s_laws_of_planetary_motion)
Ω = √(GM / r³), so clumps wind into spirals:

```math
F(r) \propto r^{-3}\left(1 - \sqrt{r_{\text{in}} / r}\right), \qquad I_{\text{seen}} = g^4\, I_{\text{emitted}}
```

**Pool: deep-water waves and refraction.** The surface is travelling waves with deep water's
[dispersion](https://en.wikipedia.org/wiki/Dispersion_(water_waves)), as in Tessendorf's ocean rendering, and sunlight is bent at the surface by
[Snell's law](https://en.wikipedia.org/wiki/Snell%27s_law) (n = 1.33). It is then photon-mapped onto the floor, which draws the
[caustics](https://en.wikipedia.org/wiki/Caustic_(optics)):

```math
\omega^2 = g k, \qquad n_1 \sin\theta_1 = n_2 \sin\theta_2
```

**Murmuration: the StarDisplay model** (Hemelrijk and Hildenbrandt), a three-dimensional relative of
[boids](https://en.wikipedia.org/wiki/Boids) and [flocking](https://en.wikipedia.org/wiki/Flocking_(behavior)).
- Each starling heeds its seven nearest neighbours N₇, however far away they are (Ballerini et al., 2008): it keeps
  clear of those nearer than r_c, flies as they fly and closes on them, and the roost draws the flock round.
- It turns as a bird does, by [banking](https://en.wikipedia.org/wiki/Banked_turn): the sideways part of its steering sets the bank φ* it rolls
  towards, and its lift, tipped by the bank, turns it. Along its heading it holds a starling's speed, v₀ = 10 m/s.
- When Lorenz's roll flips, a peregrine attacks. A bird that sees two of its seven escaping escapes too, a moment
  later, so a dark band of banking birds runs through the flock.

```math
\mathbf F_i = -w_s \!\!\sum_{j \in N_7(i),\ r_{ij} < r_c}\!\! \left(1 - \frac{r_{ij}}{r_c}\right) \hat{\mathbf r}_{ij} + w_a \left(\langle \mathbf v_j \rangle - \mathbf v_i\right) + w_c \left\langle \mathbf x_j - \mathbf x_i \right\rangle + \mathbf F_{\text{roost}}
```

```math
\varphi^* = \arctan\frac{F_\perp}{g}, \qquad \dot\varphi = k_r\,(\varphi^* - \varphi), \qquad a_\perp = g \tan\varphi, \qquad a_\parallel = k_v\,(v_0 - \lvert \mathbf v \rvert)
```

### Further reading

Visual explanations of the ideas underneath, from 3Blue1Brown:
- [Differential equations, a tourist's guide](https://www.3blue1brown.com/lessons/differential-equations): systems
  like Lorenz's, phase space, and why such motion can be chaotic.
- [Divergence and curl](https://www.3blue1brown.com/lessons/divergence-and-curl): the language of fluid flow, and what
  ∇·**u** = 0 in Navier–Stokes means.
- [But what is a partial differential equation?](https://www.3blue1brown.com/lessons/pdes) and
  [Solving the heat equation](https://www.3blue1brown.com/lessons/heat-equation): the Laplacian ∇², whose steady state
  is the Laplace equation the plasma's branches grow in.
- [Snell's law proof using springs](https://www.3blue1brown.com/lessons/snells-law) and
  [Answering viewer questions about refraction](https://www.3blue1brown.com/lessons/refractive-index-questions): why
  light bends at the pool's surface.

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
