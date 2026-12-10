"use client";

import { cn } from "@/lib/utils";
import { createClient } from "@/lib/backend/client";
import { authErrorMessage } from "@/lib/backend/errors";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import Link from "next/link";
import { FcGoogle } from "react-icons/fc";
import { useRouter } from "next/navigation";
import { useState } from "react";

const NOTICES = {
  verified: "Tu correo fue verificado. Ya puedes iniciar sesión.",
  reset: "Tu contraseña fue actualizada. Inicia sesión con la nueva.",
} as const;

export function LoginForm({
  className,
  next = "/dashboard",
  notice,
  ...props
}: React.ComponentPropsWithoutRef<"div"> & {
  next?: string;
  notice?: keyof typeof NOTICES;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const router = useRouter();

  const handleGoogleLogin = async () => {
    const backend = createClient();
    setIsLoading(true);
    setError(null);

    // The backend sends the browser back to the root of this site with a one-time code. The
    // client created in the root layout exchanges it and then opens this callback URL.
    const { data, error } = await backend.auth.signIn.social({
      provider: "google",
      callbackURL: `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`,
    });
    if (error || !data?.url) {
      setError(authErrorMessage(error));
      setIsLoading(false);
      return;
    }
    window.location.assign(data.url);
  };

  const handleLogin = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    const backend = createClient();
    setIsLoading(true);
    setError(null);

    const { error } = await backend.auth.signIn.email({ email, password });
    if (error) {
      setError(authErrorMessage(error));
      setIsLoading(false);
      return;
    }

    // Amplify has no trigger on the users table: create the profile row on sign-in.
    const { error: profileError } = await backend.rpc("ensure_profile");
    if (profileError) {
      console.error("login: ensure_profile failed", { code: profileError.code });
    }

    router.push(next);
    router.refresh();
  };

  return (
    <div className={cn("flex flex-col gap-6", className)} {...props}>
      <Card>
        <CardHeader>
          <CardTitle className="text-2xl">Iniciar sesión</CardTitle>
          <CardDescription>
            Ingresa tu correo para entrar a tu cuenta
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleLogin}>
            <div className="flex flex-col gap-6">
              {notice && (
                <p role="status" className="text-sm text-muted-foreground">
                  {NOTICES[notice]}
                </p>
              )}
              <div className="grid gap-2">
                <Label htmlFor="email">Correo</Label>
                <Input
                  id="email"
                  type="email"
                  placeholder="m@example.com"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
              <div className="grid gap-2">
                <div className="flex items-center">
                  <Label htmlFor="password">Contraseña</Label>
                  <Link
                    href="/auth/forgot-password"
                    className="ml-auto inline-block text-sm underline-offset-4 hover:underline"
                  >
                    ¿Olvidaste tu contraseña?
                  </Link>
                </div>
                <Input
                  id="password"
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>
              {error && (
                <p role="alert" className="text-sm text-red-500">
                  {error}
                </p>
              )}
              <Button type="submit" className="w-full" disabled={isLoading}>
                {isLoading ? "Entrando..." : "Entrar"}
              </Button>
            </div>
            <div className="mt-4 flex items-center gap-2 text-xs text-muted-foreground">
              <div className="h-px flex-1 bg-border" />o
              <div className="h-px flex-1 bg-border" />
            </div>
            <Button
              type="button"
              variant="outline"
              className="mt-4 w-full"
              disabled={isLoading}
              onClick={handleGoogleLogin}
            >
              <FcGoogle className="size-5" />
              Continuar con Google
            </Button>
            <div className="mt-4 text-center text-sm">
              ¿No tienes una cuenta?{" "}
              <Link
                href={`/auth/sign-up?next=${encodeURIComponent(next)}`}
                className="underline underline-offset-4"
              >
                Crear cuenta
              </Link>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
