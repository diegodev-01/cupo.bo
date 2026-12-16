"use client";

import { Check, Download, Share, SquarePlus } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import toast from "react-hot-toast";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

// Not in lib.dom: only Chromium browsers implement it.
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

// "server" is the value during SSR and hydration, so the first client render matches the server.
type Platform = "server" | "standalone" | "ios" | "other";

const STANDALONE_QUERY = "(display-mode: standalone)";

function subscribeToDisplayMode(onChange: () => void) {
  const query = window.matchMedia(STANDALONE_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

function getPlatform(): Platform {
  const isStandalone =
    window.matchMedia(STANDALONE_QUERY).matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  if (isStandalone) return "standalone";

  // iPadOS 13+ reports itself as a Mac, so tell it apart by its touch screen.
  const isIos =
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  return isIos ? "ios" : "other";
}

/**
 * Header icon button that installs the app. Chromium: opens the native install prompt (only
 * once the browser fires `beforeinstallprompt`). iOS: opens a dialog with the manual steps,
 * since Safari has no install API. Renders nothing when the app is already installed or the
 * browser cannot install it.
 */
export function InstallAppButton() {
  const platform = useSyncExternalStore<Platform>(
    subscribeToDisplayMode,
    getPlatform,
    () => "server",
  );
  const [installEvent, setInstallEvent] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(false);
  const [iosHelpOpen, setIosHelpOpen] = useState(false);

  useEffect(() => {
    const onBeforeInstallPrompt = (event: Event) => {
      // Stop the mini-infobar and keep the event to show the prompt from our button.
      event.preventDefault();
      setInstallEvent(event as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setInstalled(true);
      setInstallEvent(null);
    };
    window.addEventListener("beforeinstallprompt", onBeforeInstallPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstallPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  if (platform === "server" || platform === "standalone" || installed) {
    return null;
  }

  const showIosHelp = platform === "ios";
  if (!installEvent && !showIosHelp) return null;

  const promptInstall = async () => {
    if (!installEvent) return;
    try {
      await installEvent.prompt();
      const { outcome } = await installEvent.userChoice;
      if (outcome === "accepted") toast.success("App instalada");
    } catch {
      // The prompt can only be shown once per event; there is nothing to recover.
    } finally {
      setInstallEvent(null);
    }
  };

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="shrink-0"
        aria-label="Instalar app"
        title="Instalar app"
        onClick={installEvent ? promptInstall : () => setIosHelpOpen(true)}
      >
        <Download aria-hidden className="text-muted-foreground" />
      </Button>
      {showIosHelp && (
        <Dialog open={iosHelpOpen} onOpenChange={setIosHelpOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Instalar cupo.bo</DialogTitle>
              <DialogDescription>
                Agrega cupo.bo a tu pantalla de inicio para abrirla como una app.
              </DialogDescription>
            </DialogHeader>
            <ol className="space-y-3 text-sm">
              <li className="flex items-start gap-3">
                <Share
                  aria-hidden
                  className="mt-0.5 size-5 shrink-0 text-muted-foreground"
                />
                <span>
                  Toca el botón <strong>Compartir</strong> de la barra del
                  navegador.
                </span>
              </li>
              <li className="flex items-start gap-3">
                <SquarePlus
                  aria-hidden
                  className="mt-0.5 size-5 shrink-0 text-muted-foreground"
                />
                <span>
                  Elige <strong>Agregar a inicio</strong>.
                </span>
              </li>
              <li className="flex items-start gap-3">
                <Check
                  aria-hidden
                  className="mt-0.5 size-5 shrink-0 text-muted-foreground"
                />
                <span>
                  Toca <strong>Agregar</strong> para confirmar.
                </span>
              </li>
            </ol>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
