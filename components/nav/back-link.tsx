import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * Link back to a parent page. Server-compatible. The visible text is `label`; the accessible
 * name is "Volver a {label}".
 */
export function BackLink({
  href,
  label,
  className,
}: {
  href: string;
  label: string;
  className?: string;
}) {
  return (
    <Button
      asChild
      variant="ghost"
      size="sm"
      // -ml-3 cancels the button's px-3 so the icon lines up with the page content edge.
      // h-10 keeps a 40px touch target below md.
      className={cn(
        "-ml-3 h-10 text-sm focus-visible:ring-2 md:h-8 md:text-xs",
        className,
      )}
    >
      <Link href={href} aria-label={`Volver a ${label}`}>
        <ArrowLeft aria-hidden />
        {label}
      </Link>
    </Button>
  );
}
