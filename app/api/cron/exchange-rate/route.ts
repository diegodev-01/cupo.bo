import type { NextRequest } from "next/server";
import { verifyCronRequest } from "@/lib/cron";
import { getTodayExchangeRate } from "@/lib/fx/exchange-rate";

// verifyCronRequest reads request.headers, which keeps this handler dynamic under Cache
// Components: it is never prerendered or cached (the `dynamic` export is not supported).

export async function GET(request: NextRequest) {
  const denied = verifyCronRequest(request);
  if (denied) return denied;

  // isFallback covers both failure modes: the latest stored rate after a failed fetch
  // (source "db-latest") and the hard-coded rate (source "fallback"). Either way today's
  // official rate is missing, so the cron run is reported as failed.
  const fx = await getTodayExchangeRate();
  return Response.json(
    { rate: fx.rate, rateDate: fx.rateDate, source: fx.source },
    {
      status: fx.isFallback ? 502 : 200,
      headers: { "Cache-Control": "no-store" },
    },
  );
}
