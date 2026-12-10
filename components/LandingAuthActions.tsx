import Link from "next/link";
import { Button } from "@/components/ui/button";
import { getUser } from "@/lib/backend/server";
import { hasEnvVars } from "@/lib/utils";

type Size = "sm" | "lg";

/** Sign-in and sign-up buttons. Static, so it also serves as the Suspense fallback. */
export function GuestAuthActions({ size = "sm" }: { size?: Size }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button asChild size={size} variant="outline">
        <Link href="/auth/login">Iniciar sesión</Link>
      </Button>
      <Button asChild size={size}>
        <Link href="/auth/sign-up">Crear cuenta</Link>
      </Button>
    </div>
  );
}

/**
 * Landing page buttons that depend on the session: guests get sign-in and sign-up, signed-in
 * users get a link to their dashboard. Reads cookies, so render it inside <Suspense>.
 */
export async function LandingAuthActions({ size = "sm" }: { size?: Size }) {
  // Without a configured backend there is no session to read.
  const user = hasEnvVars ? await getUser() : null;

  if (!user) return <GuestAuthActions size={size} />;

  return (
    <Button asChild size={size}>
      <Link href="/dashboard">Ir a mi panel</Link>
    </Button>
  );
}
