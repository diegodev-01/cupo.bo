"use client";

import { createClient } from "@/lib/backend/client";
import { Button } from "@/components/ui/button";
import { useRouter } from "next/navigation";

export function LogoutButton() {
  const router = useRouter();

  const logout = async () => {
    const backend = createClient();
    await backend.auth.signOut();
    router.push("/auth/login");
    router.refresh();
  };

  return <Button onClick={logout}>Cerrar sesión</Button>;
}
