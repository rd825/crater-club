# Weapon balance report

> **Baseline, measured 2026-11-29 on the build before PR #18.** It predates that PR's changes: Turbo Cannon and
> Magma Mortar were reworked afterwards, three weapon ids were renamed (`concrete` → `haymaker`, `spikepit` →
> `uppercut`, `snowcone` → `magmamortar`), and map generation was fixed, so numbers will shift a little.
> Regenerate with `npm run balance` (about 20 minutes); the fresh report lands in `tests/balance/out/`.

- Date: 2026-11-29
- Seeds: 10 (1..10)
- Shots per weapon: 40 (10 seeds x 4 tanks)
- Weapons measured: 98
- Run time: 21 min 26 s

**Method.** For each weapon and each seed, a headless 4-tank free-for-all (veteran, ace, veteran, regular; one volley each, no tracer round, breeze, medium map, random biome, noon, clear) is dealt normally and then every tank's hand is replaced with that one weapon, so each computer player fires it exactly once. The damage each shot deals to rivals (`S.shotDmg` at the end of the turn) is averaged per weapon; hit rate is the share of shots that dealt any damage, and ± is the standard error of the mean.

Encore and Mystery Box are skipped: they are meta weapons that resolve to another weapon when fired, so they have no performance of their own.

## All weapons, by measured damage

Expected rank is the rank by `rating`, actual rank the rank by measured damage, both among the 95 measured weapons with `spec.dmg > 0` (ties share the average place). Support weapons (dmg 0) are unranked.

