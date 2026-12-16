"use client";

import { Toaster } from "react-hot-toast";

// Colors come from the CSS variables of globals.css, so the toasts follow the `dark` class on
// <html> instantly without reading the theme in JS. Top position: the mobile bottom tab bar
// occupies the bottom of the screen.
export function AppToaster() {
  return (
    <Toaster
      position="top-center"
      toastOptions={{
        duration: 3000,
        style: {
          background: "hsl(var(--popover))",
          color: "hsl(var(--popover-foreground))",
          border: "1px solid hsl(var(--border))",
          borderRadius: "var(--radius)",
          fontSize: "0.875rem",
          maxWidth: "min(28rem, calc(100vw - 2rem))",
        },
        success: {
          duration: 3000,
          iconTheme: {
            primary: "hsl(var(--primary))",
            secondary: "hsl(var(--popover))",
          },
        },
        error: {
          duration: 5000,
          // --destructive is a dark red in dark mode (about 2:1 against the popover), so the
          // icon uses its own token (about 4.5:1 in dark mode, same red as --destructive in light).
          iconTheme: {
            primary: "hsl(var(--toast-error))",
            secondary: "hsl(var(--popover))",
          },
        },
      }}
    />
  );
}
