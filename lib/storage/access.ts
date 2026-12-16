import "server-only";
import { randomUUID } from "node:crypto";
import type { ServerClient } from "@/lib/backend/server";
import { logError } from "@/lib/action-utils";
import { MAX_IMAGE_BYTES, type ImageType } from "@/lib/validation";
import { deleteObject, putObject, signGetUrl } from "@/lib/storage/r2";

/**
 * Authorization for object storage. The database is the source of truth: before any object is
 * written, read or deleted, the owning row is read through the CALLER's RLS client (never the
 * admin client), so a row the caller cannot see is a denial. R2 has no per-user ACL; this
 * module is the only code that may reach `lib/storage/r2.ts`.
 *
 * Object keys (also stored in the database, which checks their layout):
 *   QR       qrs/{groupId}/{serviceId}/{uuid}.{ext}
 *   Receipt  receipts/{groupId}/{paymentRecordId}/{userId}/{uuid}.{ext}
 *
 * Deletion rules: members never delete. The server removes only (a) the object it has just
 * uploaded when the database update fails, (b) the object that an update has just replaced and
 * (c) the objects of a group or service whose rows the caller (the owner, or a leader for a
 * service) has just deleted, after collecting their keys through RLS. An object that a row
 * still references is never deleted.
 */

/** Lifetime of every signed read URL. A URL is a bearer link until it expires. */
export const SIGNED_URL_TTL_SECONDS = 600;

export type StorageDenial =
  | "not_found"
  | "not_leader"
  | "not_owner"
  | "subscription_cancelled"
  | "not_payable"
  | "leader_cannot_upload"
  | "service_exists"
  | "invalid_key"
  | "lookup_failed"
  | "unavailable";

export type StorageResult<T> = ({ ok: true } & T) | { ok: false; error: StorageDenial };

const MESSAGES: Record<StorageDenial, string> = {
  not_found: "No se encontró el recurso.",
  not_leader: "Solo el líder del grupo puede subir o cambiar el QR.",
  not_owner: "Solo puedes subir comprobantes de tus propios pagos.",
  subscription_cancelled: "Tu suscripción a este servicio está cancelada.",
  not_payable: "Este pago ya está en revisión o fue aprobado.",
  leader_cannot_upload:
    "Como líder del grupo no necesitas subir comprobante: aprueba tu propio pago desde el panel.",
  service_exists: "No se pudo crear el servicio. Inténtalo de nuevo.",
  invalid_key: "No se pudo guardar el archivo. Inténtalo de nuevo.",
  lookup_failed: "No se pudo verificar tus permisos. Inténtalo de nuevo.",
  unavailable: "No se pudo guardar el archivo. Inténtalo de nuevo más tarde.",
};

/** Spanish message for a denial, safe to show to the user. */
export function storageErrorMessage(error: StorageDenial): string {
  return MESSAGES[error];
}

type Embed<T> = T | T[] | null | undefined;
function one<T>(value: Embed<T>): T | null {
  return Array.isArray(value) ? (value[0] ?? null) : (value ?? null);
}

// Grants can only be created by the authorize* functions below.
declare const grantBrand: unique symbol;
type Grant<K extends string, T> = Readonly<T> & { readonly [grantBrand]: K };
function grant<K extends string, T extends object>(_kind: K, value: T): Grant<K, T> {
  return Object.freeze(value) as Grant<K, T>;
}

async function isLeader(
  db: ServerClient,
  groupId: string,
  userId: string,
  scope: string,
): Promise<boolean | "lookup_failed"> {
  const { data, error } = await db
    .from("group_members")
    .select("role")
    .eq("group_id", groupId)
    .eq("user_id", userId)
    .maybeSingle<{ role: string }>();
  if (error) {
    logError(`${scope}: membership lookup failed`, error);
    return "lookup_failed";
  }
  return data?.role === "LEADER";
}

async function upload(
  key: string,
  file: Blob,
  type: ImageType,
  scope: string,
): Promise<StorageResult<{ key: string }>> {
  if (file.size === 0 || file.size > MAX_IMAGE_BYTES) {
    return { ok: false, error: "invalid_key" };
  }
  try {
    // ContentType comes from the magic bytes the caller detected, never from the client.
    await putObject(key, new Uint8Array(await file.arrayBuffer()), type.mime);
    return { ok: true, key };
  } catch (err) {
    console.error(`${scope}: upload failed`, {
      name: err instanceof Error ? err.name : "unknown",
      message: err instanceof Error ? err.message : "unknown error",
    });
    return { ok: false, error: "unavailable" };
  }
}

