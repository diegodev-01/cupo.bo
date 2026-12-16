/**
 * cupo.bo mark: two interlocking open arcs ("c" and its mirror), one teal and one lime,
 * like two shares joining into a whole. Single source of truth for the React logo, the
 * static SVGs in public/brand and the ImageResponse icons (app/icon, apple-icon, OG image).
 *
 * The geometry is plain data (stroke paths with round caps), so a browser and satori draw
 * the same shape. No masks or clip paths. This file has no imports and uses only erasable
 * TypeScript syntax, so scripts/generate-brand-svgs.mjs can import it with Node directly.
 */

export const MARK_VIEWBOX = "0 0 48 48";
export const MARK_SIZE = 48;
export const MARK_STROKE_WIDTH = 6;

// Ring radius, distance between the two ring centers, and half the opening of each arc.
const R = 14;
const CY = 24;
const LEFT_CX = 18;
const RIGHT_CX = 30;
const GAP_DEG = 40;
// Half-length (degrees) of the teal piece redrawn on top at the top crossing.
const OVER_DEG = 26;

const rad = (deg: number) => (deg * Math.PI) / 180;
const n = (v: number) => Math.round(v * 100) / 100;
// Point on a circle; angle in degrees, counterclockwise from 3 o'clock, y up on screen.
const pt = (cx: number, deg: number) =>
  `${n(cx + R * Math.cos(rad(deg)))} ${n(CY - R * Math.sin(rad(deg)))}`;

// Angle (on the left ring, from its center) of the crossing point of the two rings at the top.
const CROSS_DEG =
  (Math.atan2(
    Math.sqrt(R * R - ((RIGHT_CX - LEFT_CX) / 2) ** 2),
    (RIGHT_CX - LEFT_CX) / 2,
  ) *
    180) /
  Math.PI;

/** Color roles. Each surface maps a tone to a concrete color (CSS var, hex, ...). */
export type MarkTone = "teal" | "lime";

export type MarkLayer = {
  key: string;
  tone: MarkTone;
  /** SVG path data in the MARK_VIEWBOX space. Stroke only, round caps. */
  d: string;
};

/**
 * Draw order matters. The lime arc is drawn after the teal one, so lime passes over teal at the
 * bottom crossing. A short teal piece is drawn last around the top crossing, so teal passes over
 * lime there. The weave needs no knockout, only the order and two different colors.
 */
export const MARK_LAYERS: readonly MarkLayer[] = [
  {
    // Left ring, open on the right.
    key: "teal",
    tone: "teal",
    d: `M${pt(LEFT_CX, GAP_DEG)}A${R} ${R} 0 1 0 ${pt(LEFT_CX, -GAP_DEG)}`,
  },
  {
    // Right ring, open on the left.
    key: "lime",
    tone: "lime",
    d: `M${pt(RIGHT_CX, 180 - GAP_DEG)}A${R} ${R} 0 1 1 ${pt(RIGHT_CX, 180 + GAP_DEG)}`,
  },
  {
    key: "teal-over",
    tone: "teal",
    d: `M${pt(LEFT_CX, CROSS_DEG + OVER_DEG)}A${R} ${R} 0 0 1 ${pt(LEFT_CX, CROSS_DEG - OVER_DEG)}`,
  },
];

/** Pure brand colors (for navy and dark surfaces) and the darker shades for light surfaces. */
export const BRAND_COLORS = {
  navy: "#0B132B",
  slate: "#121824",
  offwhite: "#F8FAFC",
  /** Pure colors: 12:1 and 13.6:1 on navy. Use on dark backgrounds. */
  dark: { teal: "#00E5FF", lime: "#39FF14" },
  /** Same hues, darkened for >= 3:1 (graphics) on #FFFFFF and #F8FAFC. */
  light: { teal: "#009AB0", lime: "#22A20A" },
} as const;
