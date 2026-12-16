"use server";

import { headers } from "next/headers";
import { logError } from "@/lib/action-utils";
import { createClient, getUser } from "@/lib/backend/server";
import type { ActionState } from "@/lib/groups";
import {
  PUSH_AUTH_MAX,
  PUSH_ENDPOINT_MAX,
  PUSH_P256DH_MAX,
} from "@/lib/push/config";

const SAVE_ERROR = "No se pudo activar las notificaciones. Inténtalo de nuevo.";
const DELETE_ERROR = "No se pudo desactivar las notificaciones. Inténtalo de nuevo.";

const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;

// The serialized PushSubscription (`subscription.toJSON()`). Validated again here because a
// Server Action is a public endpoint: the browser is not trusted.
export type PushSubscriptionInput = {
  endpoint: string;
  keys: { p256dh: string; auth: string };
};

function isValidEndpoint(value: unknown): value is string {
  if (typeof value !== "string" || value.length > PUSH_ENDPOINT_MAX) return false;
  if (!value.startsWith("https://")) return false;
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

function isValidKey(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length <= max && BASE64URL_RE.test(value);
}

// 1. Store (or move to the caller) the push subscription of the current browser.
export async function savePushSubscriptionAction(
  subscription: PushSubscriptionInput,
): Promise<ActionState> {
  const endpoint: unknown = subscription?.endpoint;
  const p256dh: unknown = subscription?.keys?.p256dh;
  const auth: unknown = subscription?.keys?.auth;
  if (
    !isValidEndpoint(endpoint) ||
    !isValidKey(p256dh, PUSH_P256DH_MAX) ||
    !isValidKey(auth, PUSH_AUTH_MAX)
  ) {
    return { error: "La suscripción de notificaciones no es válida." };
  }

  // Returns an error instead of redirecting: this runs from a toggle, not from a page.
  const user = await getUser();
  if (!user) return { error: "Tu sesión expiró. Inicia sesión de nuevo." };
  const db = await createClient();

  const userAgent = (await headers()).get("user-agent")?.slice(0, 300) ?? null;

  const { error } = await db.rpc("upsert_push_subscription", {
    p_endpoint: endpoint,
    p_p256dh: p256dh,
    p_auth: auth,
    p_user_agent: userAgent,
  });
  if (error) {
    logError("savePushSubscriptionAction: rpc failed", error);
    return { error: SAVE_ERROR };
  }
  return { ok: true };
}

// 2. Remove the caller's subscription for an endpoint (toggle off, or sign-out).
export async function deletePushSubscriptionAction(
  endpoint: string,
): Promise<ActionState> {
  if (!isValidEndpoint(endpoint)) {
    return { error: "La suscripción de notificaciones no es válida." };
  }

  const user = await getUser();
  if (!user) return { error: "Tu sesión expiró. Inicia sesión de nuevo." };
  const db = await createClient();

  const { error } = await db.rpc("delete_push_subscription", {
    p_endpoint: endpoint,
  });
  if (error) {
    logError("deletePushSubscriptionAction: rpc failed", error);
    return { error: DELETE_ERROR };
  }
  return { ok: true };
}
