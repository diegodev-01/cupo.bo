import Link from "next/link";
import { cn } from "@/lib/utils";

/**
 * Link that wraps a <Logo>. One place for the focus ring, which uses the brand accent
 * (#0E7490 on light, #00E5FF on dark, both >= 3:1 against the page background).
 */
export function LogoLink({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof Link>) {
  return (
    <Link
      className={cn(
        "inline-flex shrink-0 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-accent-text focus-visible:ring-offset-2 focus-visible:ring-offset-background",
        className,
      )}
      {...props}
    />
  );
}
