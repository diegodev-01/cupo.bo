"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  createContext,
  Suspense,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { PaymentDetailDialog } from "@/components/PaymentDetailDialog";
import { isUuid } from "@/lib/validation";

/** Query parameter that opens the dialog of a payment: /dashboard/payments?pago=<recordId>. */
export const PAYMENT_PARAM = "pago";

const OpenPaymentContext = createContext<((recordId: string) => void) | null>(null);

/** Opens the detail dialog of a payment. Only works under PaymentDetailProvider. */
export function useOpenPayment() {
  const open = useContext(OpenPaymentContext);
  if (!open) throw new Error("useOpenPayment needs a PaymentDetailProvider");
  return open;
}

/**
 * The dialog is open for a row the user clicked (`clicked`) or for the `pago` parameter of the
 * URL (deep link). Closing it drops the parameter with router.replace. It is a separate
 * component because useSearchParams needs its own Suspense boundary (docs:
 * app/api-reference/functions/use-search-params), so the rest of the page does not wait for it.
 */
function PaymentDetailHost({
  clicked,
  onClickedClose,
}: {
  clicked: string | null;
  onClickedClose: () => void;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const raw = searchParams.get(PAYMENT_PARAM);
  const fromUrl = isUuid(raw) ? raw : null;

  // The id of a deep link the user already closed, until the URL no longer has it. Adjusted
  // during render (not in an effect) so the dialog does not reopen while router.replace runs.
  const [dismissed, setDismissed] = useState<string | null>(null);
  if (raw === null && dismissed !== null) setDismissed(null);

  const recordId = clicked ?? (fromUrl && fromUrl !== dismissed ? fromUrl : null);

  const close = () => {
    onClickedClose();
    if (raw === null) return;
    setDismissed(fromUrl);
    const next = new URLSearchParams(searchParams.toString());
    next.delete(PAYMENT_PARAM);
    const query = next.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  };

  return <PaymentDetailDialog recordId={recordId} onClose={close} />;
}

/** Holds the one payment dialog of the page and lets any row open it with useOpenPayment(). */
export function PaymentDetailProvider({ children }: { children: ReactNode }) {
  const [clicked, setClicked] = useState<string | null>(null);
  const open = useMemo(() => (recordId: string) => setClicked(recordId), []);

  return (
    <OpenPaymentContext.Provider value={open}>
      {children}
      <Suspense fallback={null}>
        <PaymentDetailHost clicked={clicked} onClickedClose={() => setClicked(null)} />
      </Suspense>
    </OpenPaymentContext.Provider>
  );
}
