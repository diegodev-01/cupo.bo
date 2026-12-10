import { Suspense } from "react";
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
    <div className="flex min-h-svh w-full items-center justify-center p-6 md:p-10">
      <div className="w-full max-w-sm">
        <Suspense>
          <Form searchParams={props.searchParams} />
        </Suspense>
      </div>
    </div>
  );
}
