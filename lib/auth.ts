import "server-only";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

/**
 * Returns the request-scoped Supabase client and the signed-in user, or redirects to the
 * login page (keeping `nextPath` so the user comes back after signing in).
 */
export async function requireUser(nextPath?: string) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    redirect(
      `/auth/login${nextPath ? `?next=${encodeURIComponent(nextPath)}` : ""}`,
    );
  }
  return { supabase, user };
}
