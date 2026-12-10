// Pure date helpers for the billing UI. Text is built from numeric date parts and fixed
// Spanish month names (not Intl's es-BO output), so the server render and the browser
// hydration always produce identical strings regardless of the ICU data in use.

const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

const MONTHS_SHORT = [
  "ene", "feb", "mar", "abr", "may", "jun",
  "jul", "ago", "sep", "oct", "nov", "dic",
];
const MONTHS_LONG = [
  "enero", "febrero", "marzo", "abril", "mayo", "junio",
  "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre",
];

type Parts = { year: number; month: number; day: number; hour: number; minute: number };

const LA_PAZ = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/La_Paz",
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "numeric",
  minute: "numeric",
  hourCycle: "h23",
});

/** Calendar parts of a date-only string, or of an instant seen from La Paz. */
function toParts(value: string): Parts | null {
  if (DATE_ONLY_RE.test(value)) {
    const [year, month, day] = value.split("-").map(Number);
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    return { year, month, day, hour: 0, minute: 0 };
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const out: Record<string, number> = {};
  for (const p of LA_PAZ.formatToParts(date)) {
    if (p.type !== "literal") out[p.type] = Number(p.value);
  }
  return {
    year: out.year,
    month: out.month,
    day: out.day,
    hour: out.hour % 24,
    minute: out.minute,
  };
}

/** "5 dic 2026" for a date-only string or an ISO timestamp. "" when invalid. */
export function formatDay(value: string | null | undefined): string {
  const p = value ? toParts(value) : null;
  return p ? `${p.day} ${MONTHS_SHORT[p.month - 1]} ${p.year}` : "";
}

/** "5 dic 2026, 14:30" (La Paz time) for an ISO timestamp. "" when invalid. */
export function formatDateTime(value: string | null | undefined): string {
  const p = value ? toParts(value) : null;
  if (!p) return "";
  const hh = String(p.hour).padStart(2, "0");
  const mm = String(p.minute).padStart(2, "0");
  return `${p.day} ${MONTHS_SHORT[p.month - 1]} ${p.year}, ${hh}:${mm}`;
}

/** "diciembre 2026" for the period that starts on `periodStart` (YYYY-MM-DD). */
export function formatPeriodLabel(periodStart: string): string {
  const p = DATE_ONLY_RE.test(periodStart) ? toParts(periodStart) : null;
  return p ? `${MONTHS_LONG[p.month - 1]} ${p.year}` : periodStart;
}

/**
 * Start date of the billing period that contains `ref` (YYYY-MM-DD). Mirrors the SQL function
 * current_period_start(): on or after the billing day the period started this month,
 * otherwise last month. Billing days are 1..28, so the day always exists.
 */
export function currentPeriodStart(billingDay: number, ref: string): string {
  const [year, month, day] = ref.split("-").map(Number);
  let y = year;
  let m = month;
  if (day < billingDay) {
    m -= 1;
    if (m === 0) {
      m = 12;
      y -= 1;
    }
  }
  return `${y}-${String(m).padStart(2, "0")}-${String(billingDay).padStart(2, "0")}`;
}
