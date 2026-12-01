// The 100 weapons + Tracer. The first ~50 are the verbatim port of src/a_core.js:26-80; the
// rest are new weapons built by recombining the engine's existing mechanics (flags + impact
// `kind`s) with fresh tuning, fans and names — no new engine code, so they all stay deterministic.
// spec fields: r blast radius, dmg, danger (how far friends should stay), flight flags,
// one impact `kind`, or `self` for weapons that fire nothing.
// Design note: three mechanics were pulled and their engine code deleted — the boomerang flag
// (it came back onto the firer), the smoke kind (useless in PvP) and the plumb / vertical-drop
// flag (unaimable). Don't bring them back.
// The second fifty are modelled on real Pocket Tanks weapon packs; each has its own mechanic.

export type WeaponKind =
  | 'drill'
  | 'dirt'
  | 'strike'
  | 'fountain'
  | 'cracker'
  | 'sauce'
  | 'mole'
  | 'sink'
  | 'hop'
  | 'thump'
  | 'level'
  | 'arc'
  | 'steal'
  | 'hole'
  | 'swarm'
  | 'hiccup'
  | 'geyser'
  | 'thunder'
  | 'prism'
  | 'sticky'
  | 'saw'
  // ---- second-fifty kinds (Pocket Tanks packs) ----
  | 'shove' // displacement: move an enemy tank (sub-mode in `sh`)
  | 'quake' // a local heave: tanks near the impact are thrown straight up
  | 'build' // raise terrain/cover (sub-mode in `bd`)
  | 'carve' // remove terrain in a pattern (sub-mode in `cv`)
  | 'well' // tunnel/implode that pulls tanks in (sub-mode in `wl`)
  | 'elem' // lingering elemental hazard (sub-mode in `el`)
  | 'glue' // magnetized goo: root a tank in place
  | 'worm' // underground traveller (sub-mode in `wm`)
  | 'bombard' // cruise missiles called from the corners of the sky
  | 'berm' // raise a wide multi-hump mound of cover (Leveler)
  | 'concuss' // heavy blast that knocks rivals off their footing (Haymaker)
  | 'uppercut' // rising blast that punches one rival high into the air (Uppercut)
  | 'spinlaser';

export type SelfKind = 'bubble';

export interface WeaponSpec {
  r: number; // blast radius
  dmg: number; // base damage
  danger?: number; // how far friends should stay (AI self-safety)
  // flight / behavior flags
  split?: boolean;
  roll?: boolean;
  homing?: boolean;
  lock?: boolean; // hard lock-on homing (reliable beams) — vs the gentle, missable "assist" homing
  straight?: boolean;
  burst?: boolean;
  pierce?: boolean;
  walls?: boolean;
  chute?: boolean;
  ghost?: boolean;
  meta?: boolean; // encore / mystery
  coin?: boolean; // Coin Toss: on-impact coin flip that triples damage when it lands golden
  tracer?: boolean;
  bounce?: number;
  grow?: number;
  skip?: number;
  hops?: number;
  bore?: number;
  boreR?: number;
  kind?: WeaponKind;
  self?: SelfKind;
  // ---- second-fifty sub-modes & flags (Pocket Tanks packs) ----
  sh?: 'fling' | 'vacuum' | 'knock' | 'sinker' | 'bump' | 'wreck' | 'rope' | 'push' | 'flip';
  bd?: 'sandstone' | 'towers';
  cv?: 'strip' | 'sandblast';
  wl?: 'chasm' | 'gravity';
  el?: 'goo' | 'spark' | 'putty' | 'mud' | 'purge' | 'matter';
  tint?: string; // override projectile colour (e.g. rocky brown for Sticks & Stones)
  wm?: 'booster' | 'wiggle' | 'boring';
  rollpow?: boolean; // roller whose damage scales with how far it rolls (builds momentum down hills)
  battery?: boolean; // drops a lightning bolt at every bounce
  zap?: boolean; // leaves lightning bolts as it skips / bounces
  laser?: boolean; // a true mirror bounce: no gravity hop, nothing lost off terrain, walls or ceiling
  grind?: boolean; // a surface disc that grinds THROUGH tanks instead of stopping (Flywheel)
  warp?: boolean; // warheads wrap around the left/right screen edges (Warp Missiles)
  beam?: boolean; // draw the flight path as a glowing energy beam on impact
  rise?: boolean; // raise the firer onto high ground as it fires (Upheaval)
  wall?: boolean; // raise a rampart around the firer, then fire a normal shell (Rampart)
  line?: number; // launch a vertical line of N shells flying in formation (Flying Wall)
}

