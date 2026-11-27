"use client";

import { useActionState } from "react";
import { createGroupAction } from "@/app/actions/groups";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { ActionState } from "@/lib/groups";

export function CreateGroupForm() {
  const [state, action, pending] = useActionState<ActionState, FormData>(
    createGroupAction,
    undefined,
  );

  return (
    <form action={action} className="flex flex-col gap-3">
      <div className="grid gap-2">
        <Label htmlFor="group-name">Nombre del grupo</Label>
        <Input
          id="group-name"
          name="name"
          required
          maxLength={80}
          placeholder="Ej. Familia Netflix"
        />
      </div>
      {state?.error && <p className="text-sm text-red-500">{state.error}</p>}
      <Button type="submit" disabled={pending}>
        {pending ? "Creando..." : "Crear grupo"}
      </Button>
    </form>
  );
}
