import { BottomTabBar } from "@/components/nav/bottom-tab-bar";
import { MainNav } from "@/components/nav/main-nav";
import { getUser } from "@/lib/backend/server";
import { BOTTOM_TAB_BAR_SPACER_CLASS } from "@/lib/navigation";
import { hasEnvVars } from "@/lib/utils";

// `getUser` is memoized per request, so LandingNav and LandingBottomNav share one lookup.
async function getLandingUser() {
  // Without a configured backend there is no session to read.
  return hasEnvVars ? await getUser() : null;
}

/**
 * Main navigation for the landing header, shown only to signed-in users. Reads cookies, so
 * render it inside <Suspense>.
 */
export async function LandingNav({ className }: { className?: string }) {
  const user = await getLandingUser();

  if (!user) return null;

  return <MainNav className={className} />;
}

/**
 * Mobile bottom tab bar for the landing page, shown only to signed-in users, plus a spacer so
 * the bar does not cover the end of the page. Render it last in the page, inside <Suspense>.
 */
export async function LandingBottomNav() {
  const user = await getLandingUser();

  if (!user) return null;

  return (
    <>
      <div aria-hidden className={BOTTOM_TAB_BAR_SPACER_CLASS} />
      <BottomTabBar />
    </>
  );
}
