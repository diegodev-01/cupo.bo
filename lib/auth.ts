import "server-only";
import { redirect } from "next/navigation";
import { logError } from "@/lib/action-utils";
import {
  createClient,
  getUser,
  type ServerClient,
} from "@/lib/backend/server";

/**
 * Returns the request-scoped data client and the signed-in user, or redirects to the login
 * page (keeping `nextPath` so the user comes back after signing in). `user.id` is text.
 */
export async function requireUser(nextPath?: string) {
  const user = await getUser();
  if (!user) {
    redirect(
      `/auth/login${nextPath ? `?next=${encodeURIComponent(nextPath)}` : ""}`,
    );
  }
  const supabase = await createClient();
  return { supabase, user };
}

/**
 * Creates the caller's profile row if it is missing (idempotent). Amplify does not allow a
 * trigger on the users table, so the app calls this right after sign-in. Returns false when it
 * fails; the callers decide whether that matters.
 */
export async function ensureProfile(supabase: ServerClient): Promise<boolean> {
  const { error } = await supabase.rpc("ensure_profile");
  if (error) {
    logError("ensureProfile: rpc failed", error);
    return false;
  }
  return true;
}
