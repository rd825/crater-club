# CLAUDE.md

Guidance for Claude Code when working in this repository.

## What this is

Crater Club is a browser artillery game. This repository is the **React + TypeScript rebuild**: a
standard Vite project rooted here. It has a pure, DOM-free, deterministic game engine with a hybrid
render path (imperative canvas, React only for the shell) and thorough automated tests.

The original single-file vanilla game is **archived under [`legacy/`](legacy/)** (its own
`index.html`, `src/*.js` + `build.py`, Python tests, and a separate `CLAUDE.md`). It is not built
or shipped — it's kept for historical reference and side-by-side parity comparison. Don't edit it
for behavior changes; the live game is the React app at the root.

## Commands

```
npm install
npm run dev          # Vite dev server
npm run build        # typecheck + production bundle → dist/
npm run build:e2e    # production build with the __crater test hook exposed (used by Playwright)
npm run build:single # one-file dist/index.html (JS+CSS inlined) for a server-less static deploy
npm run preview      # serve the built bundle
npm run typecheck    # tsc --noEmit (strict)
npm run lint         # ESLint (typescript-eslint + react-hooks)
npm run test         # Vitest: pure-engine unit + integration tests
npm run test:coverage  # the same, with a v8 coverage report for src/engine + src/data
npm run balance      # ~20 min: measures every weapon in headless rounds → tests/balance/out/weapon-balance.md
npm run test:e2e     # Playwright: match matrix, playground, human input, resume, phone (touch), perf probe
```

One-time Playwright setup: `npx playwright install chromium`. CI runs typecheck + lint + unit +
e2e + build on push/PR (`.github/workflows/ci.yml`).

## Architecture

The engine is **pure, DOM-free, and deterministic** (seeded PRNG); the browser layers plug into it
through injected bridges, which is what lets a whole match run headless. The 120 Hz sim + canvas
render loop is imperative — React never re-renders in the hot loop.

```
src/
  data/      typed content tables (weapons, biomes, times, weather, levels, shapes, options)
  engine/    pure engine — constants, rng, math, grid, sim, mapgen, flow (streams, cave-ins, tides),
             color, types, bridge, and
             engine.ts: ONE Engine class = port of the vanilla c_play.js (turns, firing,
             projectiles, impact, damage, tanks, save/restore) + d_ai_loop.js (AI + sim loop) +
             b_world.js setup. Two module-level globals in the original (S = game, G = grid) are
             the engine's `S` / `G` fields.
  render/    imperative canvas: terrain.ts (shade cache), sprites.ts (+ weapon-icon DSL), draw.ts;
             ambient.ts (the living scenery: waterfalls, wildlife, sky effects; cosmetic only);
             glow.ts (optional WebGL bloom laid over the field)
  audio/     WebAudio sfx (implements AudioBridge); music.ts (optional music: loops the track in public/music/)
  game/      controller.ts (owns engine + renderer + rAF loop + input + settings + resume),
             store.ts (useSyncExternalStore), record.ts (lifetime record, weapon tallies, series,
             map codes, share text; pure), gamepad.ts (standard-layout pad → controller actions),
             touch.ts (swipe-aim maths, canvas label scale, the upright-phone rule; pure),
             back.ts (what the Back button does from each screen; pure)
  ui/        React shell: App, Hud (Scoreboard floating on the field + the Console rail under it,
             or the two phone grips beside it), Menu, Draft, Picker, GameOver, Crash, Help, Rotate,
             Pause (pause sheet during a match, Settings from setup), Codex (weapons + record);
             useDialog (focus-in + Tab trap for every overlay)
tests/
  unit/      Vitest — data, rng, grid, sim, impact (per-weapon), match, mechanics, resume,
             ai (solver fidelity, match tallies, beams always land), tracer-hiccup-snapshot
             (options, AI awareness, snapshot validation, turn timer, teams, id migration), record
             (lifetime record, winner flags, names, map codes, series), mapgen (terrain invariants
             across every biome/size/seat count), gamepad, environment (streams and waterfalls,
             cave-ins, tides, eruptions), touch (swipe aim, label scale, upright pause), back
  e2e/       Playwright — match matrix, playground, human, resume, perf (FAST time-warp shim),
             ui (dialogs, draft, pause/leave, crash recovery, how-to-play, share + record, glow,
             codex, series + map code, teams + timer),
             offline (service worker), mobile (its own Playwright project: touch + coarse
             pointer; the grips across phone sizes and safe-area insets, swipe aim, hold-to-repeat,
             hand and shaping popovers, portrait sheets and the rotate pause)
  visual/    visual-diff.mjs — screenshots this build vs legacy/index.html; reporting tool
  helpers/   headless match harness (FakeClock + runMatch)
```

