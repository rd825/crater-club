// The 100 weapons + Tracer. The first ~50 are the verbatim port of src/a_core.js:26-80; the
// rest are new weapons built by recombining the engine's existing mechanics (flags + impact
// `kind`s) with fresh tuning, fans and names — no new engine code, so they all stay deterministic.
// spec fields: r blast radius, dmg, danger (how far friends should stay), flight flags,
// one impact `kind`, or `self` for weapons that fire nothing.
// Design note: the `boom` (boomerang) flag and the `smoke` kind are left UNUSED on purpose —
// both were pulled for being un-PvP (boomerang hit the firer; smoke was useless). Don't add
// weapons that use them. New weapons should threaten rivals, not the shooter.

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
  | 'smoke'
  | 'prism'
  | 'sticky'
  | 'saw';

export type SelfKind = 'bubble';

export interface WeaponSpec {
  r: number; // blast radius
  dmg: number; // base damage
  danger?: number; // how far friends should stay (AI self-safety)
  // flight / behavior flags
  split?: boolean;
  roll?: boolean;
  homing?: boolean;
  straight?: boolean;
  burst?: boolean;
  boom?: boolean; // boomerang
  plumb?: boolean;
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
  driller: { name: 'Driller', desc: 'Bores a shaft far down, then blows a cave at the bottom. Anything underground comes out.', rating: 3.2, spec: { r: 46, dmg: 24, kind: 'drill' } },
  dirt: { name: 'Dirt Dump', desc: 'Drops a truckload of loose dirt that pours down and buries whatever is under it.', rating: 2.4, spec: { r: 0, dmg: 0, kind: 'dirt', danger: 70 } },
  strike: { name: 'Airstrike', desc: 'Marks a spot, then seven bombs carpet it from above.', rating: 4, spec: { r: 14, dmg: 5, kind: 'strike', danger: 160 } },
  fountain: { name: 'Fountain', desc: 'Bursts on impact and throws eight bomblets back into the air.', rating: 3.2, spec: { r: 26, dmg: 9, kind: 'fountain', danger: 140 } },
  cracker: { name: 'Firecracker', desc: 'Seven blasts march forward from where it lands, cutting a trench.', rating: 3.2, spec: { r: 30, dmg: 12, kind: 'cracker', danger: 110 } },
  needle: { name: 'Needle', desc: 'Punches through thin cover. Tiny blast, heavy damage on a direct hit.', rating: 3, spec: { r: 14, dmg: 58, bore: 36, boreR: 3 } },
  homer: { name: 'Homer', desc: 'Curves toward the nearest rival on the way down.', rating: 3.8, spec: { r: 38, dmg: 24, homing: true } },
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
  daisy: { name: 'Daisy Cutter', desc: 'A low, wide airburst that shaves a huge patch of ground flat and catches everyone standing on it.', rating: 3.6, spec: { r: 98, dmg: 30, danger: 130 } },
  buster: { name: 'Bunker Buster', desc: 'Drives deep into the ground before it goes off and hollows out a cave.', rating: 3.4, spec: { r: 64, dmg: 34, pierce: true } },
  leveler: { name: 'Leveler', desc: 'Flattens a wide stretch of ground. Shaves the hills and fills the pits.', rating: 2.4, spec: { r: 80, dmg: 14, kind: 'level', danger: 150 } },
  arc: { name: 'Arc Coil', desc: 'After the blast, a spark jumps to the next two tanks in reach.', rating: 3.6, spec: { r: 30, dmg: 22, kind: 'arc' } },
  swipe: { name: 'Pickpocket', desc: 'A direct hit takes 15 from them and gives it to you.', rating: 3.2, spec: { r: 28, dmg: 14, kind: 'steal' } },
  marbles: { name: 'Marbles', desc: 'Four rollers that fan out and chase the slope.', rating: 3, spec: { r: 28, dmg: 13, roll: true }, fan: [-7, -2.5, 2.5, 7] },
  double: { name: 'Double Tap', desc: 'Two shells on the same line. The second lands in the crater of the first.', rating: 3.2, spec: { r: 42, dmg: 20 }, repeat: 2, gap: 0.3, jitter: 0 },
  stutter: { name: 'Stutter Gun', desc: 'Eight small rounds in a quick, shaky burst that chews through cover.', rating: 3, spec: { r: 18, dmg: 8 }, repeat: 8, gap: 0.1, jitter: 1.6 },
  hole: { name: 'Black Hole', desc: 'Opens a singularity that eats the ground and drags tanks in, then pops.', rating: 3.8, spec: { r: 60, dmg: 20, kind: 'hole', danger: 210 } },
  swarm: { name: 'Hornet Nest', desc: 'Cracks open and releases eight hornets that chase the nearest rival. Ground stops them.', rating: 3.2, spec: { r: 20, dmg: 6, kind: 'swarm', danger: 90 } },
  hiccup: { name: 'Hiccup Gas', desc: 'Any tank caught in the cloud fires its next shot inverted: mirrored angle and flipped power.', rating: 2.6, spec: { r: 20, dmg: 6, kind: 'hiccup', danger: 90 } },
  bubble: { name: 'Soap Bubble', desc: 'Fires nothing. Wraps your tank in a bubble that blocks the next hit entirely, then pops.', rating: 1.6, spec: { r: 0, dmg: 0, self: 'bubble' } },
  lift: { name: 'Mortar', desc: 'A heavy shell on a steep, lazy arc. Wide, reliable blast where it drops.', rating: 3, spec: { r: 60, dmg: 32, danger: 70 } },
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

