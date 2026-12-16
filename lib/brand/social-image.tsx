import { ImageResponse } from "next/og";
import {
  BRAND_COLORS,
  MARK_LAYERS,
  MARK_STROKE_WIDTH,
  MARK_VIEWBOX,
} from "@/lib/brand/mark";

export const SOCIAL_IMAGE_SIZE = { width: 1200, height: 630 } as const;
export const SOCIAL_IMAGE_ALT =
  "cupo.bo: comparte suscripciones en grupo y paga tu parte en bolivianos";

const TAGLINE = "Comparte suscripciones en grupo. Paga tu parte en bolivianos con QR.";
const MARK_PX = 200;

/** Shared by app/opengraph-image.tsx and app/twitter-image.tsx: brand on navy, 1200 x 630. */
export function renderSocialImage() {
  const colors = BRAND_COLORS.dark;

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          background: BRAND_COLORS.navy,
        }}
      >
        <div style={{ display: "flex", alignItems: "center" }}>
          <svg
            width={MARK_PX}
            height={MARK_PX}
            viewBox={MARK_VIEWBOX}
            fill="none"
            strokeWidth={MARK_STROKE_WIDTH}
            strokeLinecap="round"
          >
            {MARK_LAYERS.map((layer) => (
              <path key={layer.key} d={layer.d} stroke={colors[layer.tone]} />
            ))}
          </svg>
          <div
            style={{
              display: "flex",
              marginLeft: 48,
              fontSize: 150,
              letterSpacing: -7,
              lineHeight: 1,
            }}
          >
            <span style={{ color: BRAND_COLORS.offwhite, fontWeight: 700 }}>
              cupo
            </span>
            <span style={{ color: colors.teal, fontWeight: 500 }}>.bo</span>
          </div>
        </div>
        <div
          style={{
            display: "flex",
            marginTop: 56,
            maxWidth: 900,
            textAlign: "center",
            fontSize: 38,
            lineHeight: 1.3,
            color: BRAND_COLORS.offwhite,
            opacity: 0.8,
          }}
        >
          {TAGLINE}
        </div>
      </div>
    ),
    { ...SOCIAL_IMAGE_SIZE },
  );
}
