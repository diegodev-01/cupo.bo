import "server-only";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

/**
 * Raw Cloudflare R2 access (S3-compatible API). This module knows nothing about groups or
 * payments: it signs, uploads and deletes whatever key it is given. Authorization happens in
 * `lib/storage/access.ts`, which is the only importer. Do not call this module from pages,
 * actions or components.
 *
 * Environment (server-only, never NEXT_PUBLIC_):
 *   R2_ACCOUNT_ID         builds the endpoint https://<id>.r2.cloudflarestorage.com
 *   R2_ACCESS_KEY_ID      R2 API token (Object Read & Write, limited to the bucket)
 *   R2_SECRET_ACCESS_KEY
 *   R2_BUCKET_NAME
 *   R2_ENDPOINT           optional full endpoint, for a local S3 server such as MinIO. When it is
 *                         set, R2_ACCOUNT_ID is not needed and path-style addressing is used.
 */

/** A required variable is missing or invalid. The message names variables, never values. */
export class StorageConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StorageConfigError";
  }
}

type R2 = { client: S3Client; bucket: string };

let cached: R2 | undefined;

function readEnv(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
}

function createR2(): R2 {
  const accessKeyId = readEnv("R2_ACCESS_KEY_ID");
  const secretAccessKey = readEnv("R2_SECRET_ACCESS_KEY");
  const bucket = readEnv("R2_BUCKET_NAME");
  const override = readEnv("R2_ENDPOINT");
  const accountId = readEnv("R2_ACCOUNT_ID");

  const missing = [
    !accessKeyId && "R2_ACCESS_KEY_ID",
    !secretAccessKey && "R2_SECRET_ACCESS_KEY",
    !bucket && "R2_BUCKET_NAME",
    !override && !accountId && "R2_ACCOUNT_ID",
  ].filter(Boolean);
  if (missing.length > 0 || !accessKeyId || !secretAccessKey || !bucket) {
    throw new StorageConfigError(
      `Object storage is not configured: set ${missing.join(", ")}.`,
    );
  }

  let endpoint = override;
  if (!endpoint) {
    // The account id becomes a host name: accept hex-like ids only.
    if (!accountId || !/^[a-z0-9]+$/i.test(accountId)) {
      throw new StorageConfigError("R2_ACCOUNT_ID is not a valid account id.");
    }
    endpoint = `https://${accountId}.r2.cloudflarestorage.com`;
  }

  const client = new S3Client({
    // R2 ignores the region but the SDK needs one. "auto" is R2's own region name.
    region: "auto",
    endpoint,
    credentials: { accessKeyId, secretAccessKey },
    // Path-style is only for a local S3 server; R2 uses the default (bucket as sub-domain).
    ...(override ? { forcePathStyle: true } : {}),
    // Recent SDK releases add CRC32 checksums to every request by default. R2 supports only a
    // subset of the checksum types, so they are sent when an operation requires them.
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
  return { client, bucket };
}

function getR2(): R2 {
  cached ??= createR2();
  return cached;
}

/** True when all required variables are present (does not contact R2). */
export function isR2Configured(): boolean {
  try {
    getR2();
    return true;
  } catch {
    return false;
  }
}

/** Writes an object. Throws on any failure (including missing configuration). */
export async function putObject(
  key: string,
  body: Uint8Array,
  contentType: string,
): Promise<void> {
  const { client, bucket } = getR2();
  await client.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: body,
      ContentType: contentType,
      // Receipts and QRs are private: no shared cache may keep a copy.
      CacheControl: "private, max-age=300",
    }),
  );
}

/** Deletes an object. Deleting a missing key succeeds, as in S3. */
export async function deleteObject(key: string): Promise<void> {
  const { client, bucket } = getR2();
  await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
}

/**
 * Presigned GET URL. It is a bearer link: anyone who holds it can read the object until it
 * expires, so it is never logged. Signing happens locally (no request to R2). With
 * `downloadName` the browser saves the file under that name; the caller passes a plain ASCII
 * name.
 */
export async function signGetUrl(
  key: string,
  options: { expiresIn: number; downloadName?: string },
): Promise<string> {
  const { client, bucket } = getR2();
  return getSignedUrl(
    client,
    new GetObjectCommand({
      Bucket: bucket,
      Key: key,
      ...(options.downloadName
        ? {
            ResponseContentDisposition: `attachment; filename="${options.downloadName}"`,
          }
        : {}),
    }),
    { expiresIn: options.expiresIn },
  );
}