async function remove(key: string, scope: string): Promise<boolean> {
  try {
    await deleteObject(key);
    return true;
  } catch (err) {
    // The orphan stays in the bucket; the user-facing operation has already succeeded or
    // failed on its own terms.
    console.error(`${scope}: delete failed`, {
      name: err instanceof Error ? err.name : "unknown",
      message: err instanceof Error ? err.message : "unknown error",
    });
    return false;
  }
}

// ---------------------------------------------------------------------------
// Service QR
// ---------------------------------------------------------------------------

export type QrUploadGrant = Grant<"qr-upload", { groupId: string; serviceId: string }>;

/**
 * May the caller put a QR on this service? They must be LEADER of the group (group_members row
 * through RLS). With `existing: true` the service must already belong to that group; with
 * `existing: false` (creating it) the id must not be taken yet.
 */
export async function authorizeQrUpload(
  db: ServerClient,
  userId: string,
  target: { groupId: string; serviceId: string; existing: boolean },
): Promise<StorageResult<{ grant: QrUploadGrant }>> {
  const leader = await isLeader(db, target.groupId, userId, "authorizeQrUpload");
  if (leader === "lookup_failed") return { ok: false, error: "lookup_failed" };
  if (!leader) return { ok: false, error: "not_leader" };

  const { data, error } = await db
    .from("group_services")
    .select("id, group_id")
    .eq("id", target.serviceId)
    .maybeSingle<{ id: string; group_id: string }>();
  if (error) {
    logError("authorizeQrUpload: service lookup failed", error);
    return { ok: false, error: "lookup_failed" };
  }
  if (target.existing) {
    if (!data || data.group_id !== target.groupId) {
      return { ok: false, error: "not_found" };
    }
  } else if (data) {
    return { ok: false, error: "service_exists" };
  }

  return {
    ok: true,
    grant: grant("qr-upload", {
      groupId: target.groupId,
      serviceId: target.serviceId,
    }),
  };
}

/** Uploads a QR under the folder of the authorized service. `type` is the detected image type. */
export function uploadQr(g: QrUploadGrant, file: Blob, type: ImageType) {
  const key = `qrs/${g.groupId}/${g.serviceId}/${randomUUID()}.${type.ext}`;
  return upload(key, file, type, "uploadQr");
}

/**
 * Deletes a QR object that no service row references any more: the upload of a failed create or
 * update, or the QR that an update has just replaced. The key must sit in the service folder of
 * the grant, and a lookup that fails or finds a referencing row keeps the object.
 */
export async function discardQr(
  db: ServerClient,
  g: QrUploadGrant,
  key: string,
): Promise<void> {
  const folder = `qrs/${g.groupId}/${g.serviceId}/`;
  if (!key.startsWith(folder) || key.slice(folder.length).includes("/")) {
    console.error("discardQr: key outside the service folder");
    return;
  }
  const { data, error } = await db
    .from("group_services")
    .select("id")
    .eq("qr_image_path", key)
    .limit(1)
    .returns<{ id: string }[]>();
  if (error) {
    logError("discardQr: reference lookup failed", error);
    return;
  }
  if ((data ?? []).length > 0) return;
  await remove(key, "discardQr");
}

// Keys per `in` filter, to keep the request URL short.
const LOOKUP_CHUNK = 25;

function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

function uniqueKeys(keys: Array<string | null | undefined>): string[] {
  return [...new Set(keys.filter((k): k is string => !!k))];
}

/** ASCII file-name part of a service name: "Netflix Premium" -> "netflix-premium". */
export function slugify(name: string): string {
  const slug = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  return slug || "servicio";
}

function extensionOf(key: string): string {
  const ext = key.slice(key.lastIndexOf(".") + 1).toLowerCase();
  return /^[a-z0-9]{1,5}$/.test(ext) ? ext : "png";
}

export type SignedQr = { viewUrl: string; downloadUrl: string };

/**
 * Signed read URLs for service QRs, in one pass for a whole list. A key is signed only when the
 * caller can read a group_services row (members and leader of the group, through RLS) whose
 * qr_image_path is exactly that key. Anything else is left out of the map, and so is everything
 * when storage is unavailable: pages then show "QR no disponible" instead of failing.
 * `downloadUrl` makes the browser save the file as `qr-<service>.<ext>`.
 */
