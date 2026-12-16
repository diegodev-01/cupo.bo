import { ImageResponse } from "next/og";
import {
  BRAND_COLORS,
  MARK_LAYERS,
  MARK_STROKE_WIDTH,
  MARK_VIEWBOX,
} from "@/lib/brand/mark";

/**
 * Navy background and the pure teal/lime of the mark (lib/brand/mark.ts). The icon is always
 * dark, so it uses the dark-surface colors.
 */
const BACKGROUND = BRAND_COLORS.navy;
const COLORS = BRAND_COLORS.dark;

/**
 * - any: rounded square on a transparent background (browser tab, install dialog).
 * - maskable: full bleed with the mark inside the central safe zone (the OS crops it).
 * - apple: full bleed and opaque (iOS rounds the corners and fills transparency with black).
 */
export type PwaIconVariant = "any" | "maskable" | "apple";

// Size of the 48 x 48 mark box as a fraction of the icon. The drawn mark is 46 x 34 units
// inside that box.
function markScale(size: number, variant: PwaIconVariant) {
  // The safe zone is a circle of 80% of the icon. The mark's corners are 0.6 of the box from
  // its center, so a box of 0.6 of the icon keeps them inside that circle (0.36 < 0.4).
  if (variant === "maskable") return 0.6;
  // Favicon sizes: use the space, a 2px stroke is what keeps the mark readable.
  if (size <= 64) return 0.86;
  return 0.72;
}

export function renderPwaIcon(size: number, variant: PwaIconVariant) {
  const markSize = Math.round(size * markScale(size, variant));

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: BACKGROUND,
          borderRadius: variant === "any" ? Math.round(size * 0.22) : 0,
        }}
      >
        <svg
          width={markSize}
          height={markSize}
          viewBox={MARK_VIEWBOX}
          fill="none"
          strokeWidth={MARK_STROKE_WIDTH}
          strokeLinecap="round"
        >
          {MARK_LAYERS.map((layer) => (
            <path
              key={layer.key}
              d={layer.d}
              stroke={COLORS[layer.tone]}
            />
          ))}
        </svg>
      </div>
    ),
    { width: size, height: size },
  );
}

// Android notification badges keep only the alpha channel, so the mark must be a single solid
// color on a transparent background. The weave is lost (all arcs are white), so the arcs
// merge where they cross. The stroke stays at the regular width: a thicker one closes the
// openings and the mark turns into a blob at the ~24px the status bar shows.
const BADGE_STROKE_WIDTH = MARK_STROKE_WIDTH;

export function renderBadgeIcon(size: number) {
  const markSize = Math.round(size * 0.9);

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <svg
          width={markSize}
          height={markSize}
          viewBox={MARK_VIEWBOX}
          fill="none"
          strokeWidth={BADGE_STROKE_WIDTH}
          strokeLinecap="round"
        >
          {MARK_LAYERS.map((layer) => (
            <path key={layer.key} d={layer.d} stroke="#FFFFFF" />
          ))}
        </svg>
      </div>
    ),
    { width: size, height: size },
  );
}
