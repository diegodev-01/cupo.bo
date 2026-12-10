import "server-only";
import { createClient } from "@aws-amplifygen3/backend-client-js";
import { defaultChainCredentialsProvider } from "@aws-amplifygen3/auth-js/server";

export type AdminClient = ReturnType<typeof createClient>;

let adminClient: AdminClient | undefined;

/**
 * `service_role` client for crons and other trusted server code. It bypasses RLS: never use
 * it to read data on behalf of a user. Every request is SigV4-signed with the AWS credentials
 * of the runtime (the Amplify environment's execution role, which holds
 * `amplifygen3:Connect`), so there is no secret key. Locally the credentials come from the
 * default AWS provider chain and AWS_REGION must be set.
 *
 * Lazily created and reused per server instance (it holds no per-request state).
 */
export function getAdminClient(): AdminClient {
  if (adminClient) return adminClient;

  const url = process.env.AMPLIFY_BACKEND_URL;
  if (!url) {
    throw new Error("AMPLIFY_BACKEND_URL is not set.");
  }

  adminClient = createClient(url, {
    awsCredentialsProvider: defaultChainCredentialsProvider("getAdminClient"),
  });
  return adminClient;
}
