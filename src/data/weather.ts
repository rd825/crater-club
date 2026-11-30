// Weather. Ported from src/a_core.js:111-118; the blurbs (shown on the setup screen) describe what
// each one does to play in this build.

export interface Weather {
  label: string;
  over?: number; // overcast overlay opacity
  blurb: string;
}

export const WEATHER: Record<string, Weather> = {
  clear: { label: 'clear', blurb: 'Clear skies. No surprises.' },
  rain: { label: 'rain', over: 0.35, blurb: 'Fills craters with water, shrinks every blast and puts fires out.' },
  snow: { label: 'snow', over: 0.28, blurb: 'Freezes standing water, drifts into low ground, bogs rollers and treads, and cushions falls.' },
  fog: { label: 'fog', over: 0.25, blurb: 'Hides the trace of your last shot, and slows the computers’ ranging too.' },
  storm: { label: 'storm', over: 0.55, blurb: 'Gusting wind, heavy rain that floods low ground, and lightning after some shots.' },
  meteors: { label: 'meteors', blurb: 'Stray rocks may fall after any shot and punch new craters.' },
};
