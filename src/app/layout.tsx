import type { Metadata, Viewport } from "next";
import { Atkinson_Hyperlegible, IBM_Plex_Mono, IBM_Plex_Sans } from "next/font/google";
import "./globals.css";
import "./theme.css";

const plexSans = IBM_Plex_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-plex",
  display: "swap",
});

const plexMono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-plex-mono",
  display: "swap",
});

const atkinson = Atkinson_Hyperlegible({
  subsets: ["latin"],
  weight: ["400", "700"],
  variable: "--font-atkinson",
  display: "swap",
});

export const metadata: Metadata = {
  title: "AirSign — Live conversation",
  description:
    "Speak individual ASL words, read live English captions, and practice signing. Camera video stays in your browser.",
  applicationName: "AirSign",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning className={`${plexSans.variable} ${plexMono.variable} ${atkinson.variable}`}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: `
          (() => {
            let mode;
            try { mode = localStorage.getItem("airsign.appearance"); } catch {}
            document.documentElement.dataset.appearance =
              mode === "dark" || mode === "light" ? mode :
              matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
          })();
        ` }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
