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
// PUSH HANDLERS GO HERE: add the `push` and `notificationclick` listeners below.
// ---------------------------------------------------------------------------
