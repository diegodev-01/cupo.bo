// cupo.bo service worker.
//
// It exists so the app is installable and so push notifications can be added. It deliberately
// has NO `fetch` handler and no Cache API usage: pages and API responses carry private,
// authenticated data and must always come from the network.

self.addEventListener("install", () => {
  // Activate a new version as soon as it is installed.
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  // Take control of the open tabs without waiting for a reload.
  event.waitUntil(self.clients.claim());
});

// ---------------------------------------------------------------------------
// Push notifications. The server (lib/push/send.ts) sends JSON: { title, body, url, tag }.
// ---------------------------------------------------------------------------

const DEFAULT_URL = "/dashboard";

function parsePushData(event) {
  if (!event.data) return {};
  try {
    const data = event.data.json();
    return data && typeof data === "object" ? data : {};
  } catch {
    try {
      return { body: event.data.text() };
    } catch {
      return {};
    }
  }
}

function asText(value, max) {
  return typeof value === "string" ? value.slice(0, max) : "";
}

self.addEventListener("push", (event) => {
  const data = parsePushData(event);
  const title = asText(data.title, 100) || "cupo.bo";
  const options = {
    body: asText(data.body, 300),
    icon: "/icon/192",
    badge: "/icon-badge",
    data: { url: asText(data.url, 500) },
  };
  const tag = asText(data.tag, 100);
  // Same tag = the newer notification replaces the older one, instead of piling up.
  if (tag) options.tag = tag;

  // A push must always end in a visible notification (userVisibleOnly), even with bad data.
  event.waitUntil(self.registration.showNotification(title, options));
});

// Resolves the target against our own origin. Anything that leaves the origin (or does not
// parse) falls back to the dashboard, so a crafted payload cannot open another site.
function resolveTargetUrl(value) {
  try {
    const url = new URL(value || DEFAULT_URL, self.location.origin);
    if (url.origin === self.location.origin) return url.href;
  } catch {
    // fall through
  }
  return new URL(DEFAULT_URL, self.location.origin).href;
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = resolveTargetUrl(event.notification.data && event.notification.data.url);

  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });
      for (const client of windows) {
        try {
          if (new URL(client.url).origin !== self.location.origin) continue;
          const focused = await client.focus();
          if ("navigate" in focused) await focused.navigate(target);
          return;
        } catch {
          // Try the next window, or open a new one below.
        }
      }
      await self.clients.openWindow(target);
    })(),
  );
});

// The browser rotated or dropped the subscription. Best effort: subscribe again with the same
// key. The service worker has no session, so it cannot tell the server; the profile page
// stores the current subscription again the next time it is opened. Without the old key, ignore.
self.addEventListener("pushsubscriptionchange", (event) => {
  const key =
    event.oldSubscription &&
    event.oldSubscription.options &&
    event.oldSubscription.options.applicationServerKey;
  if (!key) return;
  event.waitUntil(
    self.registration.pushManager
      .subscribe({ userVisibleOnly: true, applicationServerKey: key })
      .catch(() => {}),
  );
});
