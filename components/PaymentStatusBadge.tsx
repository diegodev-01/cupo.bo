import { CheckCircle2, Clock, Search, XCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { PaymentStatus } from "@/lib/billing/types";
import { cn } from "@/lib/utils";

// Each status has a text label and an icon, so color is never the only signal.
const STATUS: Record<
  PaymentStatus,
  { label: string; className: string; Icon: typeof Clock }
> = {
  PENDING: {
    label: "Pendiente",
    className:
      "border-amber-300 bg-amber-100 text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-200",
    Icon: Clock,
  },
  UNDER_REVIEW: {
    label: "En revisión",
    className:
      "border-blue-300 bg-blue-100 text-blue-900 dark:border-blue-700 dark:bg-blue-950 dark:text-blue-200",
    Icon: Search,
  },
  APPROVED: {
    label: "Aprobado",
    className:
      "border-green-300 bg-green-100 text-green-900 dark:border-green-700 dark:bg-green-950 dark:text-green-200",
    Icon: CheckCircle2,
  },
  REJECTED: {
    label: "Rechazado",
    className:
      "border-red-300 bg-red-100 text-red-900 dark:border-red-700 dark:bg-red-950 dark:text-red-200",
    Icon: XCircle,
  },
};

export function paymentStatusLabel(status: PaymentStatus) {
  return STATUS[status].label;
}

export function PaymentStatusBadge({
  status,
  className,
}: {
  status: PaymentStatus;
  className?: string;
}) {
  const { label, className: colors, Icon } = STATUS[status];
  return (
    <Badge
      variant="outline"
      className={cn("gap-1 whitespace-nowrap", colors, className)}
    >
      <Icon className="size-3" aria-hidden="true" />
      {label}
    </Badge>
  );
}