### Key points to know before editing

- **Decoupling:** the engine calls `UIBridge` / `AudioBridge` / `Scheduler` (`engine/bridge.ts`)
  instead of touching the DOM, canvas, WebAudio, or wall-clock timers. Keep it that way — tests
  pass silent stubs. Content/tuning changes go in the `data/` tables, not code paths.
- **Determinism:** all randomness draws from a per-match seeded `Rng`. A fixed seed reproduces a
  match (asserted by `tests/unit/match.test.ts`). When changing engine code, preserve the exact
  order of RNG draws, or you'll perturb every seeded match.
- **AI solver = real flight:** `simShot()` flies the AI's imagined shots with the same helpers the
  live projectile step uses (`steer`, `rebound`, `startRoll`/`rollMove`), so the AI aims homing,
  rolling, skipping and hopping weapons with their true flight. Change a weapon's flight in those
  helpers and the AI follows; `tests/unit/ai.test.ts` asserts predicted hits really land. Burrowers
  (`simRunner`) are an estimate, except Booster Worm, which is replayed exactly.
- **Snapshot format `v: 5`:** `saveStable()` captures a resumable turn snapshot (grid RLE + tanks,
  plus the optional per-tank `stats` tallies shown on the final screen).
  `controller.ts` mirrors it to `localStorage` (menu "Resume last match") and also honors the
  `window.claude.hot` host bridge on boot.
- **Two RNGs:** gameplay draws from `rng`; purely cosmetic extras (the blast debris in
  `S.embers`) draw from `fx` and live in their own list, because several gameplay loops stop
  drawing once `S.parts` is full. Never put cosmetic particles in `S.parts` or draw them from `rng`.
- **Every tank starts dry:** `mapgen.dryPads()` raises an islet under any seat that a pond, river
  or lava lake has spread over, the caldera moves seats off its crater, and Islands always get a
  sea. `tests/unit/mapgen.test.ts` sweeps biome × size × seat count × seed for these.
- **Weapon ids were renamed** (`concrete`→`haymaker`, `spikepit`→`uppercut`, `snowcone`→
  `magmamortar`). `ID_ALIASES` in `data/weapons.ts` maps old ids when a save is restored; add to
  it whenever an id changes, and keep the tile icons in `render/sprites.ts` in step.