export interface Weapon {
  name: string;
  desc: string;
  rating?: number; // every drafted weapon has one; Tracer (never drafted) omits it
  spec: WeaponSpec;
  fan?: number[]; // angle offsets in degrees
  pellets?: number;
  repeat?: number;
  gap?: number;
  jitter?: number;
}

export const WEAPONS: Record<string, Weapon> = {
  shell: { name: 'Shell', desc: 'A plain shell with a medium blast.', rating: 2, spec: { r: 44, dmg: 26 } },
  heavy: { name: 'Heavy Shell', desc: 'A wide blast that forgives a near miss.', rating: 3.2, spec: { r: 68, dmg: 34 } },
  crater: { name: 'Crater Maker', desc: 'A huge blast. Mind your own tank.', rating: 4.5, spec: { r: 115, dmg: 44, danger: 150 } },
  three: { name: 'Three-Way', desc: 'Three shells in a narrow fan.', rating: 3.4, spec: { r: 36, dmg: 17 }, fan: [-6, 0, 6] },
  scatter: { name: 'Scattershot', desc: 'Six small pellets in a loose spread.', rating: 2.6, spec: { r: 22, dmg: 10 }, pellets: 6 },
  cluster: { name: 'Cluster', desc: 'Splits into six bomblets at the top of its arc.', rating: 3.6, spec: { r: 32, dmg: 14, split: true, danger: 130 } },
  bouncer: { name: 'Bouncer', desc: 'Blasts, then bounces three times, bigger each time.', rating: 3.2, spec: { r: 28, dmg: 11, bounce: 3, grow: 9, danger: 90 } },
  roller: { name: 'Roller', desc: 'Rolls downhill until it meets a tank or a dip.', rating: 3, spec: { r: 46, dmg: 28, roll: true } },
  driller: { name: 'Driller', desc: 'Blasts, drills a deep shaft, then blows a cave.', rating: 3.2, spec: { r: 48, dmg: 28, kind: 'drill' } },
  dirt: { name: 'Dirt Dump', desc: 'Dumps loose dirt that buries whatever is below.', rating: 2.4, spec: { r: 0, dmg: 0, kind: 'dirt', danger: 70 } },
  strike: { name: 'Airstrike', desc: 'Marks a spot, then seven bombs fall on it.', rating: 4, spec: { r: 14, dmg: 5, kind: 'strike', danger: 160 } },
  fountain: { name: 'Fountain', desc: 'Bursts and throws eight bomblets back into the air.', rating: 3.2, spec: { r: 26, dmg: 9, kind: 'fountain', danger: 140 } },
  cracker: { name: 'Firecracker', desc: 'Seven blasts march forward, cutting a trench.', rating: 3.2, spec: { r: 30, dmg: 12, kind: 'cracker', danger: 110 } },
  needle: { name: 'Needle', desc: 'Pierces thin cover. Tiny blast, heavy direct hit.', rating: 3, spec: { r: 14, dmg: 58, bore: 36, boreR: 3 } },
  homer: { name: 'Homer', desc: 'Curves toward the rival you aimed at.', rating: 3.8, spec: { r: 38, dmg: 24, homing: true } },
  sauce: { name: 'Hot Sauce', desc: 'Splashes lava that pools. Tanks left in it burn.', rating: 3.2, spec: { r: 30, dmg: 16, kind: 'sauce', danger: 90 } },
  rail: { name: 'Rail Slug', desc: 'Flies straight through terrain until it hits a tank.', rating: 3, spec: { r: 30, dmg: 34, straight: true, bore: 100000, boreR: 6 } },
  skipper: { name: 'Skipper', desc: 'Skips three times, then explodes.', rating: 3, spec: { r: 50, dmg: 30, skip: 3 } },
  mole: { name: 'Mole', desc: 'Tunnels sideways and blows up at a tank.', rating: 3.2, spec: { r: 46, dmg: 30, kind: 'mole' } },
  sink: { name: 'Sinkhole', desc: 'Removes the ground under it, leaving a wide pit.', rating: 2.4, spec: { r: 60, dmg: 12, kind: 'sink', danger: 100 } },
  cointoss: { name: 'Coin Toss', desc: 'A coin flip: gold hits for triple damage.', rating: 3, spec: { r: 40, dmg: 18, coin: true } },
  hop: { name: 'Hop Shell', desc: 'Moves your tank to where it lands. Hit a tank to swap.', rating: 1.5, spec: { r: 0, dmg: 0, kind: 'hop' } },
  thump: { name: 'Thumper', desc: 'A shockwave that throws tanks sideways. No crater.', rating: 2.8, spec: { r: 150, dmg: 16, kind: 'thump' } },
  airburst: { name: 'Airburst', desc: 'Bursts above ground and sprays nine pellets down.', rating: 3.4, spec: { r: 22, dmg: 10, burst: true, danger: 120 } },
  boomer: { name: 'Grenade', desc: 'Bounces once, then blasts where it settles.', rating: 2.8, spec: { r: 50, dmg: 27, bounce: 1, grow: 10, danger: 80 } },
  daisy: { name: 'Daisy Cutter', desc: 'A huge blast that shaves the ground flat.', rating: 4, spec: { r: 74, dmg: 38, kind: 'level', danger: 160 } },
  buster: { name: 'Bunker Buster', desc: 'Digs deep before it blows, hollowing out a cave.', rating: 3.4, spec: { r: 64, dmg: 34, pierce: true } },
  leveler: { name: 'Leveler', desc: 'Raises a wide berm of earth for cover.', rating: 2.6, spec: { r: 60, dmg: 14, kind: 'berm', danger: 120 } },
  arc: { name: 'Arc Coil', desc: 'After the blast, a spark jumps to two nearby tanks.', rating: 3.6, spec: { r: 30, dmg: 22, kind: 'arc' } },
  swipe: { name: 'Pickpocket', desc: 'A direct hit takes 15 from them and gives it to you.', rating: 3.2, spec: { r: 28, dmg: 14, kind: 'steal' } },
  marbles: { name: 'Marbles', desc: 'Four light rollers that fan out and roll downhill.', rating: 3, spec: { r: 28, dmg: 6, roll: true }, fan: [-7, -2.5, 2.5, 7] },
  double: { name: 'Double Tap', desc: 'Two shells, one after the other, on the same spot.', rating: 3.2, spec: { r: 42, dmg: 20 }, repeat: 2, gap: 0.3, jitter: 0 },
  stutter: { name: 'Stutter Gun', desc: 'Eight small rounds in a quick, shaky burst.', rating: 3, spec: { r: 18, dmg: 8 }, repeat: 8, gap: 0.1, jitter: 1.6 },
  hole: { name: 'Black Hole', desc: 'Eats the ground, pulls tanks in, then explodes.', rating: 3.9, spec: { r: 60, dmg: 26, kind: 'hole', danger: 210 } },
  swarm: { name: 'Hornet Nest', desc: 'Releases eight hornets that chase the nearest rival.', rating: 3.2, spec: { r: 20, dmg: 6, kind: 'swarm', danger: 90 } },
  hiccup: { name: 'Hiccup Gas', desc: 'Tanks it gasses get angle and power flipped next shot.', rating: 2.6, spec: { r: 20, dmg: 6, kind: 'hiccup', danger: 90 } },
  bubble: { name: 'Soap Bubble', desc: 'Fires nothing. Shields you from the next hit.', rating: 1.6, spec: { r: 0, dmg: 0, self: 'bubble' } },
  lift: { name: 'Mortar', desc: 'A heavy shell with a wide blast.', rating: 3, spec: { r: 60, dmg: 32, danger: 70 } },
  geyser: { name: 'Geyser', desc: 'Erupts water, floods the hole and tosses the tank it hits.', rating: 2.8, spec: { r: 36, dmg: 14, kind: 'geyser' } },
  thunder: { name: 'Thunderhead', desc: 'Calls four lightning strikes around where it lands.', rating: 3.4, spec: { r: 14, dmg: 5, kind: 'thunder', danger: 170 } },
  nuke: { name: 'Nuke', desc: 'A compact blast with the heaviest damage in the game.', rating: 4.6, spec: { r: 50, dmg: 60, danger: 110 } },
  pinball: { name: 'Pinball', desc: 'Bounces off the side walls. Try a bank shot.', rating: 2.8, spec: { r: 46, dmg: 28, walls: true } },
  chute: { name: 'Parachute Bomb', desc: 'Drifts down on the wind by parachute. Enormous blast.', rating: 3.6, spec: { r: 76, dmg: 34, chute: true } },
  prism: { name: 'Prism', desc: 'Hangs in the air and fires nine rays into the ground.', rating: 3.2, spec: { r: 12, dmg: 8, kind: 'prism', danger: 150 } },
  sticky: { name: 'Sticky Bomb', desc: 'Sticks, then blows after the next tank fires. Huge blast.', rating: 3.4, spec: { r: 88, dmg: 40, kind: 'sticky' } },
  phantom: { name: 'Phantom', desc: 'Flies straight through hills, hitting every rival in line.', rating: 3.6, spec: { r: 24, dmg: 32, ghost: true, straight: true } },
  saw: { name: 'Buzzsaw', desc: 'Cuts along the surface and through walls to a tank.', rating: 2.8, spec: { r: 30, dmg: 24, kind: 'saw' } },
  frog: { name: 'Frog', desc: 'Hops three times toward the nearest rival, then blows.', rating: 3.2, spec: { r: 38, dmg: 22, hops: 3 } },
  encore: { name: 'Encore', desc: 'Repeats the last weapon anyone fired.', rating: 2.8, spec: { r: 44, dmg: 26, meta: true } },
  mystery: { name: 'Mystery Box', desc: 'Becomes a random weapon when fired.', rating: 2.6, spec: { r: 44, dmg: 26, meta: true } },

  // ---- the second fifty: Pocket Tanks packs, every one its own mechanic ----
  // Displacement — move the enemy
  fling: { name: 'Fling', desc: 'Slingshots the nearest rival across the map.', rating: 3.2, spec: { r: 30, dmg: 14, kind: 'shove', sh: 'fling' } },
  vacuum: { name: 'Vacuum Cannon', desc: 'Sucks nearby rivals up and in toward where it lands.', rating: 3.3, spec: { r: 28, dmg: 12, kind: 'shove', sh: 'vacuum' } },
  knockback: { name: 'Knockback', desc: 'Hammers the nearest rival down into a pit.', rating: 3.3, spec: { r: 30, dmg: 20, kind: 'shove', sh: 'knock' } },
  wrecker: { name: 'Wrecker', desc: 'Slams a rival about. It can’t drive or shape next turn.', rating: 3.4, spec: { r: 30, dmg: 24, kind: 'shove', sh: 'wreck' } },
  bumprockets: { name: 'Bump Rockets', desc: 'Five small rockets that shove every tank nearby.', rating: 3.2, spec: { r: 18, dmg: 8, kind: 'shove', sh: 'bump', danger: 80 }, pellets: 5 },
  quake: { name: 'Earthquake', desc: 'Throws every other tank nearby up. Closer falls harder.', rating: 3.4, spec: { r: 40, dmg: 14, kind: 'quake', danger: 120 } },
  sinker: { name: 'Sinker', desc: 'Drives the nearest rival deep into the ground.', rating: 3.2, spec: { r: 30, dmg: 16, kind: 'shove', sh: 'sinker' } },

  // Seek, ricochet & grind (no self-movement)
  mineshaft: { name: 'Mineshaft', desc: 'Homes in on a rival, blasts, then drills straight down.', rating: 3.5, spec: { r: 46, dmg: 28, kind: 'drill', homing: true } },
  warpmissiles: { name: 'Warp Missiles', desc: 'Two missiles that wrap around the map edges.', rating: 3.4, spec: { r: 34, dmg: 22, warp: true }, fan: [-4, 4] },
  ricochetrifle: { name: 'Ricochet Rifle', desc: 'A straight shot that ricochets off every surface.', rating: 3.2, spec: { r: 26, dmg: 26, straight: true, walls: true, skip: 6 } },
  flywheel: { name: 'Flywheel', desc: 'A heavy disc that grinds through tanks and terrain.', rating: 3.5, spec: { r: 38, dmg: 24, kind: 'saw', grind: true } },
  icicles: { name: 'Icicles', desc: 'Five ice blades that curve toward the rival you aimed at.', rating: 3.3, spec: { r: 20, dmg: 4, homing: true }, fan: [-8, -4, 0, 4, 8] },

  // Terrain build — raise cover
  rampart: { name: 'Rampart', desc: 'Raises a wall under you, then fires from the top.', rating: 3, spec: { r: 44, dmg: 26, wall: true } },
  haymaker: { name: 'Haymaker', desc: 'A solid blast that knocks nearby rivals off their feet.', rating: 3.4, spec: { r: 46, dmg: 28, kind: 'concuss', danger: 120 } },
  sandstone: { name: 'Sandstone', desc: 'Hardens into a dome of cover where it lands.', rating: 2.2, spec: { r: 24, dmg: 6, kind: 'build', bd: 'sandstone' } },
  grenadetowers: { name: 'Grenade Towers', desc: 'Raises two walls that lob grenades as they build.', rating: 3.3, spec: { r: 40, dmg: 18, kind: 'build', bd: 'towers', danger: 90 } },

  // Ground attacks that still deal damage
  matterblaster: { name: 'Matter Blaster', desc: 'Pulls in nearby dirt, then lets go in one enormous blast.', rating: 4, spec: { r: 72, dmg: 42, kind: 'elem', el: 'matter', danger: 130 } },
  uppercut: { name: 'Uppercut', desc: 'Punches the nearest rival high into the air.', rating: 3.4, spec: { r: 34, dmg: 20, kind: 'uppercut', danger: 90 } },
  stripmine: { name: 'Strip Mine', desc: 'A wide wave that strips the surface and scours tanks.', rating: 3.1, spec: { r: 36, dmg: 20, kind: 'carve', cv: 'strip', danger: 100 } },
  sandblast: { name: 'Sand Blast', desc: 'A fast wave of sand that erodes terrain and scours tanks.', rating: 3, spec: { r: 28, dmg: 16, kind: 'carve', cv: 'sandblast' } },
  backflip: { name: 'Backflip', desc: 'Sends the nearest rival spinning through the air.', rating: 3.3, spec: { r: 28, dmg: 18, kind: 'shove', sh: 'flip' } },
  chasm: { name: 'Chasm', desc: 'Tunnels down, then opens a pit that drags tanks in.', rating: 3.9, spec: { r: 62, dmg: 25, kind: 'well', wl: 'chasm', danger: 200 } },
  gravity: { name: 'Gravity Grenade', desc: 'Tosses the nearest rival up, then drags tanks into a pit.', rating: 3.8, spec: { r: 54, dmg: 10, kind: 'well', wl: 'gravity', danger: 170 } },

  // Elemental & lingering hazards
  gammagoo: { name: 'Gamma Goo', desc: 'Melts terrain into a puddle that burns anything in it.', rating: 3.4, spec: { r: 34, dmg: 16, kind: 'elem', el: 'goo', danger: 100 } },
  sparkstorm: { name: 'Spark Storm', desc: 'Flings burning metal that sticks and smoulders.', rating: 3.3, spec: { r: 26, dmg: 12, kind: 'elem', el: 'spark', danger: 110 } },
  putty: { name: 'Electric Putty', desc: 'Lobs electric clay that zaps any tank that comes near.', rating: 3.3, spec: { r: 30, dmg: 18, kind: 'elem', el: 'putty', danger: 90 } },
  mudrunner: { name: 'Mudrunner', desc: 'A stream bursts up through the ground in a flood of mud.', rating: 3, spec: { r: 38, dmg: 16, kind: 'elem', el: 'mud' } },
  purge: { name: 'Barrier-Be-Gone', desc: 'Pops rival shields and sets them alight for two turns.', rating: 3.2, spec: { r: 30, dmg: 14, kind: 'elem', el: 'purge' } },

  // Status & control
  magnablobs: { name: 'Magnablobs', desc: 'Glues the rival it lands on. It can’t drive next turn.', rating: 3, spec: { r: 26, dmg: 10, kind: 'glue', danger: 60 } },
  magmamortar: { name: 'Magma Mortar', desc: 'Three molten shells that scatter lava. Linger and burn.', rating: 3.3, spec: { r: 20, dmg: 12, kind: 'sauce', danger: 110 }, pellets: 3 },
  dangerrope: { name: 'Danger Rope', desc: 'Lassos the rival it lands on and drags it toward you.', rating: 3.3, spec: { r: 24, dmg: 16, kind: 'shove', sh: 'rope' } },

  // Auto-target energy (easy to aim)
  turbocannon: { name: 'Turbo Cannon', desc: 'Three bolts that lock on your target, through any hill.', rating: 3.7, spec: { r: 20, dmg: 6, straight: true, homing: true, lock: true, ghost: true, beam: true }, repeat: 3, gap: 0.14, jitter: 0 },
  neutron: { name: 'Neutron Beam', desc: 'Locks a rival and pierces every tank and hill between.', rating: 3.9, spec: { r: 24, dmg: 30, straight: true, ghost: true, homing: true, lock: true, beam: true } },
  howitzer: { name: 'Howitzer', desc: 'A guided shell that digs in before it blows.', rating: 3.6, spec: { r: 40, dmg: 24, homing: true, lock: true, pierce: true, beam: true } },
  displacer: { name: 'Displacer Beam', desc: 'Passes through dirt and shoves back every tank it touches.', rating: 3.2, spec: { r: 24, dmg: 10, straight: true, bore: 100000, boreR: 5, kind: 'shove', sh: 'push', beam: true } },
  upheaval: { name: 'Upheaval', desc: 'Rise out of cover, then fire a beam that falls on a rival.', rating: 3.5, spec: { r: 34, dmg: 24, homing: true, lock: true, ghost: true, rise: true, beam: true } },
  spinlasers: { name: 'Spin Lasers', desc: 'Bouncing spheres that laser any rival they can see.', rating: 3.4, spec: { r: 22, dmg: 10, kind: 'spinlaser', walls: true, danger: 80 } },

  // Bounce & ricochet
  zapstix: { name: 'Zap Stix', desc: 'A skipping bolt that zaps whatever it passes.', rating: 3.2, spec: { r: 24, dmg: 16, skip: 3, zap: true } },
  sparkatron: { name: 'Sparkatron', desc: 'Ricochets off every surface, sparking as it goes.', rating: 3.1, spec: { r: 26, dmg: 16, walls: true, skip: 2, zap: true } },
  rebound: { name: 'Rebound Lasers', desc: 'Three straight lasers that mirror off terrain and walls.', rating: 3.1, spec: { r: 24, dmg: 19, straight: true, beam: true, laser: true, walls: true, bounce: 4, danger: 80 }, fan: [-6, 0, 6] },
  battery: { name: 'Battery', desc: 'Bounces, throwing lightning and fire at every hop.', rating: 3.4, spec: { r: 28, dmg: 16, bounce: 3, grow: 4, battery: true, danger: 90 } },

  // Underground worms
  boosterworm: { name: 'Booster Worm', desc: 'A rocket worm that flies and digs, then blows.', rating: 3.3, spec: { r: 34, dmg: 22, kind: 'worm', wm: 'booster' } },
  wiggleworm: { name: 'Wiggle Worm', desc: 'Tunnels underground toward the nearest rival.', rating: 3.5, spec: { r: 34, dmg: 26, kind: 'worm', wm: 'wiggle' } },
  boring: { name: 'Boring Missiles', desc: 'Three drills that burrow and erupt under a rival.', rating: 3.3, spec: { r: 24, dmg: 12, kind: 'worm', wm: 'boring', danger: 90 }, pellets: 3 },

  // Multi-projectile formations
  nailgun: { name: 'Nail Gun', desc: 'Five steel spikes that pierce terrain and tanks.', rating: 3.4, spec: { r: 18, dmg: 20, straight: true, bore: 120, boreR: 3 }, fan: [-5, -2.5, 0, 2.5, 5] },
  flyingwall: { name: 'Flying Wall', desc: 'Five shells that fly out in a spreading line.', rating: 3.3, spec: { r: 28, dmg: 14, straight: true, line: 5, danger: 90 } },
  bombardment: { name: 'Bombardment', desc: 'A first strike, then six missiles dive on the same spot.', rating: 3.8, spec: { r: 30, dmg: 8, kind: 'bombard', danger: 160 } },
  sixshooter: { name: 'Six Shooter', desc: 'Six rapid bullets that skip once, then explode.', rating: 3.2, spec: { r: 26, dmg: 14, skip: 1 }, repeat: 6, gap: 0.12, jitter: 1.5 },
  sticksstones: { name: 'Sticks & Stones', desc: 'Three boulders that tumble downhill and crush tanks.', rating: 3.3, spec: { r: 34, dmg: 8, roll: true, tint: '#b2855a' }, pellets: 3 },

  // Special
  bumperbowling: { name: 'Bumper Bowling', desc: 'Rolls downhill, hitting harder the farther it rolls.', rating: 3.3, spec: { r: 40, dmg: 18, roll: true, rollpow: true } },
};

export const WEAPON_IDS = Object.keys(WEAPONS);

/** Weapon ids that were renamed to match their names. A saved match may still hold the old ones;
 *  restore() maps them through this table. */
export const ID_ALIASES: { [old: string]: string } = { concrete: 'haymaker', spikepit: 'uppercut', snowcone: 'magmamortar' };
export const KINDS = WEAPON_IDS.length;
export const MYSTERY_POOL = WEAPON_IDS.filter((id) => id !== 'encore' && id !== 'mystery');

export const TRACER: Weapon = {
  name: 'Tracer',
  desc: 'Five free ranging shots in a fan. Flags mark where each lands. No damage.',
  fan: [-10, -5, 0, 5, 10],
  spec: { r: 0, dmg: 0, tracer: true },
};
