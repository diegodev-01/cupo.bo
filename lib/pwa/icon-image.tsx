import { ImageResponse } from "next/og";

// Brand colors from globals.css (light theme): --primary and --primary-foreground.
const BACKGROUND = "#171717"; // hsl(0 0% 9%)
const FOREGROUND = "#fafafa"; // hsl(0 0% 98%)

/**
 * - any: rounded square on a transparent background (browser tab, install dialog).
 * - maskable: full bleed with the mark inside the central safe zone (the OS crops it).
 * - apple: full bleed and opaque (iOS rounds the corners and fills transparency with black).
 */
export type PwaIconVariant = "any" | "maskable" | "apple";

const GLYPH_SCALE: Record<PwaIconVariant, number> = {
  any: 0.8,
  apple: 0.8,
  // The safe zone is a circle of 80% of the icon. A "c" at 0.6 stays well inside it.
  maskable: 0.6,
};

export function renderPwaIcon(size: number, variant: PwaIconVariant) {
  const fontSize = Math.round(size * GLYPH_SCALE[variant]);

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
          color: FOREGROUND,
          fontSize,
          fontWeight: 700,
          lineHeight: 1,
        }}
      >
        {/* A lowercase "c" has no ascender, so it sits low in a centered line box.
            Centering applies half of this negative margin. */}
        <span
          style={{ display: "flex", marginTop: -Math.round(fontSize * 0.17) }}
        >
          c
        </span>
      </div>
    ),
    { width: size, height: size },
  );
}
