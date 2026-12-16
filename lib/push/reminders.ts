import "server-only";
import { logError } from "@/lib/action-utils";
import { getAdminClient } from "@/lib/backend/admin";
import { currentPeriodStart } from "@/lib/billing/format";
import { buildPaymentReminderPayload } from "@/lib/push/payloads";
import {
  isPushSendingEnabled,
  mapWithConcurrency,
  sendPushToUser,
} from "@/lib/push/send";

const CONCURRENCY = 10;
const MARK_CHUNK = 100;

type ServiceEmbed = {
  name: string;
  group_id: string;
  billing_day: number;
  groups: { archived_at: string | null } | { archived_at: string | null }[] | null;
};
type SubscriptionEmbed = {
  user_id: string;
  group_services: ServiceEmbed | ServiceEmbed[] | null;
};
type DueRecord = {
  id: string;
  period_start: string;
  due_date: string;
  amount_bob: number | string;
  service_subscriptions: SubscriptionEmbed | SubscriptionEmbed[] | null;
};

function one<T>(value: T | T[] | null | undefined): T | null {
  return Array.isArray(value) ? (value[0] ?? null) : (value ?? null);
}

/**
 * Daily push reminders, called by the billing-cycle cron right after generate_billing_records
 * has refreshed `needs_reminder`. Sends one push per current-period record that is flagged,
 * unpaid (PENDING or REJECTED) and belongs to an ACTIVE subscription, at most once per La Paz
 * day (`last_push_reminded_on`). Returns how many records reached at least one device.
 * Records of archived groups are skipped.
 * It never throws: the cron must succeed even when push is off or broken.
 *
 * `needs_reminder` is only refreshed for current-period records, so a flag left on an old
 * period is skipped here by comparing the period start with the one the billing day gives today.
 */
export async function sendDailyPushReminders(today: string): Promise<number> {
  try {
    if (!isPushSendingEnabled()) return 0;

    const admin = getAdminClient();
    const { data, error } = await admin
      .from("payment_records")
      .select(
        "id, period_start, due_date, amount_bob, " +
          "service_subscriptions!inner(user_id, group_services!inner(name, group_id, billing_day, groups(archived_at)))",
      )
      .eq("needs_reminder", true)
      .in("status", ["PENDING", "REJECTED"])
      .eq("service_subscriptions.status", "ACTIVE")
      // IS DISTINCT FROM: a plain `neq` would skip the rows where the column is null.
      .or(`last_push_reminded_on.is.null,last_push_reminded_on.neq.${today}`)
      .returns<DueRecord[]>();
    if (error) {
      logError("push reminders: reading due records failed", error);
      return 0;
    }

    const jobs: { recordId: string; userId: string; run: () => ReturnType<typeof sendPushToUser> }[] = [];
    for (const row of data ?? []) {
      const sub = one(row.service_subscriptions);
      const service = one(sub?.group_services);
      if (!sub || !service) continue;
      // Archived groups send no reminders (the billing cycle also clears their flags).
      if (one(service.groups)?.archived_at) continue;
      if (row.period_start !== currentPeriodStart(service.billing_day, today)) continue;

      const payload = buildPaymentReminderPayload(
        {
          recordId: row.id,
          groupId: service.group_id,
          serviceName: service.name,
          periodStart: row.period_start,
          amountBob: Number(row.amount_bob),
        },
        row.due_date,
        today,
      );
      jobs.push({
        recordId: row.id,
        userId: sub.user_id,
        run: () => sendPushToUser(sub.user_id, payload),
      });
    }

    let pushed = 0;
    const attempted: string[] = [];
    await mapWithConcurrency(jobs, CONCURRENCY, async (job) => {
      const result = await job.run();
      // Users without a subscription are not marked: if they opt in later today, a second
      // run of the cron still reaches them.
      if (result.attempted > 0) attempted.push(job.recordId);
      if (result.delivered > 0) pushed += 1;
    });

    for (let i = 0; i < attempted.length; i += MARK_CHUNK) {
      const { error: markError } = await admin
        .from("payment_records")
        .update({ last_push_reminded_on: today })
        .in("id", attempted.slice(i, i + MARK_CHUNK));
      if (markError) logError("push reminders: marking records failed", markError);
    }

    return pushed;
  } catch (error) {
    console.error("push reminders: unexpected failure", {
      name: error instanceof Error ? error.name : undefined,
      message: error instanceof Error ? error.message : undefined,
    });
    return 0;
  }
}
