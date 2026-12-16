import { EnvVarWarning } from "@/components/env-var-warning";
import { AuthButton } from "@/components/auth-button";
import { BottomTabBar } from "@/components/nav/bottom-tab-bar";
import { MainNav } from "@/components/nav/main-nav";
import { ThemeSwitcher } from "@/components/theme-switcher";
import {
  BOTTOM_TAB_BAR_PADDING_CLASS,
  BOTTOM_TAB_BAR_STYLE,
} from "@/lib/navigation";
import { cn, hasEnvVars } from "@/lib/utils";
import Link from "next/link";
import { Suspense } from "react";

// Header and page content share the same max width and horizontal padding so their edges align.
const PAGE_WIDTH = "w-full max-w-5xl px-4 sm:px-6";

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <main
      style={BOTTOM_TAB_BAR_STYLE}
      className={cn(
        "min-h-screen flex flex-col items-center",
        BOTTOM_TAB_BAR_PADDING_CLASS,
      )}
    >
      <div className="flex-1 w-full flex flex-col items-center">
        <header className="w-full flex justify-center border-b border-b-foreground/10 min-h-16">
          <div
            className={cn(
              "flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-2 text-sm",
              PAGE_WIDTH,
            )}
          >
            <Link href="/dashboard" className="font-semibold shrink-0">
              cupo.bo
            </Link>
            {/* usePathname suspends on dynamic routes (cacheComponents), so keep it in Suspense. */}
            <Suspense>
              <MainNav className="hidden md:block" />
            </Suspense>
            {!hasEnvVars ? (
              <EnvVarWarning />
            ) : (
              <Suspense>
                <AuthButton />
              </Suspense>
            )}
          </div>
        </header>
        <div className={cn("flex-1 py-6 md:py-10", PAGE_WIDTH)}>{children}</div>
        <footer className="w-full flex items-center justify-center border-t text-xs py-8">
          <ThemeSwitcher />
        </footer>
      </div>
      <Suspense>
        <BottomTabBar />
      </Suspense>
    </main>
  );
}
