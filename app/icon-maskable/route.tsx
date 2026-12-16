import { renderPwaIcon } from "@/lib/pwa/icon-image";

// Maskable 512x512 icon for app/manifest.ts. A route handler (not the `icon` file convention)
// so it does not become a <link rel="icon"> tag: its padding looks wrong as a favicon.
export function GET() {
  return renderPwaIcon(512, "maskable");
}
