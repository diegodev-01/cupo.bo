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
    href: "/dashboard",
    label: "Inicio",
    icon: House,
    // Only the overview itself: group pages and /dashboard/payments belong to other items.
    match: { exact: ["/dashboard"] },
  },
  {
    href: "/dashboard/groups",
    label: "Mis grupos",
    icon: Users,
    // The groups list plus group detail pages.
    match: { prefixes: ["/dashboard/groups"] },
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

/**
 * Space the fixed bar occupies below the md breakpoint (4rem of tabs plus the bottom safe area).
 * Use it as bottom padding on layouts that render the bar. Kept as a literal so Tailwind
 * can see the classes. Lives here (not in the client component) so server components can read it.
 */
export const BOTTOM_TAB_BAR_PADDING_CLASS =
  "pb-[calc(4rem+env(safe-area-inset-bottom))] md:pb-0";

/** Same space as a standalone block, for pages that only render the bar conditionally. */
export const BOTTOM_TAB_BAR_SPACER_CLASS =
  "h-[calc(4rem+env(safe-area-inset-bottom))] md:hidden";