| # | Weapon | id | Rating | Mean dmg/shot (± SE) | Hit rate | Expected rank | Actual rank | Gap |
|---:|---|---|---:|---:|---:|---:|---:|---:|
| 1 | Sticks & Stones | `sticksstones` | 3.3 | 57.2 ± 3.5 | 98% | 42.5 | 1 | +41.5 |
| 2 | Spin Lasers | `spinlasers` | 3.4 | 43.4 ± 3.1 | 88% | 28.5 | 2 | +26.5 |
| 3 | Neutron Beam | `neutron` | 3.9 | 38.3 ± 2.6 | 98% | 7 | 3 | +4 |
| 4 | Marbles | `marbles` | 3 | 37.0 ± 2.5 | 95% | 78.5 | 4 | +74.5 |
| 5 | Icicles | `icicles` | 3.3 | 36.9 ± 2.5 | 98% | 42.5 | 5 | +37.5 |
| 6 | Nuke | `nuke` | 4.6 | 34.9 ± 3.9 | 73% | 1 | 6 | -5 |
| 7 | Upheaval | `upheaval` | 3.5 | 33.0 ± 3.2 | 93% | 19.5 | 7 | +12.5 |
| 8 | Six Shooter | `sixshooter` | 3.2 | 30.3 ± 4.5 | 68% | 59.5 | 8 | +51.5 |
| 9 | Turbo Cannon | `turbocannon` | 3.7 | 28.6 ± 1.8 | 98% | 12 | 9 | +3 |
| 10 | Needle | `needle` | 3 | 28.0 ± 4.5 | 53% | 78.5 | 10 | +68.5 |
| 11 | Crater Maker | `crater` | 4.5 | 27.4 ± 2.9 | 75% | 2 | 11 | -9 |
| 12 | Uppercut | `spikepit` | 3.4 | 26.9 ± 3.3 | 70% | 28.5 | 12 | +16.5 |
| 13 | Earthquake | `quake` | 3.4 | 26.9 ± 2.1 | 98% | 28.5 | 13 | +15.5 |
| 14 | Wiggle Worm | `wiggleworm` | 3.5 | 26.0 ± 0.0 | 100% | 19.5 | 14 | +5.5 |
| 15 | Roller | `roller` | 3 | 24.4 ± 1.5 | 90% | 78.5 | 15 | +63.5 |
| 16 | Daisy Cutter | `daisy` | 4 | 24.3 ± 2.4 | 80% | 4 | 16 | -12 |
| 17 | Flywheel | `flywheel` | 3.5 | 24.1 ± 1.2 | 95% | 19.5 | 17 | +2.5 |
| 18 | Arc Coil | `arc` | 3.6 | 24.0 ± 1.5 | 93% | 15 | 18 | -3 |
| 19 | Buzzsaw | `saw` | 2.8 | 22.8 ± 0.8 | 95% | 87 | 19 | +68 |
| 20 | Parachute Bomb | `chute` | 3.6 | 21.7 ± 2.2 | 78% | 15 | 20 | -5 |
| 21 | Howitzer | `howitzer` | 3.6 | 21.4 ± 1.6 | 83% | 15 | 21 | -6 |
| 22 | Matter Blaster | `matterblaster` | 4 | 20.8 ± 2.2 | 78% | 4 | 22 | -18 |
| 23 | Airstrike | `strike` | 4 | 20.7 ± 0.9 | 95% | 4 | 23 | -19 |
| 24 | Mole | `mole` | 3.2 | 20.4 ± 1.4 | 90% | 59.5 | 24 | +35.5 |
| 25 | Warp Missiles | `warpmissiles` | 3.4 | 20.3 ± 1.9 | 90% | 28.5 | 25 | +3.5 |
| 26 | Backflip | `backflip` | 3.3 | 20.1 ± 1.6 | 93% | 42.5 | 26 | +16.5 |
| 27 | Heavy Shell | `heavy` | 3.2 | 19.9 ± 2.3 | 73% | 59.5 | 27 | +32.5 |
| 28 | Rebound Lasers | `rebound` | 3.1 | 19.9 ± 1.5 | 100% | 71 | 28 | +43 |
| 29 | Sticky Bomb | `sticky` | 3.4 | 19.6 ± 3.3 | 53% | 28.5 | 29 | -0.5 |
| 30 | Mortar | `lift` | 3 | 19.3 ± 2.1 | 75% | 78.5 | 30 | +48.5 |
| 31 | Double Tap | `double` | 3.2 | 18.9 ± 2.5 | 73% | 59.5 | 31 | +28.5 |
| 32 | Homer | `homer` | 3.8 | 18.6 ± 1.5 | 83% | 10 | 32 | -22 |
| 33 | Cluster | `cluster` | 3.6 | 18.6 ± 3.0 | 90% | 15 | 33 | -18 |
| 34 | Frog | `frog` | 3.2 | 18.3 ± 1.3 | 93% | 59.5 | 34 | +25.5 |
| 35 | Stutter Gun | `stutter` | 3 | 18.0 ± 3.4 | 53% | 78.5 | 35 | +43.5 |
| 36 | Zap Stix | `zapstix` | 3.2 | 17.9 ± 1.1 | 98% | 59.5 | 36 | +23.5 |
| 37 | Coin Toss | `cointoss` | 3 | 17.6 ± 3.3 | 60% | 78.5 | 37 | +41.5 |
| 38 | Strip Mine | `stripmine` | 3.1 | 17.5 ± 1.1 | 88% | 71 | 38 | +33 |
| 39 | Grenade | `boomer` | 2.8 | 16.7 ± 2.1 | 80% | 87 | 39 | +48 |
| 40 | Sparkatron | `sparkatron` | 3.1 | 16.2 ± 0.8 | 100% | 71 | 40 | +31 |
| 41 | Pinball | `pinball` | 2.8 | 15.7 ± 2.0 | 73% | 87 | 41 | +46 |
| 42 | Skipper | `skipper` | 3 | 15.7 ± 2.3 | 60% | 78.5 | 42 | +36.5 |
| 43 | Phantom | `phantom` | 3.6 | 15.2 ± 3.0 | 43% | 15 | 43.5 | -28.5 |
| 44 | Sinker | `sinker` | 3.2 | 15.2 ± 0.6 | 95% | 59.5 | 43.5 | +16 |
| 45 | Three-Way | `three` | 3.4 | 15.2 ± 1.9 | 80% | 28.5 | 45 | -16.5 |
| 46 | Airburst | `airburst` | 3.4 | 15.1 ± 3.0 | 53% | 28.5 | 46 | -17.5 |
| 47 | Booster Worm | `boosterworm` | 3.3 | 15.1 ± 1.1 | 85% | 42.5 | 47 | -4.5 |
| 48 | Haymaker | `concrete` | 3.4 | 14.8 ± 2.8 | 57% | 28.5 | 48 | -19.5 |
| 49 | Boring Missiles | `boring` | 3.3 | 14.6 ± 1.5 | 90% | 42.5 | 49 | -6.5 |
| 50 | Gravity Grenade | `gravity` | 3.8 | 14.5 ± 1.5 | 95% | 10 | 50 | -40 |
| 51 | Bombardment | `bombardment` | 3.8 | 14.4 ± 2.6 | 75% | 10 | 51 | -41 |
| 52 | Bunker Buster | `buster` | 3.4 | 14.3 ± 2.4 | 55% | 28.5 | 52 | -23.5 |
| 53 | Electric Putty | `putty` | 3.3 | 14.1 ± 2.6 | 53% | 42.5 | 53 | -10.5 |
| 54 | Hornet Nest | `swarm` | 3.2 | 13.0 ± 2.2 | 88% | 59.5 | 54 | +5.5 |
| 55 | Scattershot | `scatter` | 2.6 | 12.9 ± 1.9 | 75% | 91 | 55 | +36 |
| 56 | Bumper Bowling | `bumperbowling` | 3.3 | 12.8 ± 1.2 | 85% | 42.5 | 56 | -13.5 |
| 57 | Ricochet Rifle | `ricochetrifle` | 3.2 | 12.7 ± 2.0 | 53% | 59.5 | 57 | +2.5 |
| 58 | Grenade Towers | `grenadetowers` | 3.3 | 12.4 ± 1.7 | 73% | 42.5 | 58 | -15.5 |
| 59 | Thumper | `thump` | 2.8 | 12.4 ± 0.8 | 98% | 87 | 59 | +28 |
| 60 | Fountain | `fountain` | 3.2 | 12.1 ± 1.4 | 90% | 59.5 | 60 | -0.5 |
| 61 | Chasm | `chasm` | 3.9 | 12.1 ± 1.0 | 85% | 7 | 62 | -55 |
| 62 | Thunderhead | `thunder` | 3.4 | 12.1 ± 1.6 | 70% | 28.5 | 62 | -33.5 |
| 63 | Shell | `shell` | 2 | 12.1 ± 1.7 | 65% | 95 | 62 | +33 |
| 64 | Sand Blast | `sandblast` | 3 | 11.3 ± 1.2 | 80% | 78.5 | 64 | +14.5 |
| 65 | Black Hole | `hole` | 3.9 | 11.0 ± 0.8 | 83% | 7 | 65 | -58 |
| 66 | Firecracker | `cracker` | 3.2 | 10.9 ± 1.1 | 78% | 59.5 | 66.5 | -7 |
| 67 | Bump Rockets | `bumprockets` | 3.2 | 10.9 ± 1.5 | 78% | 59.5 | 66.5 | -7 |
| 68 | Knockback | `knockback` | 3.3 | 9.8 ± 1.4 | 65% | 42.5 | 68 | -25.5 |
| 69 | Magma Mortar | `snowcone` | 3.3 | 9.7 ± 1.6 | 60% | 42.5 | 69 | -26.5 |
| 70 | Wrecker | `wrecker` | 3.4 | 9.6 ± 1.7 | 50% | 28.5 | 70 | -41.5 |
| 71 | Nail Gun | `nailgun` | 3.4 | 9.3 ± 2.6 | 28% | 28.5 | 71 | -42.5 |
| 72 | Battery | `battery` | 3.4 | 8.8 ± 1.6 | 60% | 28.5 | 72 | -43.5 |
| 73 | Rail Slug | `rail` | 3 | 8.5 ± 2.4 | 25% | 78.5 | 73 | +5.5 |
| 74 | Bouncer | `bouncer` | 3.2 | 8.4 ± 1.2 | 73% | 59.5 | 74 | -14.5 |
| 75 | Leveler | `leveler` | 2.6 | 8.1 ± 0.9 | 75% | 91 | 75 | +16 |
| 76 | Danger Rope | `dangerrope` | 3.3 | 8.0 ± 1.2 | 60% | 42.5 | 76 | -33.5 |
| 77 | Mudrunner | `mudrunner` | 3 | 7.5 ± 1.1 | 60% | 78.5 | 77 | +1.5 |
| 78 | Fling | `fling` | 3.2 | 7.5 ± 1.2 | 63% | 59.5 | 78 | -18.5 |
| 79 | Hot Sauce | `sauce` | 3.2 | 7.4 ± 1.2 | 57% | 59.5 | 79 | -19.5 |
| 80 | Gamma Goo | `gammagoo` | 3.4 | 7.2 ± 1.2 | 57% | 28.5 | 80 | -51.5 |
| 81 | Barrier-Be-Gone | `purge` | 3.2 | 7.1 ± 0.9 | 70% | 59.5 | 81 | -21.5 |
| 82 | Geyser | `geyser` | 2.8 | 6.8 ± 1.0 | 60% | 87 | 82 | +5 |
| 83 | Sinkhole | `sink` | 2.4 | 6.7 ± 0.8 | 73% | 93 | 83 | +10 |
| 84 | Prism | `prism` | 3.2 | 6.3 ± 0.7 | 80% | 59.5 | 84 | -24.5 |
| 85 | Spark Storm | `sparkstorm` | 3.3 | 6.0 ± 0.9 | 65% | 42.5 | 85 | -42.5 |
| 86 | Rampart | `rampart` | 3 | 5.6 ± 1.3 | 40% | 78.5 | 86 | -7.5 |
| 87 | Pickpocket | `swipe` | 3.2 | 5.0 ± 1.0 | 45% | 59.5 | 87 | -27.5 |
| 88 | Vacuum Cannon | `vacuum` | 3.3 | 5.0 ± 0.9 | 55% | 42.5 | 88 | -45.5 |
| 89 | Magnablobs | `magnablobs` | 3 | 4.3 ± 0.7 | 57% | 78.5 | 89 | -10.5 |
| 90 | Driller | `driller` | 3.2 | 3.8 ± 0.8 | 45% | 59.5 | 90 | -30.5 |
| 91 | Flying Wall | `flyingwall` | 3.3 | 3.5 ± 1.1 | 23% | 42.5 | 91 | -48.5 |
| 92 | Mineshaft | `mineshaft` | 3.5 | 3.5 ± 0.6 | 53% | 19.5 | 92.5 | -73 |
| 93 | Displacer Beam | `displacer` | 3.2 | 3.5 ± 0.8 | 35% | 59.5 | 92.5 | -33 |
| 94 | Sandstone | `sandstone` | 2.2 | 2.5 ± 0.5 | 50% | 94 | 94 | 0 |
| 95 | Hiccup Gas | `hiccup` | 2.6 | 2.4 ± 0.4 | 48% | 91 | 95 | -4 |
| 96 | Dirt Dump | `dirt` | 2.4 | 0.0 ± 0.0 | 0% | – | – | – |
| 97 | Soap Bubble | `bubble` | 1.6 | 0.0 ± 0.0 | 0% | – | – | – |
| 98 | Hop Shell | `hop` | 1.5 | 0.0 ± 0.0 | 0% | – | – | – |

