import { AuthShell } from "@/components/AuthShell";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export default function Page() {
  return (
    <AuthShell>
      <Card>
        <CardHeader>
          <CardTitle className="text-2xl">¡Gracias por registrarte!</CardTitle>
          <CardDescription>Revisa tu correo para verificar tu cuenta</CardDescription>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">
            Te enviamos un enlace de verificación. Ábrelo y luego inicia
            sesión. Si no lo ves, revisa la carpeta de spam.
          </p>
        </CardContent>
      </Card>
    </AuthShell>
  );
}
