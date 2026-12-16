import { renderBadgeIcon } from "@/lib/pwa/icon-image";

// Monochrome 96x96 notification badge for public/sw.js: solid white mark on a transparent
// background (Android uses only the alpha channel). A route handler, like icon-maskable, so
// it does not become a <link rel="icon"> tag.
export function GET() {
  return renderBadgeIcon(96);
}