Gap = expected rank − actual rank. Positive means the weapon performs better than its rating suggests.

## Most under-rated

Measured rank much better than the rating rank: the computer drafts these later than their results justify.

| Weapon | id | Rating | Mean dmg/shot (± SE) | Hit rate | Expected rank | Actual rank | Gap |
|---|---|---:|---:|---:|---:|---:|---:|
| Marbles | `marbles` | 3 | 37.0 ± 2.5 | 95% | 78.5 | 4 | +74.5 |
| Needle | `needle` | 3 | 28.0 ± 4.5 | 53% | 78.5 | 10 | +68.5 |
| Buzzsaw | `saw` | 2.8 | 22.8 ± 0.8 | 95% | 87 | 19 | +68 |
| Roller | `roller` | 3 | 24.4 ± 1.5 | 90% | 78.5 | 15 | +63.5 |
| Six Shooter | `sixshooter` | 3.2 | 30.3 ± 4.5 | 68% | 59.5 | 8 | +51.5 |
| Mortar | `lift` | 3 | 19.3 ± 2.1 | 75% | 78.5 | 30 | +48.5 |
| Grenade | `boomer` | 2.8 | 16.7 ± 2.1 | 80% | 87 | 39 | +48 |
| Pinball | `pinball` | 2.8 | 15.7 ± 2.0 | 73% | 87 | 41 | +46 |
| Stutter Gun | `stutter` | 3 | 18.0 ± 3.4 | 53% | 78.5 | 35 | +43.5 |
| Rebound Lasers | `rebound` | 3.1 | 19.9 ± 1.5 | 100% | 71 | 28 | +43 |