export async function signQrUrls(
  db: ServerClient,
  keys: Array<string | null | undefined>,
): Promise<Map<string, SignedQr>> {
  const urls = new Map<string, SignedQr>();
  const wanted = uniqueKeys(keys);
  if (wanted.length === 0) return urls;

  try {
    const rows = (
      await Promise.all(
        chunks(wanted, LOOKUP_CHUNK).map(async (part) => {
          const { data, error } = await db
            .from("group_services")
            .select("name, qr_image_path")
            .in("qr_image_path", part)
            .returns<{ name: string; qr_image_path: string }[]>();
          if (error) {
            logError("signQrUrls: lookup failed", error);
            return [];
          }
          return data ?? [];
        }),
      )
    ).flat();

    await Promise.all(
      rows.map(async (row) => {
        const key = row.qr_image_path;
        if (!wanted.includes(key) || urls.has(key)) return;
        const [viewUrl, downloadUrl] = await Promise.all([
          signGetUrl(key, { expiresIn: SIGNED_URL_TTL_SECONDS }),
          signGetUrl(key, {
            expiresIn: SIGNED_URL_TTL_SECONDS,
            downloadName: `qr-${slugify(row.name)}.${extensionOf(key)}`,
          }),
        ]);
        urls.set(key, { viewUrl, downloadUrl });
      }),
    );
  } catch (err) {
    console.error("signQrUrls: signing failed", {
      message: err instanceof Error ? err.message : "unknown error",
    });
    return new Map();
  }
  return urls;
}

// ---------------------------------------------------------------------------
// Payment receipts
// ---------------------------------------------------------------------------

export type ReceiptUploadGrant = Grant<
  "receipt-upload",
  {
    recordId: string;
    groupId: string;
    userId: string;
    /** The receipt the record has now (a REJECTED payment has one), replaced after a resubmit. */
    previousKey: string | null;
  }
>;

type ReceiptRow = {
  id: string;
  status: string;
  receipt_path: string | null;
  service_subscriptions: Embed<{
    user_id: string;
    status: string;
    group_services: Embed<{ group_id: string }>;
  }>;
};

/**
 * May the caller upload a receipt for this payment? The payment_records row must be visible
 * through RLS and belong to the caller through their ACTIVE subscription. Its status must be
 * PENDING or REJECTED and the caller must not lead the group (the leader reviews instead).
 */
export async function authorizeReceiptUpload(
  db: ServerClient,
  userId: string,
  recordId: string,
): Promise<StorageResult<{ grant: ReceiptUploadGrant }>> {
  const { data, error } = await db
    .from("payment_records")
    .select(
      "id, status, receipt_path, service_subscriptions!inner(user_id, status, group_services!inner(group_id))",
    )
    .eq("id", recordId)
    .maybeSingle<ReceiptRow>();
  if (error) {
    logError("authorizeReceiptUpload: record lookup failed", error);
    return { ok: false, error: "lookup_failed" };
  }
  const sub = one(data?.service_subscriptions);
  const service = one(sub?.group_services);
  if (!data || !sub || !service) return { ok: false, error: "not_found" };

  if (sub.user_id !== userId) return { ok: false, error: "not_owner" };
  if (sub.status !== "ACTIVE") return { ok: false, error: "subscription_cancelled" };
  if (data.status !== "PENDING" && data.status !== "REJECTED") {
    return { ok: false, error: "not_payable" };
  }

  const leader = await isLeader(db, service.group_id, userId, "authorizeReceiptUpload");
  if (leader === "lookup_failed") return { ok: false, error: "lookup_failed" };
  if (leader) return { ok: false, error: "leader_cannot_upload" };

  return {
    ok: true,
    grant: grant("receipt-upload", {
      recordId: data.id,
      groupId: service.group_id,
      userId,
      previousKey: data.receipt_path,
    }),
  };
}

function receiptFolder(g: ReceiptUploadGrant) {
  return `receipts/${g.groupId}/${g.recordId}/${g.userId}/`;
}

/** Uploads a receipt into the caller's folder of the authorized record. */
export function uploadReceipt(g: ReceiptUploadGrant, file: Blob, type: ImageType) {
  const key = `${receiptFolder(g)}${randomUUID()}.${type.ext}`;
  return upload(key, file, type, "uploadReceipt");
}