  // ---- the second fifty ----
  // Drop / guided
  deadfall: { name: 'Deadfall', desc: 'Hangs at the top of its arc, then drops dead straight down onto whatever sits below.', rating: 3, spec: { r: 46, dmg: 30, plumb: true } },
  smartbomb: { name: 'Smart Bomb', desc: 'Coasts to the peak, picks the nearest rival, and lines up over them before it falls.', rating: 3.8, spec: { r: 40, dmg: 24, homing: true, plumb: true } },
  seeker: { name: 'Seeker', desc: 'Leans hard toward the nearest rival the whole way down. Hard to hide from.', rating: 3.9, spec: { r: 40, dmg: 26, homing: true } },
  cruise: { name: 'Cruise Salvo', desc: 'Three warheads fan out and each curls back onto the nearest tank.', rating: 3.6, spec: { r: 28, dmg: 14, homing: true }, fan: [-8, 0, 8] },
  chainseeker: { name: 'Chain Seeker', desc: 'Homes onto a rival, then the blast forks a spark to the next two in reach.', rating: 3.7, spec: { r: 28, dmg: 20, homing: true, kind: 'arc' } },

  // Heavy / precision
  warhead: { name: 'Warhead', desc: 'A fat warhead with a blast you can aim from the next county. Just not at your own feet.', rating: 4.4, spec: { r: 60, dmg: 48, danger: 120 } },
  glasscannon: { name: 'Glass Cannon', desc: 'No splash to speak of — a dead-centre hit lands every last point of it.', rating: 3.4, spec: { r: 12, dmg: 64, bore: 12, boreR: 2 } },
  jackhammer: { name: 'Jackhammer', desc: 'Chews straight through a hill and goes off in the soft ground behind it.', rating: 3.2, spec: { r: 22, dmg: 48, bore: 60, boreR: 4 } },
  javelin: { name: 'Javelin', desc: 'A flat, fast lance that punches a short tunnel then detonates.', rating: 3.2, spec: { r: 30, dmg: 30, straight: true, bore: 200, boreR: 5 } },
  plasma: { name: 'Plasma Bolt', desc: 'A dead-flat bolt that forks into the next tanks on the line when it hits.', rating: 3.6, spec: { r: 28, dmg: 24, straight: true, kind: 'arc' } },