- **Flight icons are few, chosen by rule:** `flightIcon()` in `render/weapon-icons.ts` reads the
  weapon's spec: black holes fly a swirling disc; saws, the Frog, the Battery and the Phantom keep
  their own shape; anything else that bounces/rolls/skips flies a dark iron cannonball; everything
  else flies the same rocket. Beams, worms and the Sticks & Stones boulder are drawn by `draw.ts`
  itself. Don't go back to one bespoke icon per weapon. The cannonball is painted, not a
  silhouette: `weapon-art.ts` draws a turning iron surface (with a band in the tank's colour) and
  lays fixed lighting over it (`ballShade()`). The Battery tumbles as it flies.
- **Map codes:** the controller always picks the seed (`seedFromCode` of a typed or random code) and
  stores the code in `cfg.code`, so a result can be shared and replayed. Game N of a series uses
  `CODE-N`.
- **The field owns the window:** `controller.resize()` sizes `.fieldbox` in px to the largest W:H
  box that fits the stage (never `width:100%` + CSS max-height: that squashed the picture). The
  scoreboard floats inside that box; all controls are one rail (`.dock`, ~78px) below it, with the
  hand in a tray or, when `store.roomy`, a row of chips. `tests/e2e/ui.spec.ts` asserts the field
  takes over 85% of a 2000×1054 window. Nothing on the rail may change its width mid-turn (that
  re-wraps the rail and resizes the field): Cancel floats above Fire, and Fire holds the width of
  "Confirm" while Confirm shots is on. A mouse click on the rail hands focus back to the page so
  Space and the arrows keep working. `Renderer.plates` / `Renderer.meta` tell the canvas what the
  name-plates and the round readout cover so the aim readout, pennant and banner stay clear.
- **Phones get grips, by CSS alone:** under `(pointer:coarse) and (max-height:540px) and
  (orientation:landscape)` (the last block in `styles.css`) the Console's two halves (`.half.lhs`
  = Menu, shaping, weapon, drive; `.half.rhs` = angle, power, a tall Fire) become one 44px column
  down each side, and `.stage` gets side margins so `resize()` (which reads `clientWidth`) fits the
  field between them at full height. On the rail the halves are `display: contents` (never put that
  on `section.dock`: WebKit drops its landmark). On the grips Cancel floats over the field left of
  Fire, the hand tray and the shaping tools open beside the left grip (tools along the field's
  foot, where no tank stands), the loaded weapon's name moves to the meta plate (`.meta .loaded`),
  and Fire's word stays level and says Fire even when armed (the column is too narrow for
  "Confirm"; red and the field's "Tap Fire again" line show it's armed). Don't set it on end: it
  read as text that hadn't turned with the phone. One column a
  side is deliberate: on a phone the field is width-limited, so each px of grip is a px of field.
  `tests/e2e/mobile.spec.ts` checks 44px targets inside the safe area across six phone sizes.
- **Canvas labels scale on small fields:** `Renderer.ui = uiScale(cssW, W)` (1 on a big screen, up
  to 2.2) enlarges the aim readout, name tags, wind pennant, banner and damage numbers so a phone's
  labels stay readable; `tag()` takes a size and a scale. Desktop fields over ~1080px wide are
  unchanged.
- **Swipe aim on touch:** a finger anywhere on the field adjusts the aim from where it is, locked
  to one axis per swipe after 8px (`touch.lockAxis` / `relAim`: sideways turns the barrel, up and
  down sets power). A finger within 30 CSS px of the aim line's end (`aimEnd`, shared with the
  renderer) drags it directly, as a mouse does near the tank. Only the pointer that started the
  drag is followed. `setAim()` bumps the store only when a whole value changes. Angle and power
  buttons repeat while held (`useRepeat` in Hud.tsx, timed on the real clock).
- **An upright phone pauses a live match:** `checkUpright()` runs every frame through the pure
  `uprightStep()`: with no sheet open it pauses and shows the Rotate card; it only releases a pause
  it made (`uprightHeld`) and never over a sheet, so it can't undo Pause, the Picker or the Draft.
  Menus and sheets themselves work upright.
- **Back never leaves a game in progress:** the controller keeps one `history` guard entry on
  top of the page whenever Back has something to do (`back.wantsGuard`: everywhere but the bare
  setup screen) and, when Back pops it, does that instead (`back.backAction`): close the newest
  console popover (they register with `g.onBack()`), close a dismissible sheet, go from the
  result screen to setup, or pause the live match. `syncGuard()` re-pushes it each frame and drops
  it (`history.back()`, flagged `unwinding`) on the setup screen. Dismissible sheets (Pause, Help,
  Codex, Picker) also close with their ✕ (`CloseX`, sticky in the corner) and a tap on the
  backdrop (`useBackdropClose`: the press must start on the backdrop).
- **Balance by measurement:** weapon damage is tuned so measured damage per shot tracks `rating`
  (`npm run balance`; `BALANCE_IDS=a,b BALANCE_SEEDS=15` for a subset). Re-measure before and after
  changing a weapon; `docs/weapon-balance-baseline.md` has the first full run and the rebalance.
- **Guided shots go where they were aimed:** `launch()` gives every homing round a `tgt`: the
  rival its *unguided* flight would pass closest to (`aimedRival()`, no RNG). `steer()` flies for
  that tank and falls back to the nearest rival only once it is out (or a ghost beam has already
  gone through it). Don't go back to "nearest rival each tick": a shot lobbed over a near tank at
  a far one got dragged down onto the near one. `simShot()` goes through `launch()` too, so the AI
  aims with the same target. `tests/unit/targeting.test.ts` covers it.
