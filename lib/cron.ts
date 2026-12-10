import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";

function safeEqual(a: string, b: string) {
  // Hashing first gives equal-length buffers, which timingSafeEqual requires.
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

/**
 * Checks `Authorization: Bearer ${CRON_SECRET}` (what the GitHub Actions cron workflow sends). Returns a 401
 * Response to send back, or null when the request is authorized. Reading the request
 * headers also keeps the calling route handler dynamic under Cache Components.
 */
export function verifyCronRequest(request: Request): Response | null {
  const authorization = request.headers.get("authorization");
  const secret = process.env.CRON_SECRET;
  if (
    !secret ||
    !authorization ||
    !safeEqual(authorization, `Bearer ${secret}`)
  ) {
    return Response.json(
      { error: "unauthorized" },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }
  return null;
}