  // Spreads & volleys
  twin: { name: 'Twin Shot', desc: 'Two shells side by side that straddle a target.', rating: 3, spec: { r: 38, dmg: 20 }, fan: [-3, 3] },
  fanfive: { name: 'Fan Five', desc: 'Five shells fanned wide to blanket a whole ridge.', rating: 3.5, spec: { r: 30, dmg: 14 }, fan: [-10, -5, 0, 5, 10] },
  flak: { name: 'Flak', desc: 'Four fat slugs in a tight cone that hammer one patch of cover.', rating: 3.2, spec: { r: 28, dmg: 16 }, pellets: 4 },
  buckshot: { name: 'Buckshot', desc: 'Ten pellets in a broad fan that rake an entire slope.', rating: 2.9, spec: { r: 16, dmg: 7 }, pellets: 10 },
  triple: { name: 'Triple Tap', desc: 'Three shells down the same groove; each one digs the crater deeper.', rating: 3.3, spec: { r: 40, dmg: 18 }, repeat: 3, gap: 0.28, jitter: 0 },
  volley: { name: 'Volley Gun', desc: 'Five quick rounds in a shaky burst that walk across cover.', rating: 3, spec: { r: 20, dmg: 9 }, repeat: 5, gap: 0.12, jitter: 2.2 },
  barrage: { name: 'Barrage', desc: 'Wave after wave of three-shell salvos rain down on the mark.', rating: 3.7, spec: { r: 22, dmg: 9, danger: 120 }, fan: [-5, 0, 5], repeat: 3, gap: 0.25 },

  // Ground games
  avalanche: { name: 'Avalanche', desc: 'A boulder that lands and rolls downhill into every gully and tunnel it finds.', rating: 3.3, spec: { r: 54, dmg: 32, roll: true } },
  caltrops: { name: 'Caltrops', desc: 'Six jacks scatter and chase every slope at once.', rating: 3.1, spec: { r: 24, dmg: 11, roll: true }, fan: [-10, -6, -2, 2, 6, 10] },
  superball: { name: 'Superball', desc: 'Bounces five times, bigger and angrier at every landing.', rating: 3.3, spec: { r: 22, dmg: 9, bounce: 5, grow: 7, danger: 110 } },
  betty: { name: 'Bouncing Betty', desc: 'Blasts, then hops twice, each hop landing wider than the last.', rating: 3.2, spec: { r: 40, dmg: 22, bounce: 2, grow: 12, danger: 100 } },
  stone: { name: 'Skipping Stone', desc: 'Skims five times across the ground before it finally goes up.', rating: 3, spec: { r: 40, dmg: 24, skip: 5 } },
  grasshopper: { name: 'Grasshopper', desc: 'Pops down and springs five times toward the nearest rival.', rating: 3.2, spec: { r: 34, dmg: 18, hops: 5 } },
  sandhog: { name: 'Bunker Breaker', desc: 'Drives deep before it blows, hollowing out a cave under whatever is covering up.', rating: 3.7, spec: { r: 70, dmg: 36, pierce: true } },
  auger: { name: 'Auger', desc: 'Sinks a shaft straight down and caves in everything hiding at the bottom.', rating: 3.3, spec: { r: 50, dmg: 28, kind: 'drill' } },
  tunnelrat: { name: 'Tunnel Rat', desc: 'Burrows sideways through the hill until it meets a tank to say hello to.', rating: 3.4, spec: { r: 50, dmg: 34, kind: 'mole' } },
  ripsaw: { name: 'Ripsaw', desc: 'Rides the surface, sawing a trench clean through walls until it reaches a tank.', rating: 3, spec: { r: 34, dmg: 28, kind: 'saw' } },

  // Fire, water & sky
  magma: { name: 'Magma Pot', desc: 'Cracks open and floods the low ground with molten rock that runs and pools.', rating: 3.3, spec: { r: 30, dmg: 18, kind: 'sauce', danger: 100 } },
  napalm: { name: 'Napalm', desc: 'Splashes two pools of fire that run downhill and settle in the hollows.', rating: 3.4, spec: { r: 22, dmg: 12, kind: 'sauce', danger: 110 }, fan: [-6, 6] },
  caldera: { name: 'Caldera', desc: 'Bores a short way into the hill, then erupts lava out from the inside.', rating: 3.4, spec: { r: 30, dmg: 16, kind: 'sauce', bore: 50, boreR: 4, danger: 100 } },
  floodgate: { name: 'Floodgate', desc: 'Blows a spring that floods the crater and throws the tank it soaks into the air.', rating: 2.9, spec: { r: 40, dmg: 16, kind: 'geyser' } },
  wellspring: { name: 'Wellspring', desc: 'Drills a short bore, then bursts a flooding spring from inside the ground.', rating: 3.1, spec: { r: 36, dmg: 14, kind: 'geyser', bore: 40, boreR: 4 } },
  cloudburst: { name: 'Cloudburst', desc: 'Calls a scatter of lightning down all around the mark.', rating: 3.4, spec: { r: 14, dmg: 6, kind: 'thunder', danger: 170 } },
  carpet: { name: 'Carpet Bomb', desc: 'Marks the ground, then a long stick of bombs walks right across it.', rating: 3.9, spec: { r: 16, dmg: 6, kind: 'strike', danger: 170 } },
  romancandle: { name: 'Roman Candle', desc: 'Bursts and kicks a fistful of bomblets back up into the sky.', rating: 3.2, spec: { r: 28, dmg: 10, kind: 'fountain', danger: 140 } },
  zipper: { name: 'Zipper', desc: 'A run of blasts that unzips the ground away from where it lands.', rating: 3.3, spec: { r: 30, dmg: 13, kind: 'cracker', danger: 120 } },

