// Web Push configuration that is safe to import from both the browser and the server.
//
// Only the PUBLIC VAPID key lives here. The private key and the subject are read in
// lib/push/send.ts (server-only) and must never reach the client bundle or next.config.ts `env`.

/**
 * The public VAPID key (application server key), or null when it is not configured.
 * `NEXT_PUBLIC_*` values are inlined at build time, and only for this literal property access:
 * do not read it through a variable.
 */
export function getVapidPublicKey(): string | null {
  const key = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim();
  return key ? key : null;
}

/** True when the public key is configured. The server side also needs the private key. */
export function isPushConfigured(): boolean {
  return getVapidPublicKey() !== null;
}

/** Limits shared by the client and the server action. The SQL function checks the same ones. */
export const PUSH_ENDPOINT_MAX = 2048;
export const PUSH_P256DH_MAX = 256;
export const PUSH_AUTH_MAX = 64;
