// Phone number helpers shared by Server Actions (authoritative), Client Components and
// lib/whatsapp.ts. Pure and isomorphic: no server-only imports.
//
// Stored numbers are E.164 ("+59171234567"). Keep E164_RE in sync with the CHECK constraints on
// profiles.whatsapp_phone and group_members.contact_phone (SQL).

export const DEFAULT_COUNTRY = "591";

export const E164_RE = /^\+[1-9][0-9]{7,14}$/;

/** Bolivian national numbers have 8 digits; mobiles start with 6 or 7, landlines with 2 to 4. */
const BO_NATIONAL_RE = /^[2-7][0-9]{7}$/;
const BO_NATIONAL_LENGTH = 8;

export type PhoneResult = { ok: true; e164: string } | { ok: false; error: string };

const ERROR_INVALID =
  "Ingresa un número de teléfono válido, por ejemplo 7xxxxxxx o +591 7xxxxxxx.";
const ERROR_CHARS = "El teléfono solo puede tener dígitos, espacios, guiones y un + inicial.";
const ERROR_BOLIVIA = "Un número de Bolivia (+591) debe tener 8 dígitos después del código.";

function fail(error: string): PhoneResult {
  return { ok: false, error };
}

function finish(e164: string): PhoneResult {
  if (e164.startsWith("+591") && e164.length - 4 !== BO_NATIONAL_LENGTH) {
    return fail(ERROR_BOLIVIA);
  }
  if (!E164_RE.test(e164)) return fail(ERROR_INVALID);
  return { ok: true, e164 };
}

/**
 * Normalizes what a person typed into an E.164 number. Spaces, dashes, dots and parentheses are
 * ignored. Accepted shapes: `+<country><number>`, `00<country><number>`, `<country><number>`
 * when it starts with `defaultCountry`, and an 8-digit Bolivian national number (starting 2 to 7,
 * only when `defaultCountry` is "591"). Numbers under +591 must have exactly 8 national digits.
 */
export function normalizePhone(
  input: string,
  defaultCountry: string = DEFAULT_COUNTRY,
): PhoneResult {
  const cleaned = input.replace(/[\s\-.()]/g, "");
  if (cleaned === "") return fail("Ingresa un número de teléfono.");
  if (!/^\+?[0-9]+$/.test(cleaned)) return fail(ERROR_CHARS);

  if (cleaned.startsWith("+")) return finish(cleaned);
  if (cleaned.startsWith("00")) return finish(`+${cleaned.slice(2)}`);

  if (defaultCountry === DEFAULT_COUNTRY && BO_NATIONAL_RE.test(cleaned)) {
    return finish(`+${defaultCountry}${cleaned}`);
  }
  if (cleaned.startsWith(defaultCountry)) return finish(`+${cleaned}`);

  return fail(ERROR_INVALID);
}

/**
 * Display form of an E.164 number, e.g. "+591 7123 4567". Numbers outside +591 (and anything
 * that is not valid E.164) are returned unchanged because the country code length is unknown.
 */
export function formatPhoneDisplay(e164: string): string {
  const match = /^\+591([0-9]{4})([0-9]{4})$/.exec(e164);
  return match ? `+591 ${match[1]} ${match[2]}` : e164;
}

/** Digits for a wa.me link ("59171234567"), or null when the value is not valid E.164. */
export function toWaMeDigits(e164: string | null | undefined): string | null {
  const value = e164?.trim();
  return value && E164_RE.test(value) ? value.slice(1) : null;
}
