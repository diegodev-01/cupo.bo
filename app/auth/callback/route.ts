import { NextResponse } from "next/server";
import { ensureProfile } from "@/lib/auth";
import { createClient, getUser } from "@/lib/backend/server";
import { safeNext } from "@/lib/groups";
import { getSiteOrigin } from "@/lib/site";

/**
 * Landing page of a social sign-in. The browser arrives here after the client in the root
 * layout exchanged the one-time code (token mode), so the session cookie is already set. If
 * there is no session (the code expired or was used), the user goes to an error page instead
 * of being treated as signed in.
 */
export async function GET(request: Request) {
  const { searchParams, origin: requestOrigin } = new URL(request.url);
  const origin = (await getSiteOrigin()) || requestOrigin;
  // Only allow same-origin relative paths to avoid open redirects
  const next = safeNext(searchParams.get("next"), "/dashboard");

  const providerError = searchParams.get("error");
  if (providerError) {
    return NextResponse.redirect(
      `${origin}/auth/error?error=${encodeURIComponent(providerError)}`,
    );
  }

  const user = await getUser();
  if (user) {
    // No trigger on the users table in Amplify: create the profile on the first sign-in.
    await ensureProfile(await createClient());
    return NextResponse.redirect(`${origin}${next}`);
  }

  return NextResponse.redirect(`${origin}/auth/error?error=auth_callback_failed`);
}
