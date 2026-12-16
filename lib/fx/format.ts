export function formatUsd(n: number) {
  return `$${n.toFixed(2)}`;
}

export function formatBob(n: number) {
  return `Bs. ${n.toFixed(2).replace(/\d+(\.\d+)?/, (match) => Math.ceil(parseFloat(match)).toString())}`;
}

const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Date of a rate in Bolivia time, e.g. "12 jun 2026". Accepts an ISO timestamp or a
 * date-only string (YYYY-MM-DD, as stored in `rate_date`). Returns "" for an invalid date.
 */
export function formatRateDate(iso: string) {
  // A date-only string is a calendar day, not an instant: anchor it at noon UTC so the
  // La Paz conversion (UTC-4) cannot move it to the previous day.
  const date = new Date(DATE_ONLY_RE.test(iso) ? `${iso}T12:00:00Z` : iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("es-BO", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "America/La_Paz",
  }).format(date);
}
