import { Suspense } from "react";
import { AuthShell } from "@/components/AuthShell";
import { SignUpForm } from "@/components/sign-up-form";
import { safeNext } from "@/lib/groups";

async function Form({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const { next } = await searchParams;
  return <SignUpForm next={safeNext(next)} />;
}

export default function Page(props: {
  searchParams: Promise<{ next?: string }>;
}) {
  return (
    <AuthShell>
      <Suspense>
        <Form searchParams={props.searchParams} />
      </Suspense>
    </AuthShell>
  );
}
