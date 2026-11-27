import { createClient } from "@/lib/supabase/server";

export async function getLatestUsdBobRate(): Promise<number | null> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("exchange_rates")
    .select("rate")
    .eq("base", "USD")
    .eq("target", "BOB")
    .order("fetched_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const rate = data ? Number(data.rate) : NaN;
  return Number.isFinite(rate) && rate > 0 ? rate : null;
}

export function formatUsd(n: number) {
  return `$${n.toFixed(2)}`;
}

export function formatBob(n: number) {
  return `Bs. ${n.toFixed(2)}`;
}