  // Energy, gravity & tricks
  teslacoil: { name: 'Tesla Coil', desc: 'The hit forks into sparks that leap to the next tanks in range.', rating: 3.6, spec: { r: 30, dmg: 24, kind: 'arc', danger: 60 } },
  lightrod: { name: 'Light Rod', desc: 'Hovers in the air and rains burning light-rays straight down.', rating: 3.2, spec: { r: 12, dmg: 9, kind: 'prism', danger: 150 } },
  singularity: { name: 'Singularity', desc: 'Tears a well that swallows dirt and drags tanks to the middle before it pops.', rating: 3.9, spec: { r: 64, dmg: 22, kind: 'hole', danger: 210 } },
  faultline: { name: 'Fault Line', desc: 'The ground simply drops out, leaving a wide pit where it stood.', rating: 2.6, spec: { r: 66, dmg: 14, kind: 'sink', danger: 110 } },
  bulldozer: { name: 'Bulldozer', desc: 'Shaves the hills flat and fills in the hollows across a wide stretch.', rating: 2.5, spec: { r: 84, dmg: 14, kind: 'level', danger: 150 } },
  wasps: { name: 'Wasp Swarm', desc: 'Breaks open into a cloud of stingers that chase the nearest rival. Ground stops them.', rating: 3.3, spec: { r: 20, dmg: 7, kind: 'swarm', danger: 90 } },
  hydra: { name: 'Hydra', desc: 'Splits at its peak into a rain of bomblets.', rating: 3.5, spec: { r: 30, dmg: 13, split: true, danger: 140 } },
  shrapnel: { name: 'Shrapnel Shell', desc: 'Pops low over the ground and sprays shards straight down.', rating: 3.4, spec: { r: 22, dmg: 11, burst: true, danger: 120 } },
  limpet: { name: 'Limpet Mine', desc: 'Clamps on where it lands and waits for the next shot, then levels the neighbourhood.', rating: 3.4, spec: { r: 84, dmg: 40, kind: 'sticky', danger: 120 } },
  vampire: { name: 'Vampire', desc: 'A clean hit drains their health straight into yours.', rating: 3.3, spec: { r: 28, dmg: 16, kind: 'steal' } },
  jinx: { name: 'Jinx Gas', desc: 'Any tank left in the cloud fires its next shot backwards.', rating: 2.7, spec: { r: 22, dmg: 7, kind: 'hiccup', danger: 90 } },
  ricochet: { name: 'Ricochet', desc: 'Banks off the side walls of the map. Set up the trick shot.', rating: 2.9, spec: { r: 44, dmg: 28, walls: true } },
  balloon: { name: 'Barrage Balloon', desc: 'Blooms a chute and drifts in on the wind before a wide, lazy blast.', rating: 3.5, spec: { r: 70, dmg: 30, chute: true } },
  concussion: { name: 'Concussion Shell', desc: 'A pressure wave that spares the dirt and bowls tanks right off their feet.', rating: 3, spec: { r: 130, dmg: 20, kind: 'thump' } },
};

export const WEAPON_IDS = Object.keys(WEAPONS);
export const KINDS = WEAPON_IDS.length;
export const MYSTERY_POOL = WEAPON_IDS.filter((id) => id !== 'encore' && id !== 'mystery');

export const TRACER: Weapon = {
  name: 'Tracer',
  desc: 'Five free ranging shots: one on your aim, then 5° and 10° above and below it. Flags show where each lands. No damage.',
  fan: [-10, -5, 0, 5, 10],
  spec: { r: 0, dmg: 0, tracer: true },
};
