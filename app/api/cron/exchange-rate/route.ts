import { createHash, timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { getTodayExchangeRate } from "@/lib/fx/exchange-rate";

// Reading request.headers keeps this handler dynamic under Cache Components: it is never
// prerendered or cached, so it runs on every call (no `dynamic` export needed or allowed).

function safeEqual(a: string, b: string) {
  // Hashing first gives equal-length buffers, which timingSafeEqual requires.
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

export async function GET(request: NextRequest) {
  const authorization = request.headers.get("authorization");
  const secret = process.env.CRON_SECRET;
  if (!secret || !authorization || !safeEqual(authorization, `Bearer ${secret}`)) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }

  const fx = await getTodayExchangeRate();
  return Response.json(
    { rate: fx.rate, rateDate: fx.rateDate, source: fx.source },
    {
      status: fx.source === "fallback" ? 502 : 200,
      headers: { "Cache-Control": "no-store" },
    },
  );
}
