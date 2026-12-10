import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { connection } from "next/server";
import {
  createClient as createBackendClient,
  type BackendClient,
} from "@aws-amplifygen3/backend-client-js";
import { createServerAuth, type ServerAuth } from "@aws-amplifygen3/auth-js/server";

/**
 * Data client (`from`, `rpc`) that acts as the signed-in user, so RLS applies. The browser auth
 * client is left out on purpose: this client holds no session of its own. Read the user with
 * `getUser()` instead.
 */
export type ServerClient = Omit<BackendClient, "auth">;

function backendConfig() {
  const url = process.env.AMPLIFY_BACKEND_URL;
  const publishableKey = process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY;
  if (!url || !publishableKey) {
    throw new Error(
      "AMPLIFY_BACKEND_URL and AMPLIFY_BACKEND_PUBLISHABLE_KEY must be set.",
    );
  }
  return { url, publishableKey };
}

// Reads the session from the request cookies. A Server Component cannot set cookies, so a
// session that the backend extends or ends during a read is persisted by proxy.ts.
const getServerAuth = cache(async (): Promise<ServerAuth> => {
  // Both calls make this a request-time read: during prerendering (including the runtime
  // prefetch of Partial Prefetching) the page stops here, before the SDK calls Date.now() and
  // before the environment check below could fail a build that has no backend configured.
  await connection();
  const cookieStore = await cookies();
  const { url, publishableKey } = backendConfig();
  return createServerAuth({
    baseUrl: `${url}/auth`,
    publishableKey,
    cookies: cookieStore,
  });
});

/**
 * The signed-in user as the backend reports it (server-authoritative), or null. Memoized per
 * request. Ids are text (Better Auth), not uuids.
 */
export const getUser = cache(async () => {
  const auth = await getServerAuth();
  const { data, error } = await auth.getUser();
  if (error && error.status !== 401) {
    console.error("backend: reading the user failed", {
      code: error.code,
      status: error.status,
    });
  }
  return data.user;
});

/**
 * Per-request data client. It acts as the signed-in user (bearer JWT minted from the session
 * cookie) or as `anon` without a session. Never keep it in a module-level variable: it is
 * bound to this request's cookies. Calling it again in the same render returns the same client.
 */
export const createClient = cache(async (): Promise<ServerClient> => {
  const user = await getUser();
  const { url, publishableKey } = backendConfig();

  if (!user) {
    return createBackendClient(url, publishableKey, {
      auth: { crossTabSync: false },
    });
  }

  const auth = await getServerAuth();
  // The JWT lasts 15 minutes, far longer than a request, so it is fetched once, on first use.
  let token: Promise<string> | undefined;
  const webTokenProvider = () =>
    (token ??= auth.getSession().then(({ data }) => {
      const accessToken = data.session?.access_token;
      if (!accessToken) throw new Error("backend: the session has no access token");
      return accessToken;
    }));

  return createBackendClient(url, publishableKey, {
    auth: { crossTabSync: false },
    webTokenProvider,
  });
});
