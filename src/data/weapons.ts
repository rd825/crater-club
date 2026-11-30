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
  shell: { name: 'Shell', desc: 'One honest round. Leaves a crater a tank can sit in.', rating: 2, spec: { r: 44, dmg: 26 } },
  heavy: { name: 'Heavy Shell', desc: 'A wide blast that forgives a near miss and throws dirt everywhere.', rating: 3.2, spec: { r: 68, dmg: 34 } },
  crater: { name: 'Crater Maker', desc: 'Removes a tenth of the map. Mind your own tank.', rating: 4.5, spec: { r: 115, dmg: 44, danger: 150 } },
  three: { name: 'Three-Way', desc: 'Three shells fanned 6° apart.', rating: 3.4, spec: { r: 36, dmg: 17 }, fan: [-6, 0, 6] },
  scatter: { name: 'Scattershot', desc: 'Six pellets in a loose spread that pock the ground.', rating: 2.6, spec: { r: 22, dmg: 10 }, pellets: 6 },
  cluster: { name: 'Cluster', desc: 'Splits into six bomblets at the top of its arc.', rating: 3.6, spec: { r: 32, dmg: 14, split: true, danger: 130 } },
  bouncer: { name: 'Bouncer', desc: 'Explodes, hops, and explodes again three more times, bigger each time.', rating: 3.2, spec: { r: 28, dmg: 11, bounce: 3, grow: 9, danger: 90 } },
  roller: { name: 'Roller', desc: 'Lands, then rolls downhill and into tunnels until it meets a tank or a dip.', rating: 3, spec: { r: 46, dmg: 28, roll: true } },
  driller: { name: 'Driller', desc: 'Blasts where it lands, bores a shaft far down, then blows a cave at the bottom. Anything underground comes out.', rating: 3.2, spec: { r: 48, dmg: 28, kind: 'drill' } },
  dirt: { name: 'Dirt Dump', desc: 'Drops a truckload of loose dirt that pours down and buries whatever is under it.', rating: 2.4, spec: { r: 0, dmg: 0, kind: 'dirt', danger: 70 } },
  strike: { name: 'Airstrike', desc: 'Marks a spot, then seven bombs carpet it from above.', rating: 4, spec: { r: 14, dmg: 5, kind: 'strike', danger: 160 } },
  fountain: { name: 'Fountain', desc: 'Bursts on impact and throws eight bomblets back into the air.', rating: 3.2, spec: { r: 26, dmg: 9, kind: 'fountain', danger: 140 } },
  cracker: { name: 'Firecracker', desc: 'Seven blasts march forward from where it lands, cutting a trench.', rating: 3.2, spec: { r: 30, dmg: 12, kind: 'cracker', danger: 110 } },
  needle: { name: 'Needle', desc: 'Punches through thin cover. Tiny blast, heavy damage on a direct hit.', rating: 3, spec: { r: 14, dmg: 58, bore: 36, boreR: 3 } },
  homer: { name: 'Homer', desc: 'Curves toward the rival you aimed at on the way down.', rating: 3.8, spec: { r: 38, dmg: 24, homing: true } },
  sauce: { name: 'Hot Sauce', desc: 'Splashes real lava that runs downhill and pools. A tank that ends its turn in lava burns.', rating: 3.2, spec: { r: 30, dmg: 16, kind: 'sauce', danger: 90 } },
  rail: { name: 'Rail Slug', desc: 'Flies dead straight and tears through any terrain in its path until it reaches a tank or flies off the map.', rating: 3, spec: { r: 30, dmg: 34, straight: true, bore: 100000, boreR: 6 } },
  skipper: { name: 'Skipper', desc: 'Skips three times, chipping the ground at each touch, then goes off.', rating: 3, spec: { r: 50, dmg: 30, skip: 3 } },
  mole: { name: 'Mole', desc: 'Digs a real tunnel sideways through the ground and blows up when it reaches a tank.', rating: 3.2, spec: { r: 46, dmg: 30, kind: 'mole' } },
  sink: { name: 'Sinkhole', desc: 'The ground under it simply goes away, leaving a wide pit.', rating: 2.4, spec: { r: 60, dmg: 12, kind: 'sink', danger: 100 } },
  cointoss: { name: 'Coin Toss', desc: 'Flip a coin downrange: lands golden and it hits for triple, otherwise an honest shot.', rating: 3, spec: { r: 40, dmg: 18, coin: true } },
  hop: { name: 'Hop Shell', desc: 'Moves your tank to where it lands. Hit a tank and you trade places.', rating: 1.5, spec: { r: 0, dmg: 0, kind: 'hop' } },
  thump: { name: 'Thumper', desc: 'A huge shockwave that leaves the ground alone and throws tanks sideways.', rating: 2.8, spec: { r: 150, dmg: 16, kind: 'thump' } },
  airburst: { name: 'Airburst', desc: 'Pops just above the ground and sprays nine pellets downward.', rating: 3.4, spec: { r: 22, dmg: 10, burst: true, danger: 120 } },
  boomer: { name: 'Grenade', desc: 'Lobs over cover, bounces once a little bigger, and blasts where it settles.', rating: 2.8, spec: { r: 50, dmg: 27, bounce: 1, grow: 10, danger: 80 } },
  daisy: { name: 'Daisy Cutter', desc: 'One enormous overpressure blast that shaves a huge swath of ground flat and flattens any tank caught on it.', rating: 4, spec: { r: 74, dmg: 38, kind: 'level', danger: 160 } },
  buster: { name: 'Bunker Buster', desc: 'Drives deep into the ground before it goes off and hollows out a cave.', rating: 3.4, spec: { r: 64, dmg: 34, pierce: true } },
  leveler: { name: 'Leveler', desc: 'Heaves up a wide three-humped berm of earth — instant cover across a whole stretch of ground.', rating: 2.6, spec: { r: 60, dmg: 14, kind: 'berm', danger: 120 } },
  arc: { name: 'Arc Coil', desc: 'After the blast, a spark jumps to the next two tanks in reach.', rating: 3.6, spec: { r: 30, dmg: 22, kind: 'arc' } },
  swipe: { name: 'Pickpocket', desc: 'A direct hit takes 15 from them and gives it to you.', rating: 3.2, spec: { r: 28, dmg: 14, kind: 'steal' } },
  marbles: { name: 'Marbles', desc: 'Four light rollers that fan out and chase the slope.', rating: 3, spec: { r: 28, dmg: 6, roll: true }, fan: [-7, -2.5, 2.5, 7] },
  double: { name: 'Double Tap', desc: 'Two shells on the same line. The second lands in the crater of the first.', rating: 3.2, spec: { r: 42, dmg: 20 }, repeat: 2, gap: 0.3, jitter: 0 },
  stutter: { name: 'Stutter Gun', desc: 'Eight small rounds in a quick, shaky burst that chews through cover.', rating: 3, spec: { r: 18, dmg: 8 }, repeat: 8, gap: 0.1, jitter: 1.6 },
  hole: { name: 'Black Hole', desc: 'Opens a singularity that eats the ground and hauls tanks into the middle, then pops hard.', rating: 3.9, spec: { r: 60, dmg: 26, kind: 'hole', danger: 210 } },
  swarm: { name: 'Hornet Nest', desc: 'Cracks open and releases eight hornets that chase the nearest rival. Ground stops them.', rating: 3.2, spec: { r: 20, dmg: 6, kind: 'swarm', danger: 90 } },
  hiccup: { name: 'Hiccup Gas', desc: 'Any tank caught in the cloud fires its next shot inverted: mirrored angle and flipped power.', rating: 2.6, spec: { r: 20, dmg: 6, kind: 'hiccup', danger: 90 } },
  bubble: { name: 'Soap Bubble', desc: 'Fires nothing. Wraps your tank in a bubble that blocks the next hit entirely, then pops.', rating: 1.6, spec: { r: 0, dmg: 0, self: 'bubble' } },
  lift: { name: 'Mortar', desc: 'A heavy shell with a wide, reliable blast where it drops.', rating: 3, spec: { r: 60, dmg: 32, danger: 70 } },
  geyser: { name: 'Geyser', desc: 'Erupts real water, floods the hole, and throws the tank it hits into the air.', rating: 2.8, spec: { r: 36, dmg: 14, kind: 'geyser' } },
  thunder: { name: 'Thunderhead', desc: 'Calls four lightning strikes somewhere around where it lands.', rating: 3.4, spec: { r: 14, dmg: 5, kind: 'thunder', danger: 170 } },
  nuke: { name: 'Nuke', desc: 'The big one. A compact blast that hits harder than anything else on the field.', rating: 4.6, spec: { r: 50, dmg: 60, danger: 110 } },
  pinball: { name: 'Pinball', desc: 'Bounces off the side walls of the map. Try a bank shot.', rating: 2.8, spec: { r: 46, dmg: 28, walls: true } },
  chute: { name: 'Parachute Bomb', desc: 'Opens a chute at the top of its arc and drifts down on the wind. Enormous blast.', rating: 3.6, spec: { r: 76, dmg: 34, chute: true } },
  prism: { name: 'Prism', desc: 'Hangs in the air and burns nine light rays down into the ground.', rating: 3.2, spec: { r: 12, dmg: 8, kind: 'prism', danger: 150 } },
  sticky: { name: 'Sticky Bomb', desc: 'Sticks where it lands and goes off after the next tank fires. Huge blast, time to drive away.', rating: 3.4, spec: { r: 88, dmg: 40, kind: 'sticky' } },
  phantom: { name: 'Phantom', desc: 'Flies dead straight — through hills and through tank after tank, striking every rival on its line.', rating: 3.6, spec: { r: 24, dmg: 32, ghost: true, straight: true } },
  saw: { name: 'Buzzsaw', desc: 'Cuts a trench along the surface and straight through walls until it reaches a tank.', rating: 2.8, spec: { r: 30, dmg: 24, kind: 'saw' } },
  frog: { name: 'Frog', desc: 'Lands with a pop, then hops three times toward the nearest rival and blows up.', rating: 3.2, spec: { r: 38, dmg: 22, hops: 3 } },
  encore: { name: 'Encore', desc: 'Repeats the last weapon anyone fired.', rating: 2.8, spec: { r: 44, dmg: 26, meta: true } },
  mystery: { name: 'Mystery Box', desc: 'Turns into a random weapon the moment you fire it.', rating: 2.6, spec: { r: 44, dmg: 26, meta: true } },

  // ---- the second fifty: Pocket Tanks packs, every one its own mechanic ----
  // Displacement — move the enemy
  fling: { name: 'Fling', desc: 'Slingshots the nearest rival off across the terrain.', rating: 3.2, spec: { r: 30, dmg: 14, kind: 'shove', sh: 'fling' } },
  vacuum: { name: 'Vacuum Cannon', desc: 'A space-age vacuum that grabs the nearest rival and hurls it up and toward you.', rating: 3.3, spec: { r: 28, dmg: 12, kind: 'shove', sh: 'vacuum' } },
  knockback: { name: 'Knockback', desc: 'Hammers the nearest rival down into a pit punched out from under its treads.', rating: 3.3, spec: { r: 30, dmg: 20, kind: 'shove', sh: 'knock' } },
  wrecker: { name: 'Wrecker', desc: 'Grabs the struck tank and slams it back and forth.', rating: 3.4, spec: { r: 30, dmg: 24, kind: 'shove', sh: 'wreck' } },
  bumprockets: { name: 'Bump Rockets', desc: 'A barrage of little rockets that shove every tank nearby, skittering them across the ground.', rating: 3.2, spec: { r: 18, dmg: 8, kind: 'shove', sh: 'bump', danger: 80 }, pellets: 5 },
  quake: { name: 'Earthquake', desc: 'The ground heaves where it lands and throws every other tank nearby straight up — the closer they stand, the harder the fall.', rating: 3.4, spec: { r: 40, dmg: 14, kind: 'quake', danger: 120 } },
  sinker: { name: 'Sinker', desc: 'Drives the nearest rival deep into the ground and buries it.', rating: 3.2, spec: { r: 30, dmg: 16, kind: 'shove', sh: 'sinker' } },

  // Seek, ricochet & grind (no self-movement)
  mineshaft: { name: 'Mineshaft', desc: 'Homes in over a rival, blasts where it lands, then drills straight down to root out anyone dug in.', rating: 3.5, spec: { r: 46, dmg: 28, kind: 'drill', homing: true } },
  warpmissiles: { name: 'Warp Missiles', desc: 'Warheads that wrap around the edges of the map for a shot from the blind side.', rating: 3.4, spec: { r: 34, dmg: 22, warp: true }, fan: [-4, 4] },
  ricochetrifle: { name: 'Ricochet Rifle', desc: 'A zero-gravity sniper round that ricochets off every surface it meets.', rating: 3.2, spec: { r: 26, dmg: 26, straight: true, walls: true, skip: 6 } },
  flywheel: { name: 'Flywheel', desc: 'A heavy disc that grinds straight through tanks and terrain alike.', rating: 3.5, spec: { r: 38, dmg: 24, kind: 'saw', grind: true } },
  icicles: { name: 'Icicles', desc: 'A fan of ice blades that curve in and slice toward the rival you aimed at.', rating: 3.3, spec: { r: 20, dmg: 4, homing: true }, fan: [-8, -4, 0, 4, 8] },

  // Terrain build — raise cover
  rampart: { name: 'Rampart', desc: 'Raise a wall, climb it, and fire a shell from the high ground in one move.', rating: 3, spec: { r: 44, dmg: 26, wall: true } },
  haymaker: { name: 'Haymaker', desc: 'A heavy concussion shell: a solid blast that knocks every rival nearby clean off their footing — mind the fall.', rating: 3.4, spec: { r: 46, dmg: 28, kind: 'concuss', danger: 120 } },
  sandstone: { name: 'Sandstone', desc: 'A sand-and-chemical slurry that hardens into a dome of cover where it lands.', rating: 2.2, spec: { r: 24, dmg: 6, kind: 'build', bd: 'sandstone' } },
  grenadetowers: { name: 'Grenade Towers', desc: 'Raises two walls that lob live grenades while they build.', rating: 3.3, spec: { r: 40, dmg: 18, kind: 'build', bd: 'towers', danger: 90 } },

  // Ground attacks that still deal damage
  matterblaster: { name: 'Matter Blaster', desc: 'Draws the surrounding dirt into a core, then lets go in one enormous energy blast.', rating: 4, spec: { r: 72, dmg: 42, kind: 'elem', el: 'matter', danger: 130 } },
  uppercut: { name: 'Uppercut', desc: 'A rising blast that punches the nearest rival high into the air — the landing does the rest.', rating: 3.4, spec: { r: 34, dmg: 20, kind: 'uppercut', danger: 90 } },
  stripmine: { name: 'Strip Mine', desc: 'A wide wave of sand that strips the surface away and scours every tank standing on it.', rating: 3.1, spec: { r: 36, dmg: 20, kind: 'carve', cv: 'strip', danger: 100 } },
  sandblast: { name: 'Sand Blast', desc: 'A high-speed wave of sand that erodes the terrain and scours tanks.', rating: 3, spec: { r: 28, dmg: 16, kind: 'carve', cv: 'sandblast' } },
  backflip: { name: 'Backflip', desc: 'Catches the nearest rival and sends it spinning end-over-end through the air.', rating: 3.3, spec: { r: 28, dmg: 18, kind: 'shove', sh: 'flip' } },
  chasm: { name: 'Chasm', desc: 'Tunnels underground, then opens a gaping hole that drags tanks together and crushes them.', rating: 3.9, spec: { r: 62, dmg: 25, kind: 'well', wl: 'chasm', danger: 200 } },
  gravity: { name: 'Gravity Grenade', desc: 'Bursts just above the ground, hurls the nearest rival skyward, then collapses into a well of rubble that drags tanks in and crushes them.', rating: 3.8, spec: { r: 54, dmg: 10, kind: 'well', wl: 'gravity', danger: 170 } },

  // Elemental & lingering hazards
  gammagoo: { name: 'Gamma Goo', desc: 'Melts the terrain into a glowing radioactive puddle that burns anything in it.', rating: 3.4, spec: { r: 34, dmg: 16, kind: 'elem', el: 'goo', danger: 100 } },
  sparkstorm: { name: 'Spark Storm', desc: 'Flings burning chunks of magnetic metal that stick to the ground and smoulder.', rating: 3.3, spec: { r: 26, dmg: 12, kind: 'elem', el: 'spark', danger: 110 } },
  putty: { name: 'Electric Putty', desc: 'Lobs blocks of electrified wet clay that zap any tank that comes near.', rating: 3.3, spec: { r: 30, dmg: 18, kind: 'elem', el: 'putty', danger: 90 } },
  mudrunner: { name: 'Mudrunner', desc: 'An underground stream bursts up through the ground in a muddy deluge.', rating: 3, spec: { r: 38, dmg: 16, kind: 'elem', el: 'mud' } },
  purge: { name: 'Barrier-Be-Gone', desc: 'Pops the shield of every rival in the blast and sets them alight: they burn for two turns unless rain puts it out.', rating: 3.2, spec: { r: 30, dmg: 14, kind: 'elem', el: 'purge' } },

  // Status & control
  magnablobs: { name: 'Magnablobs', desc: 'Magnetized goo glues the rival it lands on in place — it can’t drive next turn.', rating: 3, spec: { r: 26, dmg: 10, kind: 'glue', danger: 60 } },
  magmamortar: { name: 'Magma Mortar', desc: 'A salvo of three molten shells that burst where they land and scatter real lava across a wide stretch — linger in it and burn.', rating: 3.3, spec: { r: 20, dmg: 12, kind: 'sauce', danger: 110 }, pellets: 3 },
  dangerrope: { name: 'Danger Rope', desc: 'An electrified rope lassos the rival it lands on and drags it toward you.', rating: 3.3, spec: { r: 24, dmg: 16, kind: 'shove', sh: 'rope' } },

  // Auto-target energy (easy to aim)
  turbocannon: { name: 'Turbo Cannon', desc: 'Three fast energy bolts in quick succession; each auto-centres on the rival you aimed at and phases through any hill in the way.', rating: 3.7, spec: { r: 20, dmg: 6, straight: true, homing: true, lock: true, ghost: true, beam: true }, repeat: 3, gap: 0.14, jitter: 0 },
  neutron: { name: 'Neutron Beam', desc: 'An unstoppable beam that locks a rival and pierces every tank and hill between.', rating: 3.9, spec: { r: 24, dmg: 30, straight: true, ghost: true, homing: true, lock: true, beam: true } },
  howitzer: { name: 'Howitzer', desc: 'A cannon-launched guided shell with pinpoint accuracy that digs in before it blows.', rating: 3.6, spec: { r: 40, dmg: 24, homing: true, lock: true, pierce: true, beam: true } },
  displacer: { name: 'Displacer Beam', desc: 'A wide beam that phases through dirt but shoves every tank it touches back.', rating: 3.2, spec: { r: 24, dmg: 10, straight: true, bore: 100000, boreR: 5, kind: 'shove', sh: 'push', beam: true } },
  upheaval: { name: 'Upheaval', desc: 'Rise up out of cover, then fire a charged beam into the sky that falls onto a rival.', rating: 3.5, spec: { r: 34, dmg: 24, homing: true, lock: true, ghost: true, rise: true, beam: true } },
  spinlasers: { name: 'Spin Lasers', desc: 'Bouncing robotic spheres that laser a rival the instant they come into sight.', rating: 3.4, spec: { r: 22, dmg: 10, kind: 'spinlaser', walls: true, danger: 80 } },

  // Bounce & ricochet
  zapstix: { name: 'Zap Stix', desc: 'A skipping bolt that skips, seeks, and zaps whatever it passes.', rating: 3.2, spec: { r: 24, dmg: 16, skip: 3, zap: true } },
  sparkatron: { name: 'Sparkatron', desc: 'A weaponized gyroscope that sparks and ricochets off every surface.', rating: 3.1, spec: { r: 26, dmg: 16, walls: true, skip: 2, zap: true } },
  rebound: { name: 'Rebound Lasers', desc: 'Three laser beams that fly dead straight and mirror off terrain, walls and ceiling, scorching every surface they touch.', rating: 3.1, spec: { r: 24, dmg: 19, straight: true, beam: true, laser: true, walls: true, bounce: 4, danger: 80 }, fan: [-6, 0, 6] },
  battery: { name: 'Battery', desc: 'A bouncing rechargeable cell that throws lightning and fire at every hop.', rating: 3.4, spec: { r: 28, dmg: 16, bounce: 3, grow: 4, battery: true, danger: 90 } },

  // Underground worms
  boosterworm: { name: 'Booster Worm', desc: 'A rocket-powered worm that flies and digs across the field, then blows.', rating: 3.3, spec: { r: 34, dmg: 22, kind: 'worm', wm: 'booster' } },
  wiggleworm: { name: 'Wiggle Worm', desc: 'An acrobatic worm that tumbles and tunnels underground toward the nearest rival.', rating: 3.5, spec: { r: 34, dmg: 26, kind: 'worm', wm: 'wiggle' } },
  boring: { name: 'Boring Missiles', desc: 'A barrage of drill missiles that burrow through dirt and erupt from under a rival.', rating: 3.3, spec: { r: 24, dmg: 12, kind: 'worm', wm: 'boring', danger: 90 }, pellets: 3 },

  // Multi-projectile formations
  nailgun: { name: 'Nail Gun', desc: 'A barrage of steel beams that pierce straight through terrain and tanks.', rating: 3.4, spec: { r: 18, dmg: 20, straight: true, bore: 120, boreR: 3 }, fan: [-5, -2.5, 0, 2.5, 5] },
  flyingwall: { name: 'Flying Wall', desc: 'An expanding line of shells that fly out in formation.', rating: 3.3, spec: { r: 28, dmg: 14, straight: true, line: 5, danger: 90 } },
  bombardment: { name: 'Bombardment', desc: 'Calls down a volley of cruise missiles from every corner of the sky.', rating: 3.8, spec: { r: 30, dmg: 8, kind: 'bombard', danger: 160 } },
  sixshooter: { name: 'Six Shooter', desc: 'Rapid-fire trick bullets that skip once and explode on the second impact.', rating: 3.2, spec: { r: 26, dmg: 14, skip: 1 }, repeat: 6, gap: 0.12, jitter: 1.5 },
  sticksstones: { name: 'Sticks & Stones', desc: 'Flings three heavy boulders that tumble downhill and crush what they roll over.', rating: 3.3, spec: { r: 34, dmg: 8, roll: true, tint: '#b2855a' }, pellets: 3 },

  // Special
  bumperbowling: { name: 'Bumper Bowling', desc: 'A heavy ball that tumbles downhill, hitting harder the farther it rolls before it blows.', rating: 3.3, spec: { r: 40, dmg: 18, roll: true, rollpow: true } },
};

export const WEAPON_IDS = Object.keys(WEAPONS);

/** Weapon ids that were renamed to match their names. A saved match may still hold the old ones;
 *  restore() maps them through this table. */
export const ID_ALIASES: { [old: string]: string } = { concrete: 'haymaker', spikepit: 'uppercut', snowcone: 'magmamortar' };
export const KINDS = WEAPON_IDS.length;
export const MYSTERY_POOL = WEAPON_IDS.filter((id) => id !== 'encore' && id !== 'mystery');

export const TRACER: Weapon = {
  name: 'Tracer',
  desc: 'Five free ranging shots: one on your aim, then 5° and 10° above and below it. Flags show where each lands. No damage.',
  fan: [-10, -5, 0, 5, 10],
  spec: { r: 0, dmg: 0, tracer: true },
};
