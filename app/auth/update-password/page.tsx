import { Suspense } from "react";
import { AuthShell } from "@/components/AuthShell";
import { UpdatePasswordForm } from "@/components/update-password-form";

async function Form({
  searchParams,
}: {
  searchParams: Promise<{ token?: string | string[] }>;
}) {
  const { token } = await searchParams;
  // The backend appends `?token=` to the reset link; an array means a tampered URL.
  return <UpdatePasswordForm token={typeof token === "string" ? token : ""} />;
}

export default function Page(props: {
  searchParams: Promise<{ token?: string | string[] }>;
}) {
  return (
    <AuthShell>
      <Suspense>
        <Form searchParams={props.searchParams} />
      </Suspense>
    </AuthShell>
  );
}
