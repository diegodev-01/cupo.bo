import "server-only";

/** Reads a text field from a FormData, or "" when it is missing or a file. */
export function text(formData: FormData, key: string) {
  const v = formData.get(key);
  return typeof v === "string" ? v : "";
}

/**
 * Logs only code and message. `details` is skipped on purpose: for constraint errors it
 * contains the failing row, which can include credentials.
 */
export function logError(
  scope: string,
  error: { code?: string; message?: string } | null | undefined,
) {
  console.error(scope, { code: error?.code, message: error?.message });
}
