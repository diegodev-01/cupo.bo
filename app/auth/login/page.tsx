import { Suspense } from "react";
import { AuthShell } from "@/components/AuthShell";
import { LoginForm } from "@/components/login-form";
import { safeNext } from "@/lib/groups";

async function Form({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; notice?: string }>;
}) {
  const { next, notice } = await searchParams;
  return (
    <LoginForm
      next={safeNext(next)}
      notice={notice === "verified" || notice === "reset" ? notice : undefined}
    />
  );
}

export default function Page(props: {
  searchParams: Promise<{ next?: string; notice?: string }>;
}) {
  return (
    <AuthShell>
      <Suspense>
        <Form searchParams={props.searchParams} />
      </Suspense>
    </AuthShell>
  );
}
