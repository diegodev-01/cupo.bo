import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "cupo.bo",
    short_name: "cupo.bo",
    description:
      "Organiza suscripciones en grupo y paga tu parte en bolivianos con QR bancario.",
    start_url: "/dashboard",
    scope: "/",
    display: "standalone",
    lang: "es",
    // Light theme --background (hsl(0 0% 100%)); the dark value is set in the viewport export.
    background_color: "#ffffff",
    theme_color: "#ffffff",
    icons: [
      { src: "/icon/192", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon/512", sizes: "512x512", type: "image/png", purpose: "any" },
      {
        src: "/icon-maskable",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
