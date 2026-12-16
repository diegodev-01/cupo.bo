import {
  createServerAuth,
  getSessionCookie,
  type SessionCookie,
} from "@aws-amplifygen3/auth-js/server";
import { NextResponse, type NextRequest } from "next/server";
import { hasEnvVars } from "../utils";

// The proxy has a hard limit of about 10 seconds. Fail early instead of hanging every page.
const BACKEND_TIMEOUT_MS = 5000;

const boundedFetch: typeof fetch = (input, init) =>
  fetch(input, { ...init, signal: AbortSignal.timeout(BACKEND_TIMEOUT_MS) });

/**
 * Only the response to a page load may write session cookies. A fetch or a prefetch that
 * finishes after the user signed in or out would put the old session back
 * (docs: backend-auth-server-side).
 */
function isPageLoad(request: NextRequest) {
  if (request.method !== "GET" && request.method !== "HEAD") return false;
  const h = request.headers;
  return !(
    h.has("rsc") ||
    h.has("next-action") ||
    h.has("next-router-prefetch") ||
    h.get("purpose") === "prefetch"
  );
}

/**
 * Refreshes the session and applies the route rules. This is a convenience (redirects before
 * rendering), not the authorization: pages and actions check the user again with
 * `requireUser()`, and RLS is the real barrier.
 */
export async function updateSession(request: NextRequest) {
  const { pathname, searchParams } = request.nextUrl;

  // The GitHub Actions cron calls /api/cron/* with a bearer secret and no session: those
  // routes check the secret themselves, so skip the session refresh and the login redirect.
  if (pathname.startsWith("/api/cron/")) {
    return NextResponse.next();
  }

  // A social sign-in comes back to the root of the site with a one-time code. The client in
  // the root layout exchanges it, so the request must not be redirected (and lose the code).
  if (searchParams.has("amplifygen3_code")) {
    return NextResponse.next();
  }

  // If the env vars are not set, skip the proxy check.
  if (!hasEnvVars) {
    return NextResponse.next();
  }

  const baseUrl = `${process.env.AMPLIFY_BACKEND_URL}/auth`;
  const written: SessionCookie[] = [];
  let user: { id: string } | null = null;
  let backendDown = false;

  // Without a session cookie there is nothing to validate: skip the backend call.
  if (getSessionCookie(request.cookies, { baseUrl })) {
    const auth = createServerAuth({
      baseUrl,
      publishableKey: process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY!,
      cookies: request.cookies,
      setCookies: (cookies) => void written.push(...cookies),
      fetch: boundedFetch,
    });
    try {
      const { data, error } = await auth.getUser();
      user = data.user;
      // A 4xx means the session is not valid. No status (or 5xx) means the backend did not
      // answer: let the request through and let the server code decide.
      backendDown = !!error && (!error.status || error.status >= 500);
    } catch {
      backendDown = true;
    }
  }

  const isAuthRoute =
    pathname.startsWith("/login") ||
    pathname.startsWith("/register") ||
    pathname.startsWith("/auth");

  // The landing page and invite pages are public. Invites preview the group and send guests
  // to login on join. The landing page is for guests only: signed-in users go to the overview.
  const isPublicRoute = pathname === "/" || pathname.startsWith("/join/");

  let response = NextResponse.next({ request });

  if (!backendDown) {
    if (!user && !isAuthRoute && !isPublicRoute) {
      const url = request.nextUrl.clone();
      const original = pathname + request.nextUrl.search;
      url.pathname = "/auth/login";
      url.search = "";
      if (original !== "/") url.searchParams.set("next", original);
      response = NextResponse.redirect(url);
    } else if (
      user &&
      (pathname === "/" ||
        (isAuthRoute &&
          !pathname.startsWith("/auth/callback") &&
          !pathname.startsWith("/auth/update-password")))
    ) {
      // Signed-in users skip the login pages and the guest-only landing page.
      const url = request.nextUrl.clone();
      url.pathname = "/dashboard";
      url.search = "";
      response = NextResponse.redirect(url);
    }
  }

  // Every page response carries the writes, so a session that the backend ended is also
  // removed on the redirect to the login page.
  if (isPageLoad(request)) {
    for (const { name, value, options } of written) {
      response.cookies.set(name, value, options);
    }
  }

  return response;
}