- **Rebound Lasers are real beams** (`laser: true`): three straight 900 px/s beams that mirror off
  terrain, walls and ceiling with nothing lost (`rebound()`), drawn as a lingering zig-zag
  (`laserLeg()`, `Bolt.slow`). A laser has no gravity to bring it down, so it burns out at
  `BEAM_LIFE` like the guided beams.
- **Bombardment dives:** each follow-up missile is launched on a solved arc (gravity + wind) to a
  point above the first strike and then drops straight down (`diveX`), so all six land within a
  few px of it whatever the crater there looks like by then.
- **Wrecker jams its victim:** `jammed` (a per-tank turn counter like `rooted`) blocks both
  `startMove()` and `doShape()` for the victim's next turn and wears off after it.
- **Vacuum Cannon pulls toward the impact**, not the shooter: its target from any distance plus
  every other rival within 240px, none dragged past the spot.
- **Water conducts:** an electric strike that lands in or beside water (`wetAt()`) also shocks
  rivals standing in water within `CONDUCT` px (`conduct()`: Thunderhead, Battery, Zap Stix /
  Sparkatron skips, Electric Putty). Arc Coil's jump and Electric Putty's trigger reach
  `WET_REACH`× farther when either end is wet.
- **Maps are layered:** `genHeight()` lays each biome's base field, then `detail()` adds its
  landforms (hoodoos, crags, sea stacks, buttes, side cones, rilles); `features()` adds liquids,
  caves, buried `STONE` (replaces dirt only, so turf and pads are untouched) and winding tunnels
  (`tube()`). `newGame` then scales ground height to 90%. Keep new mapgen draws after the existing
  ones in each function.
- **Ground near a seat is drivable:** `ease()` caps the slope outward from each pad (0.6 for
  130px, then loosening until the biome's own ground takes over; it stops at a neighbour's pad).
  Pits, crags, hoodoos, sea stacks and the canyon butte are `oneWay()`: one sheer face, one ramp a
  tank can climb. Don't tunnel a pass under a free-standing spire: the grid has no physics for
  solid ground, so the top is left floating. `tests/unit/mapgen.test.ts` drives every tank on
  2-4 player maps and expects at least 60px of travel.
- **Caves and stone bridges:** `features()` digs `cave()`s (a level gallery into the foot of a cliff
  or hillside, open at one end, always ending in solid rock) and lays `span()`s (a turfed slab rim to
  rim over a pit or crater). `dropFloaters()` then deletes any ground not joined to bedrock, and
  `tests/unit/mapgen.test.ts` asserts nothing floats. The sealed `tube()` is now lava-only.
- **Running water is traced, not simulated:** each water spring has a `Stream` (`engine.streams`,
  derived, never saved): `flow.traceStream()` walks from the spring down through the grid as it is
  now (drop through air, run to the nearest lower ground within `REACH`), so blasting the cliff or
  cutting a channel re-routes it. `retrace()` runs every 6 ticks. The spring's turn-by-turn refill
  (`regenSources()`) lands where the stream ENDS, so a diverted stream floods somewhere new, up to
  the source's map-wide `cap`. A buried spring is plugged; in snow it freezes. Running water is wet
  (`wetAt()` / `inStream()`: it conducts, and douses a burning tank). The falls themselves come
  from `mapgen.waterfall()`: a bluff with a notched lip at the pond's edge, built only where it
  keeps clear of every seat (crowded maps get a seep on the bank instead).
- **Unsupported ground caves in:** `flow.collapse()` turns every solid cell no longer joined to
  bedrock (4-way, through ground or standing liquid) into `LOOSE` rubble, which the solver drops.
  `engine.caveIn()` runs it 12 ticks after any carve (`unsound`) and once more as a shot settles.
  Don't add a terrain-removing path that skips `this.carve` / `this.blob` without setting `unsound`.
