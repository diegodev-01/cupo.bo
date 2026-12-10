import { createClient } from "@/lib/supabase/server";

export type UsdBobRate = {
  rate: number;
  /** ISO timestamp of when the rate was fetched. */
  fetchedAt: string;
};

export async function getLatestUsdBobRate(): Promise<UsdBobRate | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("exchange_rates")
    .select("rate, fetched_at")
    .eq("base", "USD")
    .eq("target", "BOB")
    .order("fetched_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) {
    console.error("exchange_rates query failed", {
      code: error.code,
      message: error.message,
    });
    return null;
  }
  const rate = data ? Number(data.rate) : NaN;
  if (!data || !Number.isFinite(rate) || rate <= 0) return null;
  return { rate, fetchedAt: String(data.fetched_at) };
}

export function formatUsd(n: number) {
  return `$${n.toFixed(2)}`;
}

export function formatBob(n: number) {
  return `Bs. ${n.toFixed(2)}`;
}

/** Date of the rate in Bolivia time, e.g. "12 jun 2026". Returns "" for an invalid date. */
export function formatRateDate(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("es-BO", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "America/La_Paz",
  }).format(date);
}
