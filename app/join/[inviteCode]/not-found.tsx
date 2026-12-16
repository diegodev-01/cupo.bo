import Link from "next/link";
import { AuthShell } from "@/components/AuthShell";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export default function InviteNotFound() {
  return (
    <AuthShell>
      <Card>
        <CardHeader>
          <CardTitle>Invitación no válida</CardTitle>
          <CardDescription>
            El enlace de invitación no existe o ha expirado.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button asChild variant="outline">
            <Link href="/dashboard/groups">Ir a mis grupos</Link>
          </Button>
        </CardContent>
      </Card>
    </AuthShell>
  );
}
