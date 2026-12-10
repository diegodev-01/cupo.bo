"use client";

import { useEffect } from "react";
import { createClient } from "@/lib/backend/client";

/**
 * Creates the backend client on every page. A social sign-in returns the browser to the root
 * of the site with a one-time code (`amplifygen3_code`, valid once for 2 minutes), and the
 * client that exists on that page exchanges it for the session and then opens the callback
 * URL. Without a client on the root page the user stays signed out.
 */
export function BackendAuthBootstrap() {
  useEffect(() => {
    if (process.env.AMPLIFY_BACKEND_URL) createClient();
  }, []);
  return null;
}
