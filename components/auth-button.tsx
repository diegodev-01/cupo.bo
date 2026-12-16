import Link from "next/link";
import { Button } from "./ui/button";
import { getUser } from "@/lib/backend/server";
import { InstallAppButton } from "./pwa/install-app-button";
import { LogoutButton } from "./logout-button";

export async function AuthButton() {
  const user = await getUser();

  return user ? (
    <div className="flex min-w-0 flex-1 items-center justify-end gap-2 sm:gap-4 md:flex-none">
      <Link
        href="/dashboard/profile"
        title={user.email}
        className="min-w-0 truncate underline-offset-4 hover:underline"
      >
        Hola, {user.email}
        <span className="sr-only"> — Mi perfil</span>
      </Link>
      <InstallAppButton />
      <LogoutButton />
    </div>
  ) : (
    <div className="flex gap-2">
      <Button asChild size="sm" variant={"outline"}>
        <Link href="/auth/login">Iniciar sesión</Link>
      </Button>
      <Button asChild size="sm" variant={"default"}>
        <Link href="/auth/sign-up">Crear cuenta</Link>
      </Button>
    </div>
  );
}
