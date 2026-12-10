"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

const MIN_INTERVAL_MS = 5000;

/**
 * Re-fetches the server components of the current route when the tab regains focus, so
 * payment states stay fresh without Realtime. Throttled to avoid bursts of requests.
 */
export function FocusRefresh() {
  const router = useRouter();

  useEffect(() => {
    let last = Date.now();
    const refresh = () => {
      if (document.visibilityState === "hidden") return;
      const now = Date.now();
      if (now - last < MIN_INTERVAL_MS) return;
      last = now;
      router.refresh();
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [router]);

  return null;
}