## Most over-rated

Measured rank much worse than the rating rank: the computer drafts these earlier than their results justify.

| Weapon | id | Rating | Mean dmg/shot (± SE) | Hit rate | Expected rank | Actual rank | Gap |
|---|---|---:|---:|---:|---:|---:|---:|
| Mineshaft | `mineshaft` | 3.5 | 3.5 ± 0.6 | 53% | 19.5 | 92.5 | -73 |
| Black Hole | `hole` | 3.9 | 11.0 ± 0.8 | 83% | 7 | 65 | -58 |
| Chasm | `chasm` | 3.9 | 12.1 ± 1.0 | 85% | 7 | 62 | -55 |
| Gamma Goo | `gammagoo` | 3.4 | 7.2 ± 1.2 | 57% | 28.5 | 80 | -51.5 |
| Flying Wall | `flyingwall` | 3.3 | 3.5 ± 1.1 | 23% | 42.5 | 91 | -48.5 |
| Vacuum Cannon | `vacuum` | 3.3 | 5.0 ± 0.9 | 55% | 42.5 | 88 | -45.5 |
| Battery | `battery` | 3.4 | 8.8 ± 1.6 | 60% | 28.5 | 72 | -43.5 |
| Spark Storm | `sparkstorm` | 3.3 | 6.0 ± 0.9 | 65% | 42.5 | 85 | -42.5 |
| Nail Gun | `nailgun` | 3.4 | 9.3 ± 2.6 | 28% | 28.5 | 71 | -42.5 |
| Wrecker | `wrecker` | 3.4 | 9.6 ± 1.7 | 50% | 28.5 | 70 | -41.5 |

