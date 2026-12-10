import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getAdminClient } from "@/lib/supabase/admin";

export type FxRate = {
  rate: number;
  /** Day the rate belongs to (YYYY-MM-DD, America/La_Paz). */
  rateDate: string;
  /** Date the provider says the rate is effective from (YYYY-MM-DD), when known. */
  effectiveDate: string | null;
  /** ISO timestamp of when the rate was stored. */
  fetchedAt: string;
  source: "db" | "bcb" | "db-latest" | "fallback";
  /** True when the rate is not today's official rate (stale or hard-coded). */
  isFallback: boolean;
};

const DEFAULT_API_URL = "https://apibcb.cucu.bo/api/v1/tc/oficial";
const DEFAULT_FALLBACK_RATE = 6.96;
const API_TIMEOUT_MS = 5000;
const RATE_MIN = 1;
const RATE_MAX = 100;
// A failed or abandoned claim can be taken over again after this cooldown.
const RETRY_AFTER_MS = 10 * 60 * 1000;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

type RateRow = {
  rate: number | string;
  rate_date: string;
  effective_date: string | null;
  fetched_at: string;
  is_fallback: boolean | null;
};

const RATE_COLUMNS = "rate, rate_date, effective_date, fetched_at, is_fallback";

/** Calendar date in Bolivia (YYYY-MM-DD). The en-CA locale formats dates as ISO. */
export function getLaPazDate(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/La_Paz",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

function isRealDate(value: string): boolean {
  if (!DATE_RE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(value);
}

/**
 * Validates the Cucu official-rate payload:
 * `{ "tc_oficial": { "valor": 11.97, "fecha": "2026-10-06" } }`.
 * Returns null when the shape, the value (finite number in [1, 100]) or the date is wrong.
 */
export function parseCucuOfficialRate(
  json: unknown,
): { rate: number; effectiveDate: string } | null {
  if (typeof json !== "object" || json === null) return null;
  const official = (json as Record<string, unknown>).tc_oficial;
  if (typeof official !== "object" || official === null) return null;

  const { valor, fecha } = official as Record<string, unknown>;
  if (typeof valor !== "number" || !Number.isFinite(valor)) return null;
  if (valor < RATE_MIN || valor > RATE_MAX) return null;
  if (typeof fecha !== "string" || !isRealDate(fecha)) return null;

  return { rate: valor, effectiveDate: fecha };
}

function describeError(err: unknown): string {
  if (err instanceof Error) return `${err.name}: ${err.message}`.slice(0, 300);
  return "unknown error";
}

function toFxRate(
  row: RateRow,
  source: FxRate["source"],
  isFallback: boolean,
): FxRate {
  return {
    rate: Number(row.rate),
    rateDate: row.rate_date,
    effectiveDate: row.effective_date,
    fetchedAt: row.fetched_at,
    source,
    isFallback,
  };
}

function validRow(row: RateRow | null): RateRow | null {
  if (!row) return null;
  const rate = Number(row.rate);
  return Number.isFinite(rate) && rate > 0 ? row : null;
}

async function readRateForDate(
  admin: SupabaseClient,
  rateDate: string,
): Promise<RateRow | null> {
  const { data, error } = await admin
    .from("exchange_rates")
    .select(RATE_COLUMNS)
    .eq("base", "USD")
    .eq("target", "BOB")
    .eq("rate_date", rateDate)
    .maybeSingle<RateRow>();
  if (error) {
    console.error("fx: reading today's rate failed", {
      code: error.code,
      message: error.message,
    });
    return null;
  }
  return validRow(data);
}

async function readLatestRate(admin: SupabaseClient): Promise<RateRow | null> {
  const { data, error } = await admin
    .from("exchange_rates")
    .select(RATE_COLUMNS)
    .eq("base", "USD")
    .eq("target", "BOB")
    .order("rate_date", { ascending: false })
    .order("fetched_at", { ascending: false })
    .limit(1)
    .maybeSingle<RateRow>();
  if (error) {
    console.error("fx: reading the latest rate failed", {
      code: error.code,
      message: error.message,
    });
    return null;
  }
  return validRow(data);
}

/**
 * Decides which instance calls the provider today. The insert with ignoreDuplicates is
 * `INSERT ... ON CONFLICT DO NOTHING RETURNING`, so only the request that creates the row
 * gets it back. A claim that failed (or never finished) can be taken over after
 * RETRY_AFTER_MS with a single conditional UPDATE, which is atomic as well.
 */
async function claimToday(
  admin: SupabaseClient,
  today: string,
): Promise<boolean> {
  const { data: inserted, error: insertError } = await admin
    .from("fx_fetch_log")
    .upsert({ rate_date: today }, { onConflict: "rate_date", ignoreDuplicates: true })
    .select("rate_date");
  if (insertError) {
    console.error("fx: claiming the daily fetch failed", {
      code: insertError.code,
      message: insertError.message,
    });
    return false;
  }
  if (inserted && inserted.length > 0) return true;

  const now = Date.now();
  const { data: retaken, error: retakeError } = await admin
    .from("fx_fetch_log")
    .update({
      attempted_at: new Date(now).toISOString(),
      success: null,
      error: null,
    })
    .eq("rate_date", today)
    .or("success.is.null,success.eq.false")
    .lt("attempted_at", new Date(now - RETRY_AFTER_MS).toISOString())
    .select("rate_date");
  if (retakeError) {
    console.error("fx: retaking the daily fetch failed", {
      code: retakeError.code,
      message: retakeError.message,
    });
    return false;
  }
  return !!retaken && retaken.length > 0;
}

async function fetchOfficialRate(): Promise<{
  rate: number;
  effectiveDate: string;
}> {
  const res = await fetch(process.env.FX_API_URL || DEFAULT_API_URL, {
    headers: { Accept: "application/json", "User-Agent": "cupo.bo/1.0" },
    signal: AbortSignal.timeout(API_TIMEOUT_MS),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`exchange rate API answered ${res.status}`);

  const parsed = parseCucuOfficialRate(await res.json());
  if (!parsed) throw new Error("exchange rate API returned an unexpected payload");
  return parsed;
}

function hardCodedFallback(today: string): FxRate {
  const configured = Number(process.env.FX_FALLBACK_RATE ?? DEFAULT_FALLBACK_RATE);
  const rate =
    Number.isFinite(configured) && configured > 0
      ? configured
      : DEFAULT_FALLBACK_RATE;
  // Never persisted: it only keeps the UI usable while the cache is empty.
  return {
    rate,
    rateDate: today,
    effectiveDate: null,
    fetchedAt: new Date().toISOString(),
    source: "fallback",
    isFallback: true,
  };
}

async function latestOrFallback(
  admin: SupabaseClient,
  today: string,
): Promise<FxRate> {
  const latest = await readLatestRate(admin);
  if (!latest) return hardCodedFallback(today);
  // The winner may have stored today's rate in the meantime.
  if (latest.rate_date === today) return toFxRate(latest, "db", false);
  return toFxRate(latest, "db-latest", true);
}

/**
 * USD->BOB rate for today (America/La_Paz).
 *   1. Today's row in exchange_rates: no API call.
 *   2. Otherwise one caller wins the claim in fx_fetch_log and calls the provider; the
 *      others get the latest stored rate.
 *   3. On any failure: latest stored rate, then FX_FALLBACK_RATE (not persisted).
 */
export async function getTodayExchangeRate(): Promise<FxRate> {
  const today = getLaPazDate();

  let admin: SupabaseClient;
  try {
    admin = getAdminClient();
  } catch (err) {
    // Missing server configuration must not take a page down; the cron reports it as a
    // 'fallback' (502).
    console.error("fx: admin client unavailable", { message: describeError(err) });
    return hardCodedFallback(today);
  }

  const stored = await readRateForDate(admin, today);
  if (stored) return toFxRate(stored, "db", !!stored.is_fallback);

  if (!(await claimToday(admin, today))) {
    return latestOrFallback(admin, today);
  }

  try {
    const { rate, effectiveDate } = await fetchOfficialRate();
    const fetchedAt = new Date().toISOString();

    const { error: upsertError } = await admin.from("exchange_rates").upsert(
      {
        base: "USD",
        target: "BOB",
        rate,
        rate_date: today,
        effective_date: effectiveDate,
        source: "bcb",
        is_fallback: false,
        fetched_at: fetchedAt,
      },
      { onConflict: "base,target,rate_date" },
    );
    if (upsertError) {
      throw new Error(`storing the rate failed (${upsertError.code})`);
    }

    const { error: logError } = await admin
      .from("fx_fetch_log")
      .update({ success: true, error: null })
      .eq("rate_date", today);
    if (logError) {
      console.error("fx: updating fx_fetch_log failed", { code: logError.code });
    }

    return {
      rate,
      rateDate: today,
      effectiveDate,
      fetchedAt,
      source: "bcb",
      isFallback: false,
    };
  } catch (err) {
    const message = describeError(err);
    console.error("fx: fetching the official rate failed", { message });

    const { error: logError } = await admin
      .from("fx_fetch_log")
      .update({ success: false, error: message })
      .eq("rate_date", today);
    if (logError) {
      console.error("fx: updating fx_fetch_log failed", { code: logError.code });
    }

    return latestOrFallback(admin, today);
  }
}
