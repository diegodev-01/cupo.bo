import type { NextRequest } from "next/server";
import { logError } from "@/lib/action-utils";
import { verifyCronRequest } from "@/lib/cron";
import { getLaPazDate, getTodayExchangeRate } from "@/lib/fx/exchange-rate";
import { getAdminClient } from "@/lib/backend/admin";
import { sendDailyPushReminders } from "@/lib/push/reminders";

// verifyCronRequest reads request.headers, which keeps this handler dynamic under Cache
// Components: it is never prerendered or cached.

const NO_STORE = { "Cache-Control": "no-store" };

export async function GET(request: NextRequest) {
  const denied = verifyCronRequest(request);
  if (denied) return denied;

  // Without any real rate the amounts would be a guess. The SQL function catches up on
  // missed days, so tomorrow's run recovers.
  const fx = await getTodayExchangeRate();
  if (fx.source === "fallback") {
    console.error("billing-cycle: no exchange rate available, skipping run");
    return Response.json(
      { error: "no_exchange_rate" },
      { status: 503, headers: NO_STORE },
    );
  }

  const today = getLaPazDate();
  const { data, error } = await getAdminClient().rpc("generate_billing_records", {
    p_today: today,
    p_rate: fx.rate,
    p_rate_date: fx.rateDate,
  });
  if (error) {
    logError("billing-cycle: generate_billing_records failed", error);
    return Response.json(
      { error: "billing_failed" },
      { status: 500, headers: NO_STORE },
    );
  }

  const result = (data ?? {}) as { created?: number; flagged?: number };

  // Never throws: a push failure (or push being off) must not fail the billing run.
  const pushed = await sendDailyPushReminders(today);

  return Response.json(
    {
      today,
      rate: fx.rate,
      source: fx.source,
      created: result.created ?? 0,
      flagged: result.flagged ?? 0,
      pushed,
    },
    { headers: NO_STORE },
  );
}