- **The Islands have a tide:** `TIDE` (cells, by round: out, back, in, back) is applied by
  `turnTide()` when the round turns, via `flow.setSea()`. The level is a function of `S.round`, so
  a resumed match carries on from the right place. Rising fills everything open to the sky below
  the waterline (as the map's sea was first laid), so a crater dug below the tide line floods.
  12px is the most it moves; pads stand 42px up. Not in the playground.
- **The Caldera erupts:** `mountain()` (called from `hazard()`, on the last shot of a round) rumbles
  at the end of rounds 1, 4, 7... and erupts at the end of rounds 2, 5, 8... It throws two lava
  bombs (bits, no damage) only at hollows that will hold them, at least `ERUPT_CLEAR` px from every
  tank; with no hollow it is a show and nothing more. Not in the playground or the tracer round.
- **Scenery is render-only:** `render/ambient.ts` draws the streams (falls, mist, spray, rainbow),
  light on water, lava glow, the volcano's plume, birds, fireflies, fish, tumbleweeds, shooting
  stars, the aurora and sun shafts. It reads the engine and never writes to it, uses its own
  randomness, and under reduced motion draws only the still parts. Gameplay never depends on it.
- **Driving:** `MOVES` (3) drives a turn of `MOVE_PX` (48px; `MOVE_SNOW` in snow).
- **Shaping uses scale with match length:** `shapeUses()` gives each tool `floor(rounds / 3)` uses
  (7 rounds = 2; under 3 rounds = none; `HEALTH_SHAPES` in a last-tank-standing match).
  `usedShapes` holds one entry per use; ask `shapeLeft(t, tool)`, never `usedShapes.includes`.
- **Bridge follows the aim:** `bridgeLine()` runs from the tank's foot along the barrel, up or
  down, capped at `BRIDGE_TILT` (35°) so it can always be driven. The preview draws the same line.
- **Danger Rope / Magnablobs need a hit:** they only catch a rival within `p.r + SNARE_REACH` of
  where they land, not the nearest rival anywhere on the map.
- **Lock-on beams must connect:** a zero-gravity guided beam (Turbo Cannon, Neutron Beam) that
  misses its first pass used to orbit its target forever. `steer()` now tightens such a beam's turn
  once it has flown longer than any direct shot (`BEAM_DIRECT`), until its first hit; `stepProj`
  still retires any beam after `BEAM_LIFE` and any shot after `SHOT_LIFE` as a backstop. Keep both:
  a shot that never lands freezes the match in its flight phase.
- **Glow is a pure overlay:** `render/glow.ts` reads the finished 2D frame and paints blurred
  highlights on a second canvas (`#glow`, `mix-blend-mode: screen`). It never feeds back into the
  2D renderer or the engine, it is off by default (`settings.glow`), and any GL error just turns it
  off for the session.
- **Restore is all-or-nothing:** `restore()` runs `checkSnapshot()` first and throws before it
  touches `S`/`G`, so a bad save can never leave a half-built game. Add new snapshot fields as
  optional (older saves must still load) and validate anything `restore()` will index with.
- **Crashes surface, they don't freeze:** the controller wraps the frame loop, every scheduled turn
  step and the input entry points in `safely()`; an engine error stops the loop and opens the
  Crash overlay (resume from the last turn / back to setup). Don't add engine calls that bypass it.
- **Offline:** `public/sw.js` caches the app shell (network-first page, cache-first hashed assets).
  `controller.enableOffline()` registers it — production builds only, never dev or the e2e build
  (`tests/e2e/offline.spec.ts` turns it on itself). `public/_headers` sets Netlify headers.
- **Test hook:** `window.__crater` (the controller) is exposed only in `vite dev` and the e2e build
  (`import.meta.env.DEV || import.meta.env.MODE === 'e2e'`), never in a plain production `vite
  build`. The e2e `webServer` builds with `npm run build:e2e`.
- **e2e timing:** Playwright uses a FAST time-warp shim; long multi-tank *health* matches are the
  slow part (match length, not AI CPU — the AI solver was profiled at ~5 ms/frame). The per-test
  timeout is 300s for that reason.
- **Rebuild/retest after engine changes:** `npm run typecheck && npm run test` is the fast gate;
  the per-weapon impact test + the determinism test catch most regressions.

## Build model

Plain Vite — no custom build step. Path aliases (`@engine`, `@data`, `@render`, `@game`) are in
`vite.config.ts` + `tsconfig.json`. `public/fonts/` holds the self-hosted woff2 fonts (zero
external requests). `vite build --mode single` swaps in `vite-plugin-singlefile`.
