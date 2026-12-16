import { renderPwaIcon } from "@/lib/pwa/icon-image";

// Generates /icon/32 (tab favicon), /icon/192 and /icon/512 (purpose "any" in app/manifest.ts).
// They are also emitted as <link rel="icon"> tags, next to app/favicon.ico. The maskable variant
// is a separate route handler so it is not.
export function generateImageMetadata() {
  return [32, 192, 512].map((size) => ({
    id: String(size),
    size: { width: size, height: size },
    contentType: "image/png",
  }));
}

export default async function Icon({ id }: { id: Promise<string | number> }) {
  return renderPwaIcon(Number(await id), "any");
}
