// Ground-shaping tools. Verbatim port of src/a_core.js:81-86.

export interface Shape {
  name: string;
  desc: string;
}

export type ShapeTool = 'dig' | 'burrow' | 'wall' | 'bridge';

export const SHAPES: Record<ShapeTool, Shape> = {
  dig: { name: 'Dig', desc: 'Bore a deep, widening tunnel along your barrel. Frees a buried tank.' },
  burrow: { name: 'Mound', desc: 'Pile up a pillar of earth under your tank and ride it to the high ground.' },
  wall: { name: 'Wall', desc: 'Raise brick walls on both sides of your tank — cover your own shots clear.' },
  bridge: { name: 'Bridge', desc: 'Lay a bridge from your treads along your aim, up or down, over gaps, water or lava.' },
};
