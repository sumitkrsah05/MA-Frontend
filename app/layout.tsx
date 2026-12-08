import type { Metadata, Viewport } from "next";
import { IBM_Plex_Mono } from "next/font/google";
import localFont from "next/font/local";
import "./globals.css";
import { Suspense } from "react";
import { ToastProvider } from "@/components/toast";
import { TeamShell } from "@/components/team/shell";
import { THEME_BOOT_SCRIPT } from "@/lib/theme";

const overusedGrotesk = localFont({
  src: [
    { path: "./fonts/OverusedGrotesk-Roman.otf", weight: "400" },
    { path: "./fonts/OverusedGrotesk-Medium.otf", weight: "500" },
    { path: "./fonts/OverusedGrotesk-SemiBold.otf", weight: "600" },
    { path: "./fonts/OverusedGrotesk-Bold.otf", weight: "700" },
  ],
  variable: "--font-overused-grotesk",
});

const plexMono = IBM_Plex_Mono({
  variable: "--font-plex-mono",
  weight: ["400", "500", "600"],
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: { default: "swarn", template: "%s · swarn" },
  description:
    "Give a team of specialists a task: the lead plans it, specialists work the steps, and you approve anything with a side effect.",
  applicationName: "swarn",
  icons: { icon: "/icon.svg" },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f7f7f8" },
    { media: "(prefers-color-scheme: dark)", color: "#0f1012" },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      data-theme="light"
      suppressHydrationWarning
      className={`${overusedGrotesk.variable} ${plexMono.variable} h-full antialiased`}
    >
      <head>
        {/* applies the stored / OS theme before first paint (no flash) */}
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
      </head>
      <body className="min-h-full bg-bg text-fg">
        <ToastProvider>
          {/* the shell reads the URL, so it sits inside a Suspense boundary */}
          <Suspense fallback={null}>
            <TeamShell>{children}</TeamShell>
          </Suspense>
        </ToastProvider>
      </body>
    </html>
  );
}
