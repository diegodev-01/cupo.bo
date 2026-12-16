import { House, Receipt, Users, type LucideIcon } from "lucide-react";

/**
 * How a nav item decides it is active for a given pathname.
 * - `exact`: active only when the pathname equals one of these paths.
 * - `prefixes`: active on the path itself and on anything below it (`/a` matches `/a` and `/a/b`,
 *   but not `/ab`).
 */
export type NavMatch = {
  exact?: readonly string[];
  prefixes?: readonly string[];
};

export type NavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  match: NavMatch;
};

export const NAV_ITEMS: readonly NavItem[] = [
  {
    href: "/",
    label: "Inicio",
    icon: House,
    match: { exact: ["/"] },
  },
  {
    href: "/dashboard",
    label: "Mis grupos",
    icon: Users,
    // `/dashboard` itself plus group detail pages, but not sibling sections like /dashboard/payments.
    match: { exact: ["/dashboard"], prefixes: ["/dashboard/groups"] },
  },
  {
    href: "/dashboard/payments",
    label: "Historial de pagos",
    icon: Receipt,
    match: { prefixes: ["/dashboard/payments"] },
  },
];

/** Removes trailing slashes so `/dashboard/` and `/dashboard` compare equal. Root stays `/`. */
function normalizePathname(pathname: string): string {
  const trimmed = pathname.replace(/\/+$/, "");
  return trimmed === "" ? "/" : trimmed;
}

export function isNavItemActive(
  pathname: string | null | undefined,
  item: Pick<NavItem, "match">,
): boolean {
  if (!pathname) return false;

  const current = normalizePathname(pathname);
  const { exact = [], prefixes = [] } = item.match;

  return (
    exact.includes(current) ||
    prefixes.some(
      (prefix) => current === prefix || current.startsWith(`${prefix}/`),
    )
  );
}