## Likely duplicates

Weapons that share a mechanic. Members of a group with similar numbers are candidates for merging or for sharper differentiation.

### Hot Sauce / Magma Mortar

| Weapon | id | Rating | Spec dmg | Spec radius | Mean dmg/shot (± SE) | Hit rate | Actual rank |
|---|---|---:|---:|---:|---:|---:|---:|
| Hot Sauce | `sauce` | 3.2 | 16 | 30 | 7.4 ± 1.2 | 57% | 79 |
| Magma Mortar | `snowcone` | 3.3 | 22 | 32 | 9.7 ± 1.6 | 60% | 69 |

### Turbo Cannon / Neutron Beam

| Weapon | id | Rating | Spec dmg | Spec radius | Mean dmg/shot (± SE) | Hit rate | Actual rank |
|---|---|---:|---:|---:|---:|---:|---:|
| Turbo Cannon | `turbocannon` | 3.7 | 22 | 26 | 28.6 ± 1.8 | 98% | 9 |
| Neutron Beam | `neutron` | 3.9 | 30 | 24 | 38.3 ± 2.6 | 98% | 3 |

### Homer / Icicles

| Weapon | id | Rating | Spec dmg | Spec radius | Mean dmg/shot (± SE) | Hit rate | Actual rank |
|---|---|---:|---:|---:|---:|---:|---:|
| Homer | `homer` | 3.8 | 24 | 38 | 18.6 ± 1.5 | 83% | 32 |
| Icicles | `icicles` | 3.3 | 12 | 20 | 36.9 ± 2.5 | 98% | 5 |

