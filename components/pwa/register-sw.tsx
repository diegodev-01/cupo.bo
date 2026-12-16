"use client";

import { useEffect } from "react";

/** Registers /sw.js once. Renders nothing and never throws. */
export function RegisterServiceWorker() {
  useEffect(() => {
    // In development a worker would outlive the dev server and fight with HMR. To test it,
    // run `next build && next start` (or `next dev --experimental-https` for push).
    if (process.env.NODE_ENV !== "production") return;
    if (!("serviceWorker" in navigator)) return;

    navigator.serviceWorker
      .register("/sw.js", { scope: "/", updateViaCache: "none" })
      .catch(() => {
        // Not installable or push-capable without it, but the app works fine.
      });
  }, []);

  return null;
}
