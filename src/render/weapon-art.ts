// Flight-icon rendering for projectiles. Turns the bundled game-icons.net silhouettes
// (see weapon-icons.ts, CC BY 3.0) into small, recoloured, outlined chips the canvas
// renderer stamps onto a shot in flight — so a fired weapon reads as *what it is* instead
// of a generic glowing circle. Browser-only (needs document/Image); the pure engine and the
// headless tests never touch it. Everything is memoised: the SVG is decoded once into a white
// "master", and each (icon, tank-colour) pair is baked once into a ready-to-draw chip.

import { INK } from '../engine/constants.ts';
import { mix } from '../engine/color.ts';
import { ICON_BODIES, ICON_VIEWBOX, WEAPON_ICON } from './weapon-icons.ts';

const TAU = 6.2832;
const MASTER = 64; // px the SVG is rasterised to (then scaled per shot)
const PAD = 4; // outline margin inside the chip
const CHIP = MASTER + PAD * 2;

const masters = new Map<string, HTMLCanvasElement>(); // icon name -> white silhouette
const loading = new Set<string>();
const chips = new Map<string, HTMLCanvasElement | null>(); // "name|color" -> baked chip
let preloaded = false;

function svgUrl(body: string): string {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${ICON_VIEWBOX} ${ICON_VIEWBOX}">` +
    body.replace(/currentColor/g, '#ffffff') +
    `</svg>`;
  return 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);
}

function ensureLoaded(name: string): void {
  if (masters.has(name) || loading.has(name)) return;
  const body = ICON_BODIES[name];
  if (!body || typeof document === 'undefined') return;
  loading.add(name);
  const img = new Image();
  img.onload = () => {
    const c = document.createElement('canvas');
    c.width = c.height = MASTER;
    c.getContext('2d')!.drawImage(img, 0, 0, MASTER, MASTER);
    masters.set(name, c);
    loading.delete(name);
  };
  img.onerror = () => loading.delete(name);
  img.src = svgUrl(body);
}

/** A silhouette filled flat with one colour (via source-in over the white master). */
function tinted(master: HTMLCanvasElement, color: string): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = MASTER;
  const x = c.getContext('2d')!;
  x.drawImage(master, 0, 0);
  x.globalCompositeOperation = 'source-in';
  x.fillStyle = color;
  x.fillRect(0, 0, MASTER, MASTER);
  return c;
}

function buildChip(master: HTMLCanvasElement, color: string): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = CHIP;
  const x = c.getContext('2d')!;
  // A dark rim (the shape stamped in a ring of INK) keeps the icon legible over bright skies,
  // matching the tanks' inked outlines; the bright body sits on top.
  const ink = tinted(master, INK);
  for (let k = 0; k < 8; k++) x.drawImage(ink, PAD + Math.cos((k / 8) * TAU) * 2, PAD + Math.sin((k / 8) * TAU) * 2);
  // Body: a lightened take on the firing tank's colour, so shots stay owner-coded but pop.
  x.drawImage(tinted(master, mix(color, '#ffffff', 0.45)), PAD, PAD);
  return c;
}

// How a flight icon should be oriented in the air. Most silhouettes have an unmistakable "up"
// (a bomb, a grenade, a mortar, a flame), so the default is to hold them UPRIGHT — a rocket or a
// bomb tumbling end-over-end after it's fired just looks wrong. Two exceptions:
//  - SPIN: genuinely round or self-rotating things (a ball, a saw blade, a flipping coin, a
//    boomerang, a vortex) keep rolling.
//  - POINT: unmistakably directional things (a rocket, a needle, a drill bit, a comet, a gun)
//    aim their nose down the shot. `base` is the angle the art's nose already points, in canvas
//    radians (0 = +x/right, +y = down), so we rotate by (heading − base) to line it up with flight.
const SPIN_ICONS = new Set([
  'basketball-ball', 'circular-saw', 'boomerang', 'marbles', 'two-coins', 'vortex', 'rock',
]);
const POINT_ICONS: Record<string, number> = {
  rocket: Math.PI / 4, // nose points down-right
  'cannon-ball': Math.PI / 4, // flaming shot, ball leads down-right with the tail behind
  'sewing-needle': Math.PI / 4, // sharp tip points down-right
  drill: (3 * Math.PI) / 4, // bit points down-left
  revolver: 0, // barrel points right
};

export interface FlightOrient {
  spin: boolean; // keep a continuous roll (round / self-spinning art)
  base: number | null; // non-null → point the nose along flight, from this rest angle
}

/** Decide how a weapon's in-flight icon should be turned: spun, pointed down its path, or upright. */
export function iconFlight(wid: string | undefined): FlightOrient {
  const name = wid ? WEAPON_ICON[wid] : undefined;
  if (name && SPIN_ICONS.has(name)) return { spin: true, base: null };
  if (name && name in POINT_ICONS) return { spin: false, base: POINT_ICONS[name] };
  return { spin: false, base: null }; // upright — the trail shows the heading
}

/** Decode every weapon icon up front so the first shot of a match isn't a bare circle. */
export function preloadWeaponArt(): void {
  if (preloaded) return;
  preloaded = true;
  for (const name of new Set(Object.values(WEAPON_ICON))) ensureLoaded(name);
}

/**
 * A baked, recoloured, outlined chip for a weapon's in-flight icon, or null when the weapon
 * has no icon or its silhouette hasn't decoded yet (caller falls back to the plain shot).
 */
export function weaponChip(wid: string | undefined, color: string): HTMLCanvasElement | null {
  if (!wid) return null;
  const name = WEAPON_ICON[wid];
  if (!name) return null;
  if (!preloaded) preloadWeaponArt();
  ensureLoaded(name);
  const master = masters.get(name);
  if (!master) return null;
  const key = name + '|' + color;
  let chip = chips.get(key);
  if (chip === undefined) {
    chip = buildChip(master, color);
    chips.set(key, chip);
  }
  return chip;
}