### Driller / Mineshaft

| Weapon | id | Rating | Spec dmg | Spec radius | Mean dmg/shot (± SE) | Hit rate | Actual rank |
|---|---|---:|---:|---:|---:|---:|---:|
| Driller | `driller` | 3.2 | 24 | 46 | 3.8 ± 0.8 | 45% | 90 |
| Mineshaft | `mineshaft` | 3.5 | 28 | 46 | 3.5 ± 0.6 | 53% | 92.5 |

### Airstrike / Bombardment

| Weapon | id | Rating | Spec dmg | Spec radius | Mean dmg/shot (± SE) | Hit rate | Actual rank |
|---|---|---:|---:|---:|---:|---:|---:|
| Airstrike | `strike` | 4 | 5 | 14 | 20.7 ± 0.9 | 95% | 23 |
| Bombardment | `bombardment` | 3.8 | 14 | 30 | 14.4 ± 2.6 | 75% | 51 |

### Black Hole / Chasm

| Weapon | id | Rating | Spec dmg | Spec radius | Mean dmg/shot (± SE) | Hit rate | Actual rank |
|---|---|---:|---:|---:|---:|---:|---:|
| Black Hole | `hole` | 3.9 | 32 | 60 | 11.0 ± 0.8 | 83% | 65 |
| Chasm | `chasm` | 3.9 | 30 | 62 | 12.1 ± 1.0 | 85% | 62 |

### Geyser / Mudrunner

| Weapon | id | Rating | Spec dmg | Spec radius | Mean dmg/shot (± SE) | Hit rate | Actual rank |
|---|---|---:|---:|---:|---:|---:|---:|
| Geyser | `geyser` | 2.8 | 14 | 36 | 6.8 ± 1.0 | 60% | 82 |
| Mudrunner | `mudrunner` | 3 | 16 | 38 | 7.5 ± 1.1 | 60% | 77 |

### Bouncer / Battery / Rebound Lasers

| Weapon | id | Rating | Spec dmg | Spec radius | Mean dmg/shot (± SE) | Hit rate | Actual rank |
|---|---|---:|---:|---:|---:|---:|---:|
| Bouncer | `bouncer` | 3.2 | 11 | 28 | 8.4 ± 1.2 | 73% | 74 |
| Battery | `battery` | 3.4 | 16 | 28 | 8.8 ± 1.6 | 60% | 72 |
| Rebound Lasers | `rebound` | 3.1 | 14 | 22 | 19.9 ± 1.5 | 100% | 28 |

### Skipper / Zap Stix / Six Shooter

| Weapon | id | Rating | Spec dmg | Spec radius | Mean dmg/shot (± SE) | Hit rate | Actual rank |
|---|---|---:|---:|---:|---:|---:|---:|
| Skipper | `skipper` | 3 | 30 | 50 | 15.7 ± 2.3 | 60% | 42 |
| Zap Stix | `zapstix` | 3.2 | 16 | 24 | 17.9 ± 1.1 | 98% | 36 |
| Six Shooter | `sixshooter` | 3.2 | 14 | 26 | 30.3 ± 4.5 | 68% | 8 |

### Marbles / Sticks & Stones

| Weapon | id | Rating | Spec dmg | Spec radius | Mean dmg/shot (± SE) | Hit rate | Actual rank |
|---|---|---:|---:|---:|---:|---:|---:|
| Marbles | `marbles` | 3 | 13 | 28 | 37.0 ± 2.5 | 95% | 4 |
| Sticks & Stones | `sticksstones` | 3.3 | 15 | 30 | 57.2 ± 3.5 | 98% | 1 |

### Buzzsaw / Flywheel

| Weapon | id | Rating | Spec dmg | Spec radius | Mean dmg/shot (± SE) | Hit rate | Actual rank |
|---|---|---:|---:|---:|---:|---:|---:|
| Buzzsaw | `saw` | 2.8 | 24 | 30 | 22.8 ± 0.8 | 95% | 19 |
| Flywheel | `flywheel` | 3.5 | 24 | 38 | 24.1 ± 1.2 | 95% | 17 |

