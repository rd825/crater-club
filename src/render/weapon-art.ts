// Flight-icon rendering for projectiles. Turns the bundled game-icons.net silhouettes
// (see weapon-icons.ts, CC BY 3.0) into small, recoloured, outlined chips the canvas
// renderer stamps onto a shot in flight, instead of a generic glowing circle. Browser-only
// (needs document/Image); the pure engine and the headless tests never touch it. Everything is memoised: the SVG is decoded once into a white
// "master", and each (icon, tank-colour) pair is baked once into a ready-to-draw chip.

import { INK } from '../engine/constants.ts';
import { mix } from '../engine/color.ts';
import { BALL, BATTERY, BLACK_HOLE, ICON_BODIES, ICON_VIEWBOX, ROCKET, SAW, WEAPON_ICON } from './weapon-icons.ts';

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

function buildChip(master: HTMLCanvasElement, color: string, iron: boolean): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = CHIP;
  const x = c.getContext('2d')!;
  // A dark rim (the shape stamped in a ring of INK) keeps the icon legible over bright skies,
  // matching the tanks' inked outlines; the bright body sits on top.
  const ink = tinted(master, INK);
  for (let k = 0; k < 8; k++) x.drawImage(ink, PAD + Math.cos((k / 8) * TAU) * 2, PAD + Math.sin((k / 8) * TAU) * 2);
  if (iron) {
    // The cannonball's SURFACE, which turns with the shot: cast iron holding a little of the firing
    // tank's colour, a band painted in that colour (so the roll is visible and the shot stays
    // owner-coded) and two casting pits. The light on it does not turn: see ballShade().
    const m = CHIP / 2, R = MASTER * BALL_R;
    x.save();
    x.beginPath(); x.arc(m, m, R, 0, TAU); x.clip();
    x.fillStyle = mix(color, '#262b34', 0.8); x.fillRect(0, 0, CHIP, CHIP);
    x.lineCap = 'round';
    x.strokeStyle = mix(color, '#ffffff', 0.3); x.lineWidth = R * 0.34;
    x.beginPath(); x.moveTo(m - R * 1.1, m + R * 0.12); x.quadraticCurveTo(m, m - R * 0.5, m + R * 1.1, m + R * 0.12); x.stroke();
    x.strokeStyle = '#0c0e1280'; x.lineWidth = R * 0.07;
    x.beginPath(); x.moveTo(m - R * 1.1, m + R * 0.33); x.quadraticCurveTo(m, m - R * 0.29, m + R * 1.1, m + R * 0.33); x.stroke();
    x.fillStyle = '#0c0e12a0';
    x.beginPath(); x.arc(m - R * 0.3, m + R * 0.55, R * 0.1, 0, TAU); x.arc(m + R * 0.42, m + R * 0.5, R * 0.07, 0, TAU); x.fill();
    x.restore();
    return c;
  }
  // Body: a lightened take on the firing tank's colour, so shots stay owner-coded but pop.
  x.drawImage(tinted(master, mix(color, '#ffffff', 0.45)), PAD, PAD);
  return c;
}

/** Radius of the cannonball, as a share of the icon box (matches its silhouette in ICON_BODIES). */
const BALL_R = 216 / 512;
let shade: HTMLCanvasElement | null = null;

/** The light on a cannonball: a soft highlight up and to the left, a glint, and the far side
 *  falling into shadow. Drawn over the spinning surface WITHOUT turning, so the ball reads as a
 *  lit sphere that rolls rather than a flat disc that spins. */
export function ballShade(): HTMLCanvasElement | null {
  if (shade || typeof document === 'undefined') return shade;
  const c = document.createElement('canvas');
  c.width = c.height = CHIP;
  const x = c.getContext('2d')!, m = CHIP / 2, R = MASTER * BALL_R;
  x.beginPath(); x.arc(m, m, R, 0, TAU); x.clip();
  const dark = x.createRadialGradient(m - R * 0.3, m - R * 0.35, R * 0.3, m, m, R * 1.02);
  dark.addColorStop(0, '#05070a00'); dark.addColorStop(0.6, '#05070a30'); dark.addColorStop(1, '#05070ad0');
  x.fillStyle = dark; x.fillRect(0, 0, CHIP, CHIP);
  const lit = x.createRadialGradient(m - R * 0.38, m - R * 0.42, 0, m - R * 0.38, m - R * 0.42, R * 0.8);
  lit.addColorStop(0, '#ffffffb0'); lit.addColorStop(0.35, '#ffffff38'); lit.addColorStop(1, '#ffffff00');
  x.fillStyle = lit; x.fillRect(0, 0, CHIP, CHIP);
  x.fillStyle = '#ffffffe6';
  x.beginPath(); x.ellipse(m - R * 0.42, m - R * 0.47, R * 0.16, R * 0.1, -0.7, 0, TAU); x.fill();
  // a little light bounced back off the ground onto the underside
  x.strokeStyle = '#cfe0ff38'; x.lineWidth = R * 0.09;
  x.beginPath(); x.arc(m, m, R * 0.9, 0.5, 1.45); x.stroke();
  return (shade = c);
}

// How a flight icon is turned in the air:
//  - SPIN: the round ones (the cannonball, the black hole's disc, a saw blade) keep rolling, and
//    the Battery tumbles end over end.
//  - SHADE: the cannonball also gets its fixed lighting laid over the turning surface.
//  - POINT: the rocket aims its nose down the shot. `base` is the angle the art's nose already
//    points, in canvas radians (0 = +x/right, +y = down), so we rotate by (heading − base).
// Anything else (the frog, the ghost) is held upright.
const SPIN_ICONS = new Set([BALL, BLACK_HOLE, SAW, BATTERY]);
const POINT_ICONS: Record<string, number> = {
  [ROCKET]: Math.PI / 4, // nose points down-right
};

export interface FlightOrient {
  spin: boolean; // keep a continuous roll (round / self-spinning art)
  shade?: boolean; // lay the cannonball's fixed lighting over it (see ballShade)
  base: number | null; // non-null → point the nose along flight, from this rest angle
}

/** Decide how a weapon's in-flight icon should be turned: spun, pointed down its path, or upright. */
export function iconFlight(wid: string | undefined): FlightOrient {
  const name = wid ? WEAPON_ICON[wid] : undefined;
  if (name && SPIN_ICONS.has(name)) return { spin: true, base: null, shade: name === BALL };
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
    chip = buildChip(master, color, name === BALL);
    chips.set(key, chip);
  }
  return chip;
}
