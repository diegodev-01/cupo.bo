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

// Same minimum as backend.auth.emailAndPassword.minPasswordLength in amplify.jsonc.
const MIN_PASSWORD_LENGTH = 8;

export function SignUpForm({
  className,
  next = "/dashboard",
  ...props
}: React.ComponentPropsWithoutRef<"div"> & { next?: string }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [repeatPassword, setRepeatPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const router = useRouter();

  const handleGoogleSignUp = async () => {
    const backend = createClient();
    setIsLoading(true);
    setError(null);

    // Google creates the account on first sign-in, so this is the same call as the login.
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

  const handleSignUp = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    const backend = createClient();
    setIsLoading(true);
    setError(null);

    if (password.length < MIN_PASSWORD_LENGTH) {
      setError(
        `La contraseña debe tener al menos ${MIN_PASSWORD_LENGTH} caracteres.`,
      );
      setIsLoading(false);
      return;
    }
    if (password !== repeatPassword) {
      setError("Las contraseñas no coinciden.");
      setIsLoading(false);
      return;
    }

    // The emailed verification link verifies the address and then opens the callback URL
    // (it does not sign the user in), so it lands on the login page.
    const { error } = await backend.auth.signUp.email({
      email,
      password,
      name: name.trim() || undefined,
      callbackURL: `${window.location.origin}/auth/login?next=${encodeURIComponent(next)}&notice=verified`,
    });
    if (error) {
      setError(authErrorMessage(error));
      setIsLoading(false);
      return;
    }
    router.push("/auth/sign-up-success");
  };

  return (
    <div className={cn("flex flex-col gap-6", className)} {...props}>
      <Card>
        <CardHeader>
          <CardTitle className="text-2xl">Crear cuenta</CardTitle>
          <CardDescription>
            Te enviaremos un correo para verificar tu cuenta
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSignUp}>
            <div className="flex flex-col gap-6">
              <div className="grid gap-2">
                <Label htmlFor="name">Nombre</Label>
                <Input
                  id="name"
                  type="text"
                  autoComplete="name"
                  placeholder="Tu nombre"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>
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
                <Label htmlFor="password">Contraseña</Label>
                <Input
                  id="password"
                  type="password"
                  autoComplete="new-password"
                  minLength={MIN_PASSWORD_LENGTH}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="repeat-password">Repetir contraseña</Label>
                <Input
                  id="repeat-password"
                  type="password"
                  autoComplete="new-password"
                  required
                  value={repeatPassword}
                  onChange={(e) => setRepeatPassword(e.target.value)}
                />
              </div>
              {error && (
                <p role="alert" className="text-sm text-red-500">
                  {error}
                </p>
              )}
              <Button type="submit" className="w-full" disabled={isLoading}>
                {isLoading ? "Creando la cuenta..." : "Crear cuenta"}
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
              onClick={handleGoogleSignUp}
            >
              <FcGoogle className="size-5" />
              Continuar con Google
            </Button>
            <div className="mt-4 text-center text-sm">
              ¿Ya tienes una cuenta?{" "}
              <Link
                href={`/auth/login?next=${encodeURIComponent(next)}`}
                className="underline underline-offset-4"
              >
                Iniciar sesión
              </Link>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
