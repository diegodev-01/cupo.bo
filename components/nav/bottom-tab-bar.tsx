"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BOTTOM_TAB_BAR_HEIGHT_CLASS,
  NAV_ITEMS,
  isNavItemActive,
} from "@/lib/navigation";
import { cn } from "@/lib/utils";

/**
 * Mobile primary navigation, fixed to the bottom edge. Hidden from `md` up, where the header
 * MainNav takes over. usePathname can suspend under cacheComponents, so render it in <Suspense>.
 * The layout must provide BOTTOM_TAB_BAR_STYLE (the bar height variable) and reserve the space
 * with BOTTOM_TAB_BAR_PADDING_CLASS.
 */
export function BottomTabBar() {
  const pathname = usePathname();

  return (
    <nav
      aria-label="Principal móvil"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur supports-[backdrop-filter]:bg-background/80 md:hidden"
    >
      <ul className={cn("flex", BOTTOM_TAB_BAR_HEIGHT_CLASS)}>
        {NAV_ITEMS.map((item) => {
          const active = isNavItemActive(pathname, item);
          const Icon = item.icon;

          return (
            <li key={item.href} className="min-w-0 flex-1">
              {/* The label stays in the DOM in full, so the accessible name is the full label
                  even when the visible text truncates. */}
              <Link
                href={item.href}
                title={item.label}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "group flex h-full min-h-11 min-w-11 flex-col items-center justify-center gap-1 px-1 text-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                  active
                    ? "text-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <span
                  className={cn(
                    "flex items-center justify-center rounded-full px-4 py-1 transition-colors",
                    active
                      ? "bg-accent text-accent-foreground group-active:bg-accent/70"
                      : "group-active:bg-accent/60",
                  )}
                >
                  <Icon aria-hidden className="size-5 shrink-0" />
                </span>
                <span
                  className={cn(
                    "block w-full truncate text-[11px] leading-tight",
                    active && "font-medium",
                  )}
                >
                  {item.label}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
