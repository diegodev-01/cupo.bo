import type { Metadata, Viewport } from "next";
import { Geist } from "next/font/google";
import { ThemeProvider } from "next-themes";
import { Suspense } from "react";
import { AppToaster } from "@/components/app-toaster";
import { BackendAuthBootstrap } from "@/components/BackendAuthBootstrap";
import { FlashToast } from "@/components/flash-toast";
import { RegisterServiceWorker } from "@/components/pwa/register-sw";
import "./globals.css";

const defaultUrl = process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000";

const siteTitle = "cupo.bo · Comparte suscripciones en grupo";
const siteDescription =
  "Organiza Netflix, Spotify, YouTube Premium y otros servicios en grupo. Paga tu parte en bolivianos con QR bancario, al tipo de cambio oficial del BCB.";

export const metadata: Metadata = {
  metadataBase: new URL(defaultUrl),
  applicationName: "cupo.bo",
  title: {
    template: "%s · cupo.bo",
    default: siteTitle,
  },
  description: siteDescription,
  openGraph: {
    type: "website",
    siteName: "cupo.bo",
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
  appleWebApp: {
    capable: true,
    title: "cupo.bo",
    statusBarStyle: "default",
  },
};

// `cover` lets env(safe-area-inset-*) report real values on iOS (used by the bottom tab bar).
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  // Match --background in globals.css (light: 0 0% 100%, dark: 0 0% 3.9%).
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#0a0a0a" },
  ],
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
          <RegisterServiceWorker />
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