async function currentReceipt(
  db: ServerClient,
  recordId: string,
  scope: string,
): Promise<{ receipt_path: string | null; status: string } | null> {
  const { data, error } = await db
    .from("payment_records")
    .select("receipt_path, status")
    .eq("id", recordId)
    .maybeSingle<{ receipt_path: string | null; status: string }>();
  if (error) {
    logError(`${scope}: record lookup failed`, error);
    return null;
  }
  return data;
}

function isOwnReceiptKey(g: ReceiptUploadGrant, key: string) {
  const folder = receiptFolder(g);
  return key.startsWith(folder) && !key.slice(folder.length).includes("/");
}

/**
 * The database update of a submission failed: delete the object that was just uploaded, unless
 * the record references it. Members can never delete; only this server path does.
 */
export async function discardFailedReceipt(
  db: ServerClient,
  g: ReceiptUploadGrant,
  uploadedKey: string,
): Promise<void> {
  if (!isOwnReceiptKey(g, uploadedKey)) {
    console.error("discardFailedReceipt: key outside the owner folder");
    return;
  }
  const row = await currentReceipt(db, g.recordId, "discardFailedReceipt");
  if (!row || row.receipt_path === uploadedKey) return;
  await remove(uploadedKey, "discardFailedReceipt");
}

/**
 * A resubmission succeeded: delete the receipt it replaced. This only happens when the record
 * now points at the new key and sits UNDER_REVIEW, so a receipt that is under review or
 * approved is never removed.
 */
export async function discardSupersededReceipt(
  db: ServerClient,
  g: ReceiptUploadGrant,
  newKey: string,
): Promise<void> {
  const oldKey = g.previousKey;
  if (!oldKey || oldKey === newKey) return;
  if (!isOwnReceiptKey(g, oldKey)) {
    console.error("discardSupersededReceipt: key outside the owner folder");
    return;
  }
  const row = await currentReceipt(db, g.recordId, "discardSupersededReceipt");
  if (!row || row.receipt_path !== newKey || row.status !== "UNDER_REVIEW") return;
  await remove(oldKey, "discardSupersededReceipt");
}

/**
 * Signed read URLs for receipts, in one pass for a whole list. A key is signed only when the
 * caller can read a payment_records row (the payer or the group leader, through RLS) whose
 * receipt_path is exactly that key. Anything else, and every key when storage is unavailable,
 * is left out of the map.
 */
export async function signReceiptUrls(
  db: ServerClient,
  keys: Array<string | null | undefined>,
): Promise<Map<string, string>> {
  const urls = new Map<string, string>();
  const wanted = uniqueKeys(keys);
  if (wanted.length === 0) return urls;

  try {
    const rows = (
      await Promise.all(
        chunks(wanted, LOOKUP_CHUNK).map(async (part) => {
          const { data, error } = await db
            .from("payment_records")
            .select("receipt_path")
            .in("receipt_path", part)
            .returns<{ receipt_path: string }[]>();
          if (error) {
            logError("signReceiptUrls: lookup failed", error);
            return [];
          }
          return data ?? [];
        }),
      )
    ).flat();

    await Promise.all(
      rows.map(async (row) => {
        const key = row.receipt_path;
        if (!wanted.includes(key) || urls.has(key)) return;
        urls.set(key, await signGetUrl(key, { expiresIn: SIGNED_URL_TTL_SECONDS }));
      }),
    );
  } catch (err) {
    console.error("signReceiptUrls: signing failed", {
      message: err instanceof Error ? err.message : "unknown error",
    });
    return new Map();
  }
  return urls;
}

// ---------------------------------------------------------------------------
// Cleanup after a permanent delete of a group or a service
// ---------------------------------------------------------------------------
// The database cascades remove the rows but not the objects. The caller collects the keys BEFORE
// the delete (once the rows are gone nobody can read them) and removes the objects AFTER the
// delete succeeded, so a failed delete never loses a QR or a receipt.

const DELETE_CONCURRENCY = 5;
const PAGE_SIZE = 1000;
const UUID_PART = "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";
const UUID_ONLY = new RegExp(`^${UUID_PART}$`);
// One path segment: no slash and not "." or "..".
const SEGMENT = "(?!\\.{1,2}(?:/|$))[^/\\u0000-\\u001f]+";

