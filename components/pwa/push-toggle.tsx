"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  deletePushSubscriptionAction,
  savePushSubscriptionAction,
} from "@/app/actions/push";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { notifyResult } from "@/lib/notify";
import {
  getReadyRegistration,
  isIosDevice,
  isPushSupported,
  isStandaloneDisplay,
  serializeSubscription,
  urlBase64ToUint8Array,
} from "@/lib/push/client";
import { getVapidPublicKey } from "@/lib/push/config";
import { cn } from "@/lib/utils";

type Status =
  | "loading" // first render, and while the browser is being inspected
  | "unsupported"
  | "ios-install"
  | "unconfigured"
  | "dev"
  | "unavailable" // the service worker did not become ready
  | "denied"
  | "ready"; // the switch is usable: see `enabled` and `busy`

const ENABLE_ERROR = "No se pudo activar las notificaciones. Inténtalo de nuevo.";
const DISABLE_ERROR = "No se pudo desactivar las notificaciones. Inténtalo de nuevo.";

/** Why the switch is not available, or null when it is. Plain text, shown instead of the switch. */
const BLOCKED_NOTES: Partial<Record<Status, string>> = {
  unsupported:
    "Tu navegador no admite notificaciones push. Prueba con una versión reciente de Chrome, Edge, Firefox o Safari.",
  "ios-install":
    "En iPhone y iPad las notificaciones solo funcionan con la app instalada (iOS 16.4 o superior). Toca Compartir, elige «Agregar a inicio» y abre cupo.bo desde el ícono de tu pantalla de inicio.",
  unconfigured: "Las notificaciones no están disponibles por ahora.",
  dev: "Las notificaciones push necesitan una compilación de producción: ejecuta «next build && next start» (en desarrollo no se registra el service worker).",
  unavailable:
    "No se pudo preparar las notificaciones en este navegador. Recarga la página e inténtalo de nuevo.",
  denied:
    "Bloqueaste las notificaciones de cupo.bo. Para activarlas, permítelas en la configuración del sitio de tu navegador y recarga la página.",
};

/**
 * "Notificaciones" card of the profile page: turns push notifications on or off for this
 * browser. The first render is always "loading" (the server cannot know the browser), then an
 * effect inspects it.
 */
export function PushToggle() {
  const [status, setStatus] = useState<Status>("loading");
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const labelId = useId();
  // Keeps a slow initial check from overwriting what the user did meanwhile.
  const touchedRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    const set = (next: Status, on = false) => {
      if (cancelled || touchedRef.current) return;
      setStatus(next);
      setEnabled(on);
    };

    async function inspect() {
      if (isIosDevice() && !isStandaloneDisplay()) return set("ios-install");
      if (!isPushSupported()) return set("unsupported");
      if (!getVapidPublicKey()) return set("unconfigured");
      if (process.env.NODE_ENV !== "production") return set("dev");
      if (Notification.permission === "denied") return set("denied");

      const registration = await getReadyRegistration();
      if (!registration) return set("unavailable");

      const subscription = await registration.pushManager.getSubscription();
      if (!subscription || Notification.permission !== "granted") {
        return set("ready");
      }
      set("ready", true);

      // Store it again, silently. It is idempotent, it moves the subscription to the signed-in
      // user if another account used this browser, and it repairs a subscription that the
      // browser renewed without telling the server (pushsubscriptionchange).
      const payload = serializeSubscription(subscription);
      if (payload) await savePushSubscriptionAction(payload).catch(() => {});
    }

    inspect().catch(() => set("unavailable"));
    return () => {
      cancelled = true;
    };
  }, []);

  const enable = useCallback(async () => {
    const publicKey = getVapidPublicKey();
    if (!publicKey) return;
    touchedRef.current = true;
    setBusy(true);

    let created: PushSubscription | null = null;
    try {
      // Ask first, straight from the click: browsers drop the prompt after any await.
      const permission = await Notification.requestPermission();
      if (permission === "denied") return setStatus("denied");
      if (permission !== "granted") return;

      const registration = await getReadyRegistration();
      if (!registration) {
        notifyResult({ error: ENABLE_ERROR }, "push.enabled");
        return;
      }

      let subscription = await registration.pushManager.getSubscription();
      if (!subscription) {
        subscription = created = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(publicKey),
        });
      }

      const payload = serializeSubscription(subscription);
      const result = payload
        ? await savePushSubscriptionAction(payload)
        : { error: ENABLE_ERROR };
      if (!result?.ok) {
        // Do not keep a browser subscription that the server does not know about.
        await created?.unsubscribe().catch(() => {});
        notifyResult(result, "push.enabled");
        return;
      }

      notifyResult(result, "push.enabled");
      setEnabled(true);
    } catch {
      await created?.unsubscribe().catch(() => {});
      notifyResult({ error: ENABLE_ERROR }, "push.enabled");
      if (Notification.permission === "denied") setStatus("denied");
    } finally {
      setBusy(false);
    }
  }, []);

  const disable = useCallback(async () => {
    touchedRef.current = true;
    setBusy(true);
    try {
      const registration = await getReadyRegistration();
      const subscription = await registration?.pushManager.getSubscription();
      if (subscription) {
        // Server first: if it fails the switch stays on, which matches the real state.
        const result = await deletePushSubscriptionAction(subscription.endpoint);
        if (!result?.ok) {
          notifyResult(result, "push.disabled");
          return;
        }
        await subscription.unsubscribe().catch(() => {});
      }
      notifyResult({ ok: true }, "push.disabled");
      setEnabled(false);
    } catch {
      notifyResult({ error: DISABLE_ERROR }, "push.disabled");
    } finally {
      setBusy(false);
    }
  }, []);

  const note = BLOCKED_NOTES[status];
  const showSwitch = status === "ready";

  return (
    <Card className="max-w-md">
      <CardHeader>
        <CardTitle>Notificaciones</CardTitle>
        <CardDescription>
          Recibe un aviso en este dispositivo cuando te aprueben o rechacen un
          pago, o cuando tengas un pago por vencer.
        </CardDescription>
      </CardHeader>
      <CardContent aria-busy={status === "loading" || busy}>
        {status === "loading" && (
          <p className="text-sm text-muted-foreground">Comprobando…</p>
        )}

        {note && (
          <p className="text-sm text-muted-foreground">{note}</p>
        )}

        {showSwitch && (
          <div className="flex items-center justify-between gap-4">
            <span id={labelId} className="text-sm font-medium">
              Notificaciones push en este dispositivo
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={enabled}
              aria-labelledby={labelId}
              aria-busy={busy}
              disabled={busy}
              onClick={enabled ? disable : enable}
              className={cn(
                "relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border border-transparent transition-colors",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
                "disabled:cursor-not-allowed disabled:opacity-60",
                enabled ? "bg-primary" : "bg-input",
              )}
            >
              <span
                aria-hidden
                className={cn(
                  "pointer-events-none block size-5 rounded-full bg-background shadow transition-transform",
                  enabled ? "translate-x-5" : "translate-x-0.5",
                )}
              />
            </button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
