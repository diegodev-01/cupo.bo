import {
  BellRing,
  Banknote,
  KeyRound,
  Landmark,
  QrCode,
  ReceiptText,
  ShieldCheck,
  Users,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import {
  GuestAuthActions,
  LandingAuthActions,
} from "@/components/LandingAuthActions";
import { LandingBottomNav, LandingNav } from "@/components/nav/landing-nav";
import { ThemeSwitcher } from "@/components/theme-switcher";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

type Step = { icon: LucideIcon; title: string; description: string };

const STEPS: Step[] = [
  {
    icon: QrCode,
    title: "El líder crea el grupo",
    description:
      "Registra los servicios que comparten (Netflix, Spotify, YouTube Premium y más) y sube el QR bancario donde recibirá los pagos.",
  },
  {
    icon: Users,
    title: "Los miembros se unen con un enlace",
    description:
      "Cada persona entra con el link de invitación y elige en qué servicios quiere participar.",
  },
  {
    icon: Landmark,
    title: "Pagan por QR en bolivianos",
    description:
      "El monto se calcula en Bs. con el tipo de cambio oficial del BCB. El miembro paga con el QR del banco y sube su comprobante.",
  },
  {
    icon: KeyRound,
    title: "El líder aprueba y se abre la bóveda",
    description:
      "Cuando el líder aprueba el comprobante, las credenciales del servicio se desbloquean automáticamente para el miembro.",
  },
];

const FEATURES: Step[] = [
  {
    icon: Banknote,
    title: "Bs. al tipo de cambio oficial",
    description:
      "Los montos en dólares se convierten cada día con el tipo de cambio oficial del BCB, sin cálculos manuales.",
  },
  {
    icon: BellRing,
    title: "Recordatorios por WhatsApp",
    description:
      "El líder recuerda los pagos pendientes con un mensaje listo para enviar, sin perseguir a nadie.",
  },
  {
    icon: ReceiptText,
    title: "Comprobantes validados por el líder",
    description:
      "Cada pago queda registrado con su comprobante y solo cuenta cuando el líder lo aprueba.",
  },
  {
    icon: ShieldCheck,
    title: "Bóveda de credenciales protegida",
    description:
      "Los accesos a los servicios solo los ven los miembros con el pago aprobado.",
  },
];

function Wordmark() {
  return (
    <Link
      href="/"
      aria-label="Cupo.bo, inicio"
      className="rounded-sm text-lg font-bold tracking-tight focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      Cupo<span className="text-muted-foreground">.bo</span>
    </Link>
  );
}

export default function Home() {
  return (
    <div className="flex min-h-screen flex-col">
      <header className="border-b border-b-foreground/10">
        <div className="mx-auto flex min-h-16 w-full max-w-5xl flex-wrap items-center justify-between gap-x-3 gap-y-2 px-5 py-2">
          <Wordmark />
          <Suspense fallback={null}>
            <LandingNav className="hidden md:block" />
          </Suspense>
          <div className="flex items-center gap-2 text-sm">
            <Suspense fallback={<div className="h-8 w-44" aria-hidden />}>
              <LandingAuthActions size="sm" />
            </Suspense>
            <ThemeSwitcher />
          </div>
        </div>
      </header>

      <main className="flex-1">
        <section
          aria-labelledby="hero-title"
          className="mx-auto flex w-full max-w-5xl flex-col items-center gap-8 px-5 py-16 text-center sm:py-24"
        >
          <h1
            id="hero-title"
            className="max-w-3xl text-balance text-3xl font-bold tracking-tight sm:text-5xl"
          >
            Comparte suscripciones en grupo, sin complicaciones
          </h1>
          <p className="max-w-2xl text-balance text-base text-muted-foreground sm:text-lg">
            Organiza Netflix, Spotify, YouTube Premium y otros servicios con tu
            grupo en Bolivia. Cada miembro paga su parte en bolivianos con QR
            bancario y el líder lo valida en un solo lugar.
          </p>
          <Suspense fallback={<GuestAuthActions size="lg" />}>
            <LandingAuthActions size="lg" />
          </Suspense>
          <a
            href="#como-funciona"
            className="rounded-sm text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Ver cómo funciona
          </a>
        </section>

        <section
          id="como-funciona"
          aria-labelledby="steps-title"
          className="border-t border-t-foreground/10 bg-muted/40"
        >
          <div className="mx-auto w-full max-w-5xl px-5 py-16">
            <h2
              id="steps-title"
              className="text-2xl font-bold tracking-tight sm:text-3xl"
            >
              Cómo funciona
            </h2>
            <ol className="mt-8 grid gap-4 sm:grid-cols-2">
              {STEPS.map(({ icon: Icon, title, description }, index) => (
                <li
                  key={title}
                  className="flex gap-4 rounded-lg border bg-card p-5 text-card-foreground"
                >
                  <span
                    aria-hidden
                    className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground"
                  >
                    <Icon className="size-5" />
                  </span>
                  <div>
                    <h3 className="font-semibold">
                      <span className="text-muted-foreground">
                        {index + 1}.
                      </span>{" "}
                      {title}
                    </h3>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {description}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section
          aria-labelledby="features-title"
          className="mx-auto w-full max-w-5xl px-5 py-16"
        >
          <h2
            id="features-title"
            className="text-2xl font-bold tracking-tight sm:text-3xl"
          >
            Pensado para grupos en Bolivia
          </h2>
          <ul className="mt-8 grid gap-4 sm:grid-cols-2">
            {FEATURES.map(({ icon: Icon, title, description }) => (
              <li key={title}>
                <Card className="h-full">
                  <CardHeader className="flex flex-row items-center gap-3 space-y-0">
                    <Icon aria-hidden className="size-5 text-muted-foreground" />
                    <CardTitle className="text-base">{title}</CardTitle>
                  </CardHeader>
                  <CardContent className="text-sm text-muted-foreground">
                    {description}
                  </CardContent>
                </Card>
              </li>
            ))}
          </ul>
        </section>
      </main>

      <footer className="border-t border-t-foreground/10">
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-2 px-5 py-8 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
          <p>© Cupo.bo</p>
          <p>
            Tipo de cambio: Banco Central de Bolivia vía cucu.bo, dato
            informativo.
          </p>
        </div>
      </footer>
      <Suspense fallback={null}>
        <LandingBottomNav />
      </Suspense>
    </div>
  );
}
