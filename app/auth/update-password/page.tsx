import { Suspense } from "react";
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
    <div className="flex min-h-svh w-full items-center justify-center p-6 md:p-10">
      <div className="w-full max-w-sm">
        <Suspense>
          <Form searchParams={props.searchParams} />
        </Suspense>
      </div>
    </div>
  );
}