## Possibly broken

Nothing flagged: no crashes, no rounds that failed to finish, and every damage-dealing weapon landed at least one hit.

## Caveats

- Support weapons (`spec.dmg` 0: Dirt Dump, Hop Shell, Soap Bubble) score zero by design; their value is not damage.
- This measures a 4-tank opening round with no ranging shots, so it rewards area and guided weapons over precise ones that pay off once a player has found the range.
- Delayed weapons (e.g. Sticky Bomb, mines, lava and other lingering hazards) may be under-counted because their damage lands on a later turn, or is not credited to a shooter at all.
- Shots within one seed share a map, so they are not fully independent; the ± SE treats them as if they were and is slightly optimistic.
- Utility that is not damage (displacement, burying, rooting, cover, stripping shields) is invisible here.

## Rebalance, 2026-11-30

The weapons the baseline showed furthest from their ratings were retuned, then re-measured the same
way (15 seeds, 60 shots each). Shell is the unchanged reference.

| Weapon | Rating | Baseline | After | What changed |
|---|---:|---:|---:|---|
| Sticks & Stones | 3.3 | 57.2 | 19.5 | three boulders (was five), damage 15 to 8, radius 30 to 34 |
| Marbles | 3.0 | 37.0 | 16.1 | damage 13 to 6 |
| Icicles | 3.3 | 36.9 | 17.4 | damage 12 to 6 |
| Turbo Cannon | 3.7 | 28.6 | 22.5 | three bolts of 6 (was one of 22) |
| Driller | 3.2 | 3.8 | 14.9 | a real blast where it lands before the shaft; damage 24 to 28 |
| Mineshaft | 3.5 | 3.5 | 19.8 | the same surface blast |
| Black Hole | 3.9 | 11.0 | 25.5 | tanks are hauled through the air into the pit and the pop goes off at the pit bottom; damage 32 to 26 |
| Chasm | 3.9 | 12.1 | 25.0 | the same pull and pop; damage 30 to 25 |
| Gravity Grenade | 3.8 | 14.5 | 19.9 | shares the pull; hole damage 32 to 10 |
| Shell | 2.0 | 12.1 | 12.0 | none |

Why the pull weapons were weak: the hole eats a pit about 60px deep, tanks dragged in fell to the
bottom, and the final blast went off at the rim, where its damage had mostly fallen away.

## Targeting changes, 2026-11-30

Guided rounds now fly for the rival they were aimed at instead of whoever is nearest at each
instant; Bombardment's six missiles land on the first strike; Rebound Lasers became three straight
mirror-bouncing beams (and lost the free lightning bolt at every bounce); Danger Rope and Magnablobs
only catch a rival their blast reaches. Measured the same way (15 seeds, 60 shots each).

| Weapon | Rating | Before | Mechanics only | After retune | What changed |
|---|---:|---:|---:|---:|---|
| Homer | 3.8 | 17.7 | 22.5 | 22.5 | aimed-target guidance; damage left alone |
| Icicles | 3.3 | 17.4 | 23.9 | 15.7 | more blades reach the same tank; damage 6 to 4 |
| Mineshaft | 3.5 | 19.8 | 23.1 | 23.1 | none |
| Howitzer | 3.6 | 22.3 | 25.1 | 23.2 | damage 26 to 24 |
| Turbo Cannon | 3.7 | 22.5 | 22.5 | 22.5 | none |
| Neutron Beam | 3.9 | 38.0 | 39.0 | 39.0 | none |
| Upheaval | 3.5 | 36.0 | 36.4 | 36.4 | none |
| Bombardment | 3.8 | 14.1 | 41.4 | 23.7 | every missile now lands on the strike; damage 14 to 8, no boring |
| Rebound Lasers | 3.1 | 19.1 | 11.2 | 17.5 | three beams of 19 (radius 24), four reflections each |
| Danger Rope | 3.3 | 7.2 | 7.3 | 7.3 | none (its pull is utility the measure can't see) |
| Magnablobs | 3.0 | 3.7 | 3.9 | 3.9 | none |
