import type { PlayerColor } from './colors';

/**
 * The crewmate's artwork as SVG path data in crewmate units (feet at 0,0; top
 * of the head at about 1,-37; facing right). Shared by the canvas and SVG
 * renderers. Shapes that make up the body are outlined first and filled after,
 * so no line shows where the legs join it.
 */

/** Shades of the player's colour. */
export interface CrewTones {
  body: string;
  shadow: string;
  /** Glints on the lit side. */
  light: string;
  /** Between body and shadow: the backpack's lit face. */
  mid: string;
  /** Darker than the shadow: creases. */
  deep: string;
}

export interface CrewPart {
  d: string;
  fill: keyof CrewTones;
}

export const OUTLINE = '#0b0b10';
/** Outline width for the body shapes: the fill covers the inner half. */
export const BODY_LINE = 3.6;

function mix(a: string, b: string, k: number): string {
  const ch = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
  return `rgb(${[0, 1, 2].map((i) => Math.round(ch(a, i) * (1 - k) + ch(b, i) * k)).join(',')})`;
}

const toneCache = new Map<PlayerColor, CrewTones>();
export function tonesOf(c: PlayerColor): CrewTones {
  let t = toneCache.get(c);
  if (!t) {
    t = { body: c.body, shadow: c.shadow, light: mix(c.body, '#ffffff', 0.42), mid: mix(c.shadow, c.body, 0.5), deep: mix(c.shadow, '#000000', 0.32) };
    toneCache.set(c, t);
  }
  return t;
}

const DOME = 'L-11 -25 C-11 -41 13 -41 13 -25';
const HIPS = 'L13 -18 C13 -12.5 10 -10 6 -10 L-4 -10 C-8 -10 -11 -12.5 -11 -18 Z';
export const BODY = `M-11 -18 ${DOME} ${HIPS}`;
export const GHOST_BODY = `M-11 -8 ${DOME} L13 -8 Q10 -2 7 -6 Q4 0 1 -6 Q-2 0 -5 -6 Q-8 -2 -11 -8 Z`;

const GLINT: CrewPart = {
  d: 'M-4.6 -32.6 C-3 -35 0.4 -36 3.6 -35.6 C4.8 -35.3 4.6 -34.2 3.4 -34.2 C0.6 -34.2 -1.6 -33.4 -3.2 -31.6 C-4.2 -30.8 -5.2 -31.6 -4.6 -32.6 Z',
  fill: 'light',
};
/** Goes over a body filled with the shadow colour, so the shade runs unbroken into the back leg. */
export const BODY_PARTS: readonly CrewPart[] = [
  { d: 'M-7.25 -34 C-0.5 -40 13 -37 13 -25 L13 -18 C13 -12.5 10 -10 6 -10 L4 -10 C-7 -12 -9 -23 -7.25 -34 Z', fill: 'body' },
  GLINT,
];
export const GHOST_PARTS: readonly CrewPart[] = [
  { d: 'M-11 -8 L-11 -25 C-11 -29 -9.5 -32 -7.25 -34 C-8.6 -23 -7 -14 -4.4 -5.2 L-5 -6 Q-8 -2 -11 -8 Z', fill: 'shadow' },
  GLINT,
];

export const PACK = 'M-13 -31 L-8 -31 L-8 -13 L-13 -13 C-15.8 -13 -17 -14.4 -17 -17 L-17 -27 C-17 -29.6 -15.8 -31 -13 -31 Z';
export const PACK_PARTS: readonly CrewPart[] = [
  { d: 'M-13 -31 L-8 -31 L-8 -24 L-17 -24 L-17 -27 C-17 -29.6 -15.8 -31 -13 -31 Z', fill: 'mid' },
  { d: 'M-17 -24.4 L-8 -24.4 L-8 -23 L-17 -23 Z', fill: 'deep' },
];

export interface LegPose {
  /** Middle of the sole. */
  x: number;
  y: number;
  /** Foot rotation in radians. */
  tilt: number;
}
export const BACK_FOOT: LegPose = { x: -6.5, y: 0, tilt: 0 };
export const FRONT_FOOT: LegPose = { x: 8.5, y: 0, tilt: 0 };
/** Where each leg leaves the body: x of its rear and front edges. */
export const BACK_HIP = [-11, 0] as const;
export const FRONT_HIP = [3, 13] as const;
const HIP_Y = -18;

type Point = readonly [number, number];

