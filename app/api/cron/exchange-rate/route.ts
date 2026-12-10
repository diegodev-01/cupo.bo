import type { NextRequest } from "next/server";
import { verifyCronRequest } from "@/lib/cron";
import { getTodayExchangeRate } from "@/lib/fx/exchange-rate";

// verifyCronRequest reads request.headers, which keeps this handler dynamic under Cache
// Components: it is never prerendered or cached (the `dynamic` export is not supported).

export async function GET(request: NextRequest) {
  const denied = verifyCronRequest(request);
  if (denied) return denied;

  const fx = await getTodayExchangeRate();
  return Response.json(
    { rate: fx.rate, rateDate: fx.rateDate, source: fx.source },
    {
      status: fx.source === "fallback" ? 502 : 200,
      headers: { "Cache-Control": "no-store" },
    },
  );
}
