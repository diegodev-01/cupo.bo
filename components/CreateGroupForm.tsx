"use client";

import { useActionState } from "react";
import { createGroupAction } from "@/app/actions/groups";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { ActionState } from "@/lib/groups";
import { useActionToast } from "@/lib/notify";
import { GROUP_NAME_MAX, GROUP_NAME_MIN } from "@/lib/validation";

export function CreateGroupForm() {
  const [state, action, pending] = useActionState<ActionState, FormData>(
    createGroupAction,
    undefined,
  );
  // Success never reaches the client (the action redirects): see lib/flash.ts.
  useActionToast(state, "group.created");
  return (
    // React 19 resets the uncontrolled fields once the action finishes, so the input is
    // empty again after the group is created and the user is redirected.
    <form action={action} className="flex flex-col gap-3" aria-busy={pending}>
      <div className="grid gap-2">
        <Label htmlFor="group-name">Nombre del grupo</Label>
        <Input
          id="group-name"
          name="name"
          required
          minLength={GROUP_NAME_MIN}
          maxLength={GROUP_NAME_MAX}
          placeholder="Ej. Familia Netflix"
          autoComplete="off"
          aria-invalid={state?.error ? true : undefined}
          aria-describedby={state?.error ? "group-name-error" : undefined}
        />
      </div>
      {state?.error && (
        <p id="group-name-error" role="alert" className="text-sm text-red-600 dark:text-red-400">
          {state.error}
        </p>
      )}
      <Button type="submit" disabled={pending}>
        {pending ? "Creando..." : "Crear grupo"}
      </Button>
    </form>
  );
}
