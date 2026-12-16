"use client";

import { useEffect } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import toast from "react-hot-toast";
import {
  FLASH_COOKIE,
  SUCCESS_MESSAGES,
  isToastKey,
} from "@/lib/toast-messages";

function takeFlashCookie(): string | null {
  const prefix = `${FLASH_COOKIE}=`;
  const entry = document.cookie
    .split("; ")
    .find((part) => part.startsWith(prefix));
  if (!entry) return null;
  // Expire it with the same path it was set with.
  document.cookie = `${FLASH_COOKIE}=; path=/; max-age=0; samesite=lax`;
  return entry.slice(prefix.length);
}

/**
 * Shows the toast queued by a server action that redirected (see lib/flash.ts). It runs after
 * every navigation, so a redirect must land on a different URL than the one the user was on.
 * Render it inside <Suspense>: useSearchParams opts out of static rendering.
 */
export function FlashToast() {
  const pathname = usePathname();
  const search = useSearchParams().toString();

  useEffect(() => {
    const raw = takeFlashCookie();
    if (!raw) return;
    try {
      const flash: unknown = JSON.parse(decodeURIComponent(raw));
      if (typeof flash !== "object" || flash === null) return;
      const { type, key } = flash as { type?: unknown; key?: unknown };
      if (type === "success" && isToastKey(key)) {
        toast.success(SUCCESS_MESSAGES[key], { id: key });
      }
    } catch {
      // Malformed cookie: ignore it, it has already been removed.
    }
  }, [pathname, search]);

  return null;
}
