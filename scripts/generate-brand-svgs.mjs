// Writes the static brand SVGs to public/brand from lib/brand/mark.ts, so they draw the same
// mark as components/Logo.tsx and the PWA/OG images. Run: node scripts/generate-brand-svgs.mjs
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  BRAND_COLORS,
  MARK_LAYERS,
  MARK_SIZE,
  MARK_STROKE_WIDTH,
  MARK_VIEWBOX,
} from "../lib/brand/mark.ts";

const OUT_DIR = join(import.meta.dirname, "..", "public", "brand");

// Wordmark. Static SVG text relies on the viewer having a font: Geist is used if installed,
// otherwise the system sans. Files shown through <img> cannot load web fonts, so the width
// is a little generous to absorb the fallback font.
const FONT = "Geist, ui-sans-serif, system-ui, sans-serif";
const FONT_SIZE = 36; // 0.75 x the 48 box, same ratio as components/Logo.tsx
const TEXT_X = MARK_SIZE + 11; // gap of 0.3em
const TEXT_BASELINE = 35.5;
const LOGO_WIDTH = 196;

const paths = (colors) =>
  MARK_LAYERS.map((l) => `<path d="${l.d}" stroke="${colors[l.tone]}"/>`).join("");

const markGroup = (colors) =>
  `<g fill="none" stroke-width="${MARK_STROKE_WIDTH}" stroke-linecap="round">${paths(colors)}</g>`;

const wordmark = ({ text, accent }) =>
  `<text x="${TEXT_X}" y="${TEXT_BASELINE}" font-family="${FONT}" font-size="${FONT_SIZE}" letter-spacing="-1.8"><tspan font-weight="600" fill="${text}">cupo</tspan><tspan font-weight="500" fill="${accent}">.bo</tspan></text>`;

const svg = (w, h, body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">${body}</svg>\n`;

const { light, dark, navy, offwhite } = BRAND_COLORS;
const LIGHT_TEXT = navy;
const LIGHT_ACCENT = "#0E7490"; // 5.4:1 on white
const MONO = { teal: "currentColor", lime: "currentColor" };

const PAD = 24;
const files = {
  "cupo-isotype.svg": svg(MARK_SIZE, MARK_SIZE, markGroup(light)),
  "cupo-isotype-dark.svg": svg(MARK_SIZE, MARK_SIZE, markGroup(dark)),
  "cupo-isotype-mono.svg": svg(MARK_SIZE, MARK_SIZE, markGroup(MONO)),
  "cupo-logo.svg": svg(
    LOGO_WIDTH,
    MARK_SIZE,
    markGroup(light) + wordmark({ text: LIGHT_TEXT, accent: LIGHT_ACCENT }),
  ),
  "cupo-logo-dark.svg": svg(
    LOGO_WIDTH,
    MARK_SIZE,
    markGroup(dark) + wordmark({ text: offwhite, accent: dark.teal }),
  ),
  "cupo-logo-on-navy.svg": svg(
    LOGO_WIDTH + PAD * 2,
    MARK_SIZE + PAD * 2,
    `<rect width="${LOGO_WIDTH + PAD * 2}" height="${MARK_SIZE + PAD * 2}" rx="16" fill="${navy}"/>` +
      `<g transform="translate(${PAD} ${PAD})">${markGroup(dark)}${wordmark({ text: offwhite, accent: dark.teal })}</g>`,
  ),
};

// MARK_VIEWBOX is the 48 x 48 box assumed above.
if (MARK_VIEWBOX !== `0 0 ${MARK_SIZE} ${MARK_SIZE}`) {
  throw new Error(`Unexpected mark viewBox: ${MARK_VIEWBOX}`);
}

await mkdir(OUT_DIR, { recursive: true });
for (const [name, content] of Object.entries(files)) {
  await writeFile(join(OUT_DIR, name), content);
  console.log(`${name} ${Buffer.byteLength(content)} bytes`);
}
