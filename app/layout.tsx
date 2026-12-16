import type { Metadata, Viewport } from "next";
import { Geist } from "next/font/google";
import { ThemeProvider } from "next-themes";
import { Suspense } from "react";
import { AppToaster } from "@/components/app-toaster";
import { BackendAuthBootstrap } from "@/components/BackendAuthBootstrap";
import { FlashToast } from "@/components/flash-toast";
import "./globals.css";

const defaultUrl = process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000";

const siteTitle = "Cupo.bo · Comparte suscripciones en grupo";
const siteDescription =
  "Organiza Netflix, Spotify, YouTube Premium y otros servicios en grupo. Paga tu parte en bolivianos con QR bancario, al tipo de cambio oficial del BCB.";

export const metadata: Metadata = {
  metadataBase: new URL(defaultUrl),
  title: {
    template: "%s · Cupo.bo",
    default: siteTitle,
  },
  description: siteDescription,
  openGraph: {
    type: "website",
    siteName: "Cupo.bo",
    locale: "es_BO",
    title: siteTitle,
    description: siteDescription,
    url: "/",
  },
  twitter: {
    card: "summary_large_image",
    title: siteTitle,
    description: siteDescription,
  },
};

// `cover` lets env(safe-area-inset-*) report real values on iOS (used by the bottom tab bar).
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

const geistSans = Geist({
  variable: "--font-geist-sans",
  display: "swap",
  subsets: ["latin"],
});

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="es" suppressHydrationWarning>
      <body className={`${geistSans.className} antialiased`}>
        <ThemeProvider
          attribute="class"
          defaultTheme="system"
          enableSystem
          disableTransitionOnChange
        >
          <BackendAuthBootstrap />
          <AppToaster />
          {/* useSearchParams needs Suspense with cacheComponents. */}
          <Suspense fallback={null}>
            <FlashToast />
          </Suspense>
          {children}
        </ThemeProvider>
      </body>
    </html>
  );
}
