import { Logo } from "@/components/Logo";
import { LogoLink } from "@/components/LogoLink";

/**
 * Centered single-card page used by the auth pages and the invite page: the full logo (linking
 * to the landing page) above the page content.
 */
export function AuthShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-svh w-full items-center justify-center p-6 md:p-10">
      <div className="flex w-full max-w-sm flex-col gap-6">
        <div className="flex justify-center">
          <LogoLink href="/">
            <Logo size="md" />
          </LogoLink>
        </div>
        {children}
      </div>
    </div>
  );
}
