import { createClient as createBackendClient } from "@aws-amplifygen3/backend-client-js";

type BackendClient = ReturnType<typeof createBackendClient>;

let client: BackendClient | undefined;

/**
 * Browser-only singleton for the Amplify backend (auth + data API), created lazily once.
 *
 * AMPLIFY_BACKEND_URL and AMPLIFY_BACKEND_PUBLISHABLE_KEY are inlined at build time by the
 * `env` setting in next.config.ts. Both are public by design: RLS limits what they can do.
 *
 * `sessionStore: "cookie"` keeps the session in a first-party cookie on this site's host. A
 * deployed backend lives on another host, so by default the session would only exist in
 * localStorage and the server (proxy, server components, actions) could not read it.
 * `locale` makes the backend's auth emails and error messages Spanish.
 */
export function createClient(): BackendClient {
  client ??= createBackendClient(
    process.env.AMPLIFY_BACKEND_URL!,
    process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY!,
    { auth: { sessionStore: "cookie", locale: "es" } },
  );
  return client;
}
