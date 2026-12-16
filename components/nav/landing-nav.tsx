import { MainNav } from "@/components/nav/main-nav";
import { getUser } from "@/lib/backend/server";
import { hasEnvVars } from "@/lib/utils";

/**
 * Main navigation for the landing header, shown only to signed-in users. Reads cookies, so
 * render it inside <Suspense>.
 */
export async function LandingNav({ className }: { className?: string }) {
  // Without a configured backend there is no session to read.
  const user = hasEnvVars ? await getUser() : null;

  if (!user) return null;

  return <MainNav className={className} />;
}
