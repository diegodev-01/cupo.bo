import "server-only";

import { cookies } from "next/headers";
import { FLASH_COOKIE, type ToastKey } from "@/lib/toast-messages";

/**
 * Queues a success toast for the page a server action is about to redirect to. The client
 * (components/flash-toast.tsx) reads and removes the cookie. Only a whitelisted key is stored,
 * so it must be readable from JS (httpOnly: false) and short-lived.
 */
export async function setFlashSuccess(key: ToastKey): Promise<void> {
  (await cookies()).set(FLASH_COOKIE, JSON.stringify({ type: "success", key }), {
    path: "/",
    maxAge: 30,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    httpOnly: false,
  });
}
