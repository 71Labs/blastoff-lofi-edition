import type { Metadata, Viewport } from "next";
import { Gluten, Manrope } from "next/font/google";
import type { ReactNode } from "react";
import { AudioPrimer } from "@/game/audio/AudioPrimer";
import { BRAND, BRAND_SHORT } from "@/game/brand";
import { PadMenuNavigator } from "@/game/ui/PadMenuNavigator";
import "./globals.css";

/*
  Two faces, self-hosted at build time by next/font; globals.css maps them to Tailwind.
  Gluten: Lofi's own hand-drawn letters, for titles, buttons and big numbers. Manrope: copy and
  labels.
*/
const display = Gluten({ subsets: ["latin"], display: "swap", variable: "--font-gluten" });
const sans = Manrope({ subsets: ["latin"], display: "swap", variable: "--font-manrope" });

const DESCRIPTION = "Lofi woke up after ten thousand years in the ice. Explore the thawing island, race a crew of three for fuel, or drop in with nineteen rivals and be the last yeti standing.";

/** Where shared links point: the site's own address on Vercel, this computer otherwise. */
const HOME = process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "http://localhost:3000";

export const metadata: Metadata = {
  metadataBase: new URL(HOME),
  title: { default: BRAND, template: `%s · ${BRAND}` },
  description: DESCRIPTION,
  applicationName: BRAND,
  openGraph: { type: "website", siteName: BRAND, title: BRAND, description: DESCRIPTION },
  twitter: { card: "summary_large_image", title: BRAND, description: DESCRIPTION },
  appleWebApp: { capable: true, title: BRAND_SHORT, statusBarStyle: "black-translucent" },
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: "#0b1230", colorScheme: "dark" };

/** The page is on screen before its code is: this keeps a tap on a [data-early] button for when it can answer. */
const KEEP_EARLY_TAP = `addEventListener("click",function(e){if(e.target.closest&&e.target.closest("[data-early]"))document.documentElement.dataset.early=""},true)`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${sans.variable}`} suppressHydrationWarning>
      <body>
        <script dangerouslySetInnerHTML={{ __html: KEEP_EARLY_TAP }} />
        <AudioPrimer />
        {/* A pad drives the menus (d-pad focus, Cross presses, Circle goes back) wherever the game isn't reading it. */}
        <PadMenuNavigator />
        {children}
      </body>
    </html>
  );
}
