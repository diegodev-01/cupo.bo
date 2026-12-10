import "server-only";
import type { ServerClient } from "@/lib/backend/server";

/**
 * Object storage interface (STUB: filled in by the storage run of the Amplify migration).
 *
 * Target design: ONE S3 bucket connected through the Amplify S3 integration (BUCKET_NAME and
 * BUCKET_REGION, public access blocked), with these key prefixes:
 *   service-qrs/{group_id}/{uuid}.{ext}
 *   payment-receipts/{group_id}/{service_id}/{user_id}/{record_id}-{uuid}.{ext}
 *
 * The browser never gets bucket credentials. Access is decided by reading the owning row
 * (group_services.qr_image_path, payment_records.receipt_path) through the caller's RLS
 * client before presigning a GET (1 hour) or uploading with a server-side PutObject, after
 * the magic-byte check. Until that exists, every call below reports "not configured".
 */

/** First path segment of each kind of object. */
export const QR_PREFIX = "service-qrs";
export const RECEIPT_PREFIX = "payment-receipts";
export type StorageArea = typeof QR_PREFIX | typeof RECEIPT_PREFIX;

export const SIGNED_URL_TTL_SECONDS = 3600;

export type StorageError = { message: string };

const NOT_CONFIGURED: StorageError = { message: "storage is not configured" };

/** Key of a service QR. The same string is stored in group_services.qr_image_path. */
export function qrObjectKey(groupId: string, fileId: string, ext: string) {
  return `${QR_PREFIX}/${groupId}/${fileId}.${ext}`;
}

/**
 * Key of a payment receipt. The same string is stored in payment_records.receipt_path, and
 * the enforce_payment_transition trigger checks the `payment-receipts/{group}/{service}/{user}/`
 * prefix.
 */
export function receiptObjectKey(
  ids: { groupId: string; serviceId: string; userId: string; recordId: string },
  fileId: string,
  ext: string,
) {
  return `${receiptFolder(ids)}${ids.recordId}-${fileId}.${ext}`;
}

/** Folder (with trailing slash) that holds the receipts of one member for one service. */
export function receiptFolder(ids: {
  groupId: string;
  serviceId: string;
  userId: string;
}) {
  return `${RECEIPT_PREFIX}/${ids.groupId}/${ids.serviceId}/${ids.userId}/`;
}

/** Uploads an object (server side). */
export async function putObject(
  key: string,
  body: Blob,
  contentType: string,
): Promise<{ error: StorageError | null }> {
  void [key, body, contentType];
  return { error: NOT_CONFIGURED };
}

/** Deletes objects. `removed` is the number of keys that were deleted. */
export async function removeObjects(
  keys: string[],
): Promise<{ removed: number; error: StorageError | null }> {
  void keys;
  return { removed: 0, error: NOT_CONFIGURED };
}

/**
 * One call that signs many objects (1 hour). Missing or unreadable objects are left out of the
 * map. With `download`, the URL makes the browser save the file under that name. URLs are
 * credentials: they are never logged. `client` is the caller's RLS client, used to prove that
 * the caller may read the owning row before anything is signed.
 */
export async function signUrls(
  client: ServerClient,
  area: StorageArea,
  keys: Array<string | null | undefined>,
  options?: { download?: string | boolean },
): Promise<Map<string, string>> {
  void [client, options];
  const urls = new Map<string, string>();
  const unique = [...new Set(keys.filter((k): k is string => !!k))];
  if (unique.length === 0) return urls;

  console.error("storage: signUrls skipped", {
    area,
    count: unique.length,
    message: NOT_CONFIGURED.message,
  });
  return urls;
}