/**
 * A leg as one curve from the body's sides down to the foot, so it stays
 * attached in any pose. `toGround` maps a point on the (leaning, bobbing) body
 * to where it is relative to the feet.
 */
export function legPath(hip: readonly [number, number], foot: LegPose, toGround: (x: number, y: number) => Point = (x, y) => [x, y]): string {
  const cos = Math.cos(foot.tilt);
  const sin = Math.sin(foot.tilt);
  const f = (x: number, y: number) => `${(foot.x + x * cos - y * sin).toFixed(2)} ${(foot.y + x * sin + y * cos).toFixed(2)}`;
  const b = (x: number, y: number) => toGround(x, y).map((v) => v.toFixed(2)).join(' ');
  const [rear, front] = hip;
  return (
    `M${b(rear, HIP_Y)} C${b(rear, HIP_Y + 6)} ${f(-4.5, -9)} ${f(-4.5, -3.6)} C${f(-4.5, -1)} ${f(-3.4, 0)} ${f(-1.2, 0)} ` +
    `L${f(1.2, 0)} C${f(3.4, 0)} ${f(4.5, -1)} ${f(4.5, -3.6)} C${f(4.5, -9)} ${b(front, HIP_Y + 6)} ${b(front, HIP_Y)} Z`
  );
}

/** Shade along the sole of the near foot, relative to the middle of the sole. */
export const FOOT_SHADE = 'M-4.5 -3.6 C-3.6 -2.2 -1 -2 4.35 -2.4 C3.9 -0.7 3 0 1.2 0 L-1.2 0 C-3.4 0 -4.5 -1 -4.5 -3.6 Z';

/** Visor, back to front. The first shape is the outlined glass. */
export const VISOR = 'M3.6 -31.4 L8.6 -31.4 C12.8 -31.4 15 -29.2 15 -26 C15 -22.8 12.8 -20.6 8.6 -20.6 L3.6 -20.6 C-0.4 -20.6 -2.6 -22.8 -2.6 -26 C-2.6 -29.2 -0.4 -31.4 3.6 -31.4 Z';
export const VISOR_PARTS: readonly { d: string; fill: string }[] = [
  { d: VISOR, fill: '#466f8a' },
  { d: 'M4.6 -31 L8.8 -31 C12.6 -31 14.4 -29.2 14.4 -26.8 C14.4 -24.4 12.6 -23 9 -23 L4.8 -23 C1.2 -23 -0.8 -24.4 -0.8 -27 C-0.8 -29.4 1 -31 4.6 -31 Z', fill: '#96d3e8' },
  { d: 'M6.8 -29.9 L9.4 -29.9 C11.6 -29.9 12.9 -28.9 12.9 -27.8 C12.9 -27 12.1 -26.8 11 -27.1 C9.6 -27.5 8.2 -27.6 6.8 -27.6 C5 -27.6 5 -29.9 6.8 -29.9 Z', fill: '#ffffff' },
];

/** Height where a dead body is cut in half. */
export const CUT = -20;
export const TORSO = 'M-11 -18 L-11 -20 L-7 -22.5 L-3 -20 L1 -22.5 L5 -20 L9 -22.5 L13 -20 L13 -18 C13 -12.5 10 -10 6 -10 L-4 -10 C-8 -10 -11 -12.5 -11 -18 Z';
/** The torso's lit side, over the shadow colour. */
export const TORSO_LIT = 'M-7.6 -22.1 L-7 -22.5 L-3 -20 L1 -22.5 L5 -20 L9 -22.5 L13 -20 L13 -18 C13 -12.5 10 -10 6 -10 L4 -10 C-3 -11.4 -6.6 -16.4 -7.6 -22.1 Z';
export const PACK_STUB = 'M-17 -20 L-8 -20 L-8 -13 L-13 -13 C-15.8 -13 -17 -14.4 -17 -17 Z';
export const FLESH = '#f0b9b9';
export const FLESH_LINE = '#b8565a';
export const BONE_FILL = '#f4f1ea';
/** The bone, standing on the cut at (0,0). */
export const BONE = 'M-2.1 0 L-2.1 -9.2 C-5.6 -8.6 -6.2 -13.4 -3 -14 C-1.6 -14.3 -0.5 -13.6 0 -12.6 C0.5 -13.6 1.6 -14.3 3 -14 C6.2 -13.4 5.6 -8.6 2.1 -9.2 L2.1 0 Z';
export const BONE_X = 2.5;
export const BONE_TILT = -0.28;
