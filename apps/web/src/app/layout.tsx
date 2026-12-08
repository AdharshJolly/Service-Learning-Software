import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";
import { AppShell } from "@/components/layout/app-shell";
import { ThemeProvider } from "@/components/theme-provider";
import { TooltipProvider } from "@/components/ui/tooltip";

// Self-hosted (latin subset, SIL OFL 1.1) so builds never download from Google Fonts. See fonts/README.md.
const sans = localFont({
  src: "./fonts/InstrumentSans-Variable.woff2",
  weight: "400 600",
  variable: "--font-sans",
  display: "swap",
});
const mono = localFont({
  src: [
    { path: "./fonts/DMMono-Regular.woff2", weight: "400", style: "normal" },
    { path: "./fonts/DMMono-Medium.woff2", weight: "500", style: "normal" },
  ],
  variable: "--font-mono",
  display: "swap",
});
const display = localFont({
  src: "./fonts/SourceSerif4-Variable.woff2",
  weight: "500 700",
  variable: "--font-display",
  display: "swap",
});

export const metadata: Metadata = {
  title: { default: "Service Learning Portal", template: "%s | Service Learning Portal" },
  description: "Institutional platform for managing Service Learning activities",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className={`${sans.variable} ${mono.variable} ${display.variable}`}>
        <ThemeProvider
          attribute="class"
          defaultTheme="system"
          enableSystem
          disableTransitionOnChange
        >
          <TooltipProvider>
            <AppShell>{children}</AppShell>
          </TooltipProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