/**
 * True when `key` has the QR or receipt layout and sits under this group:
 *   qrs/{groupId}/{serviceId}/{file}   receipts/{groupId}/{recordId}/{userId}/{file}
 */
function isGroupObjectKey(groupId: string, key: string): boolean {
  if (!UUID_ONLY.test(groupId) || key.length > 1024) return false;
  const g = groupId.toLowerCase();
  const qr = new RegExp(`^qrs/${g}/${UUID_PART}/${SEGMENT}$`);
  const receipt = new RegExp(`^receipts/${g}/${UUID_PART}/${SEGMENT}/${SEGMENT}$`);
  return qr.test(key) || receipt.test(key);
}

type Page<T> = PromiseLike<{
  data: T[] | null;
  error: { code?: string; message?: string } | null;
}>;

/** Reads every page of a query (PostgREST caps a response). `null` when a page fails. */
async function readAllPages<T>(
  scope: string,
  page: (from: number, to: number) => Page<T>,
): Promise<T[] | null> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await page(from, from + PAGE_SIZE - 1);
    if (error) {
      logError(`${scope}: lookup failed`, error);
      return null;
    }
    const rows = data ?? [];
    out.push(...rows);
    if (rows.length < PAGE_SIZE) return out;
  }
}

/**
 * Keys of the QR images and receipts that belong to a group, or to one service of it, read
 * through the CALLER's RLS client (the owner and the leader can read all of them). Returns
 * `null` when a lookup fails: the caller must then not delete, or the objects would be orphaned.
 * Keys outside the group's layout are dropped (see isGroupObjectKey).
 */
export async function collectObjectKeys(
  db: ServerClient,
  target: { groupId: string; serviceId?: string },
): Promise<string[] | null> {
  const { groupId, serviceId } = target;

  const qrRows = await readAllPages<{ qr_image_path: string }>("collectObjectKeys qr", (from, to) => {
    let query = db
      .from("group_services")
      .select("qr_image_path")
      .eq("group_id", groupId)
      .not("qr_image_path", "is", null);
    if (serviceId) query = query.eq("id", serviceId);
    return query.order("id").range(from, to).returns<{ qr_image_path: string }[]>();
  });
  if (!qrRows) return null;

  const receiptRows = await readAllPages<{ receipt_path: string }>(
    "collectObjectKeys receipts",
    (from, to) => {
      let query = db
        .from("payment_records")
        .select("receipt_path, service_subscriptions!inner(service_id, group_services!inner(group_id))")
        .not("receipt_path", "is", null)
        .eq("service_subscriptions.group_services.group_id", groupId);
      if (serviceId) query = query.eq("service_subscriptions.service_id", serviceId);
      return query.order("id").range(from, to).returns<{ receipt_path: string }[]>();
    },
  );
  if (!receiptRows) return null;

  const all = uniqueKeys([
    ...qrRows.map((r) => r.qr_image_path),
    ...receiptRows.map((r) => r.receipt_path),
  ]);
  const valid = all.filter((key) => isGroupObjectKey(groupId, key));
  if (valid.length !== all.length) {
    console.error("collectObjectKeys: keys outside the group layout were skipped", {
      skipped: all.length - valid.length,
    });
  }
  return valid;
}

/**
 * Deletes objects of a group (or of one of its services) that no row references any more. It
 * only accepts keys that sit under `qrs/{groupId}/` or `receipts/{groupId}/` with the exact
 * layout, so a wrong list can never reach another group's files. Runs with bounded concurrency
 * and never throws: failures are counted and logged without the keys (they contain user ids).
 */
export async function deleteGroupObjects(
  groupId: string,
  keys: readonly string[],
): Promise<void> {
  const allowed = uniqueKeys([...keys]).filter((key) => isGroupObjectKey(groupId, key));
  const rejected = new Set(keys).size - allowed.length;
  if (rejected > 0) {
    console.error("deleteGroupObjects: keys outside the group were refused", { rejected });
  }

  let failed = 0;
  let next = 0;
  const worker = async () => {
    while (next < allowed.length) {
      const key = allowed[next++];
      if (!(await remove(key, "deleteGroupObjects"))) failed += 1;
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(DELETE_CONCURRENCY, allowed.length) }, worker),
  );

  if (failed > 0) {
    console.error("deleteGroupObjects: some objects were left in the bucket", {
      groupId,
      failed,
      total: allowed.length,
    });
  }
}
