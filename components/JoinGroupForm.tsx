"use client";

import { useActionState } from "react";
import { joinGroupAction } from "@/app/actions/groups";
import { Button } from "@/components/ui/button";
import type { ActionState } from "@/lib/groups";
import { useActionToast } from "@/lib/notify";

export function JoinGroupForm({ inviteCode }: { inviteCode: string }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(
    joinGroupAction.bind(null, inviteCode),
    undefined,
  );
  // Success never reaches the client (the action redirects): see lib/flash.ts.
  useActionToast(state, "group.joined");

  return (
    <form action={action} className="flex flex-col gap-3" aria-busy={pending}>
      {state?.error && (
        <p role="alert" className="text-sm text-red-500">
          {state.error}
        </p>
      )}
      <Button type="submit" className="w-full" disabled={pending}>
        {pending ? "Uniéndome..." : "Unirme al grupo"}
      </Button>
    </form>
  );
}
