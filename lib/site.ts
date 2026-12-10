import "server-only";
import { headers } from "next/headers";

/**
 * Public origin of the site, used in links that leave the app (WhatsApp reminders).
 * NEXT_PUBLIC_SITE_URL wins; otherwise it is rebuilt from the request headers. Must be
 * called where request-time APIs are allowed (inside Suspense).
 */
export async function getSiteOrigin(): Promise<string> {
  const configured = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (configured) {
    try {
      const url = new URL(configured);
      if (url.protocol === "https:" || url.protocol === "http:") {
        return url.origin;
      }
    } catch {
      // fall through to the request host
    }
  }

  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host");
  if (!host || !/^[A-Za-z0-9.\-:\[\]]+$/.test(host)) return "";
  const proto =
    h.get("x-forwarded-proto")?.split(",")[0]?.trim() ||
    (host.startsWith("localhost") || host.startsWith("127.0.0.1")
      ? "http"
      : "https");
  return `${proto === "http" ? "http" : "https"}://${host}`;
}
