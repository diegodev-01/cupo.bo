import type { NextRequest } from "next/server";
import { createClient, getUser } from "@/lib/backend/server";
import { getPaymentDetail, PaymentDetailError } from "@/lib/billing/payment-detail";

// A read triggered from a Client Component, so it is a GET Route Handler and not a Server
// Action: Server Actions are for mutations and are queued one at a time per client
// (docs: app/guides/backend-for-frontend, "Server Actions"; app/guides/server-actions,
// "Sequential dispatch on the client"). The handler reads the session cookie, so under Cache
// Components it is dynamic: never prerendered or cached. The responses carry signed URLs, so
// they are marked no-store as well.

const NO_STORE = { "Cache-Control": "private, no-store" };

function json(body: unknown, status: number) {
  return Response.json(body, { status, headers: NO_STORE });
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ recordId: string }> },
) {
  const { recordId } = await params;

  const user = await getUser();
  if (!user) return json({ error: "unauthenticated" }, 401);

  try {
    const detail = await getPaymentDetail(recordId, {
      db: await createClient(),
      user,
    });
    // One answer for "does not exist" and "not yours", so ids cannot be probed.
    if (!detail) return json({ error: "not_found" }, 404);
    return json(detail, 200);
  } catch (error) {
    if (!(error instanceof PaymentDetailError)) throw error;
    return json({ error: "load_failed" }, 500);
  }
}
