import "server-only";
import { sendNotification, setVapidDetails } from "web-push";
import { logError } from "@/lib/action-utils";
import { getAdminClient } from "@/lib/backend/admin";
import { getVapidPublicKey } from "@/lib/push/config";
import type { PushPayload } from "@/lib/push/payloads";

// How long a push service keeps a message for a device that is offline. A payment reminder is
// useless after a day, and the cron sends a new one every day anyway.
const TTL_SECONDS = 24 * 60 * 60;
const REQUEST_TIMEOUT_MS = 10_000;

type SubscriptionRow = { id: string; endpoint: string; p256dh: string; auth: string };

export type PushResult = {
  /** Subscriptions we tried to reach. 0 when the user has none, or push is disabled. */
  attempted: number;
  /** Subscriptions that accepted the message. */
  delivered: number;
};

const NOTHING_SENT: PushResult = { attempted: 0, delivered: 0 };

let vapidState: "unset" | "ready" | "disabled" = "unset";

/**
 * Configures web-push once. Without the three variables, or with an invalid one, push is
 * disabled for the life of the process and a single warning is logged (names only, never values).
 */
export function isPushSendingEnabled(): boolean {
  if (vapidState !== "unset") return vapidState === "ready";

  const publicKey = getVapidPublicKey();
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim();
  const subject = process.env.VAPID_SUBJECT?.trim();
  const missing = [
    !publicKey && "NEXT_PUBLIC_VAPID_PUBLIC_KEY",
    !privateKey && "VAPID_PRIVATE_KEY",
    !subject && "VAPID_SUBJECT",
  ].filter(Boolean);

  if (missing.length > 0 || !publicKey || !privateKey || !subject) {
    console.warn(`push: disabled, missing ${missing.join(", ")}`);
    vapidState = "disabled";
    return false;
  }

  try {
    setVapidDetails(subject, publicKey, privateKey);
    vapidState = "ready";
  } catch (error) {
    console.warn("push: disabled, invalid VAPID configuration", {
      message: error instanceof Error ? error.message : undefined,
    });
    vapidState = "disabled";
  }
  return vapidState === "ready";
}

/** Runs `fn` over `items` with at most `limit` calls in flight. `fn` must not throw. */
export async function mapWithConcurrency<T>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const item = items[next++];
      await fn(item);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, worker),
  );
}

/**
 * Sends a push notification to every browser the user registered. It never throws: failures
 * are logged (status code only, never keys or endpoints) and the caller carries on. Use it
 * inside `after()` so it cannot delay or fail a response.
 *
 * Uses the service-role client because the sender is not the owner of the subscriptions (a
 * leader notifies a member), which RLS would hide.
 */
export async function sendPushToUser(
  userId: string,
  payload: PushPayload,
  urgency: "low" | "normal" | "high" = "normal",
): Promise<PushResult> {
  try {
    if (!isPushSendingEnabled()) return NOTHING_SENT;

    const admin = getAdminClient();
    const { data, error } = await admin
      .from("push_subscriptions")
      .select("id, endpoint, p256dh, auth")
      .eq("user_id", userId)
      .returns<SubscriptionRow[]>();
    if (error) {
      logError("push: reading subscriptions failed", error);
      return NOTHING_SENT;
    }
    const subscriptions = data ?? [];
    if (subscriptions.length === 0) return NOTHING_SENT;

    const body = JSON.stringify(payload);
    const delivered: string[] = [];
    const gone: string[] = [];

    await Promise.all(
      subscriptions.map(async (row) => {
        try {
          await sendNotification(
            { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } },
            body,
            { TTL: TTL_SECONDS, urgency, timeout: REQUEST_TIMEOUT_MS },
          );
          delivered.push(row.id);
        } catch (err) {
          const status = (err as { statusCode?: number }).statusCode;
          // 404/410: the browser dropped the subscription for good. Anything else may pass.
          if (status === 404 || status === 410) {
            gone.push(row.id);
          } else {
            console.error("push: send failed", {
              status,
              name: err instanceof Error ? err.name : undefined,
            });
          }
        }
      }),
    );

    if (gone.length > 0) {
      const { error: deleteError } = await admin
        .from("push_subscriptions")
        .delete()
        .in("id", gone);
      if (deleteError) logError("push: removing expired subscriptions failed", deleteError);
    }
    if (delivered.length > 0) {
      const { error: updateError } = await admin
        .from("push_subscriptions")
        .update({ last_success_at: new Date().toISOString() })
        .in("id", delivered);
      if (updateError) logError("push: updating last_success_at failed", updateError);
    }

    return { attempted: subscriptions.length, delivered: delivered.length };
  } catch (error) {
    console.error("push: unexpected failure", {
      name: error instanceof Error ? error.name : undefined,
      message: error instanceof Error ? error.message : undefined,
    });
    return NOTHING_SENT;
  }
}
