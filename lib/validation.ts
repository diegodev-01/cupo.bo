// Pure validation helpers shared by Server Actions (authoritative) and Client
// Components (early feedback that mirrors the server). No server-only imports here.

export const GROUP_NAME_MIN = 2;
export const GROUP_NAME_MAX = 60;

export const SERVICE_NAME_MIN = 2;
export const SERVICE_NAME_MAX = 60;
export const MAX_PRICE_USD = 1000;
export const MAX_SEATS = 50;
export const BILLING_DAY_MAX = 28;

export const MAX_QR_BYTES = 5 * 1024 * 1024;
export const QR_ACCEPT = "image/png,image/jpeg,image/webp";

export const FIELD_MAX = {
  accountEmail: 254,
  accountPassword: 200,
  inviteLink: 500,
  extraInstructions: 1000,
} as const;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

export function validateGroupName(name: string): string | null {
  if (name.length < GROUP_NAME_MIN || name.length > GROUP_NAME_MAX) {
    return `El nombre debe tener entre ${GROUP_NAME_MIN} y ${GROUP_NAME_MAX} caracteres.`;
  }
  return null;
}

export type ServiceInput = {
  name: string;
  price: string;
  maxSeats: string;
  billingDay: string;
  accountEmail: string;
  accountPassword: string;
  inviteLink: string;
  extraInstructions: string;
};

export type ServiceValues = {
  name: string;
  priceUsd: number;
  maxSeats: number;
  billingDay: number;
  accountEmail: string | null;
  accountPassword: string | null;
  inviteLink: string | null;
  extraInstructions: string | null;
};

function parseInteger(raw: string, min: number, max: number): number | null {
  if (!/^\d{1,6}$/.test(raw)) return null;
  const n = Number(raw);
  return n >= min && n <= max ? n : null;
}

function isHttpsUrl(raw: string) {
  try {
    return new URL(raw).protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Validates the text fields of a service. Values are trimmed here, except the
 * password, which is kept as typed (leading/trailing spaces can be part of it).
 */
export function parseServiceInput(
  input: ServiceInput,
): { error: string } | { values: ServiceValues } {
  const name = input.name.trim();
  if (name.length < SERVICE_NAME_MIN || name.length > SERVICE_NAME_MAX) {
    return {
      error: `El nombre del servicio debe tener entre ${SERVICE_NAME_MIN} y ${SERVICE_NAME_MAX} caracteres.`,
    };
  }

  const priceRaw = input.price.trim();
  const priceUsd = /^\d{1,4}(\.\d{1,2})?$/.test(priceRaw)
    ? Number(priceRaw)
    : NaN;
  if (!(priceUsd > 0) || priceUsd > MAX_PRICE_USD) {
    return {
      error: `El precio debe ser mayor a 0 y hasta ${MAX_PRICE_USD} USD, con máximo 2 decimales.`,
    };
  }

  const maxSeats = parseInteger(input.maxSeats.trim(), 1, MAX_SEATS);
  if (maxSeats === null) {
    return { error: `Los cupos deben ser un entero entre 1 y ${MAX_SEATS}.` };
  }

  const billingDay = parseInteger(input.billingDay.trim(), 1, BILLING_DAY_MAX);
  if (billingDay === null) {
    return {
      error: `El día de cobro debe ser un entero entre 1 y ${BILLING_DAY_MAX}.`,
    };
  }

  const accountEmail = input.accountEmail.trim();
  const inviteLink = input.inviteLink.trim();
  const extraInstructions = input.extraInstructions.trim();
  const accountPassword = input.accountPassword;

  if (accountEmail.length > FIELD_MAX.accountEmail)
    return { error: "El correo de la cuenta es demasiado largo." };
  if (accountPassword.length > FIELD_MAX.accountPassword)
    return { error: "La contraseña es demasiado larga." };
  if (inviteLink.length > FIELD_MAX.inviteLink)
    return { error: "El enlace de invitación es demasiado largo." };
  if (inviteLink && !isHttpsUrl(inviteLink))
    return { error: "El enlace de invitación debe ser una URL https válida." };
  if (extraInstructions.length > FIELD_MAX.extraInstructions)
    return {
      error: `Las instrucciones no pueden superar ${FIELD_MAX.extraInstructions} caracteres.`,
    };

  return {
    values: {
      name,
      priceUsd,
      maxSeats,
      billingDay,
      accountEmail: accountEmail || null,
      accountPassword: accountPassword || null,
      inviteLink: inviteLink || null,
      extraInstructions: extraInstructions || null,
    },
  };
}

export type QrImageType = {
  mime: "image/png" | "image/jpeg" | "image/webp";
  ext: "png" | "jpg" | "webp";
};

/** Detects the real image type from the first bytes (the declared file.type is client-controlled). */
export function detectQrImageType(head: Uint8Array): QrImageType | null {
  const at = (i: number) => head[i];
  if (
    head.length >= 8 &&
    at(0) === 0x89 &&
    at(1) === 0x50 &&
    at(2) === 0x4e &&
    at(3) === 0x47 &&
    at(4) === 0x0d &&
    at(5) === 0x0a &&
    at(6) === 0x1a &&
    at(7) === 0x0a
  ) {
    return { mime: "image/png", ext: "png" };
  }
  if (head.length >= 3 && at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) {
    return { mime: "image/jpeg", ext: "jpg" };
  }
  if (
    head.length >= 12 &&
    // "RIFF" ???? "WEBP"
    at(0) === 0x52 &&
    at(1) === 0x49 &&
    at(2) === 0x46 &&
    at(3) === 0x46 &&
    at(8) === 0x57 &&
    at(9) === 0x45 &&
    at(10) === 0x42 &&
    at(11) === 0x50
  ) {
    return { mime: "image/webp", ext: "webp" };
  }
  return null;
}

/**
 * Checks size and real type of a QR file. Returns an error message or the detected type.
 * Works in the browser and on the server (File/Blob.slice + arrayBuffer).
 */
export async function checkQrFile(
  file: File,
): Promise<{ error: string } | { type: QrImageType }> {
  if (file.size > MAX_QR_BYTES) return { error: "El QR no puede superar 5 MB." };
  const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const type = detectQrImageType(head);
  if (!type || (file.type && file.type !== type.mime)) {
    return { error: "El QR debe ser una imagen PNG, JPG o WebP válida." };
  }
  return { type };
}
