import type { Metadata } from "next";
import { Geist_Mono, Inter } from "next/font/google";
import "./globals.css";
import "./status-ui.css";
import "./reference-ui.css";
import { cn } from "@/lib/utils";
import { TooltipProvider } from "@/components/ui/tooltip";
import { PantauAnalytics } from "@/components/pantau-analytics";
import { absoluteUrl, pageMetadata, siteDescription, siteName, siteUrl } from "@/lib/seo";

// next/font's own fallback face uses only local(Arial), which Android and Linux don't have. Without a
// generic family, text there painted in the default serif font and reflowed when Inter arrived. The
// metric-matched faces in globals.css cover Arial, its metric clones and Roboto, then sans-serif.
const inter = Inter({
  subsets: ["latin"],
  variable: "--font-sans",
  adjustFontFallback: false,
  fallback: ["Inter Fallback Arial", "Inter Fallback Roboto", "sans-serif"],
});

// Only reached through --font-mono, which no page renders today, so don't preload it.
const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
  preload: false,
});

export const metadata: Metadata = {
  ...pageMetadata(siteName, siteDescription, "/"),
  metadataBase: new URL(siteUrl),
  title: { default: siteName, template: "%s | Status Bapenda Garut" },
  applicationName: siteName,
  robots: { index: process.env.VERCEL_ENV !== "preview", follow: true },
  alternates: {
    types: { "application/rss+xml": absoluteUrl("/rss.xml") },
  },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="id"
      className={cn("h-full", "antialiased", geistMono.variable, "font-sans", inter.variable)}
    >
      <body className="min-h-full flex flex-col"><TooltipProvider>{children}</TooltipProvider><PantauAnalytics /></body>
    </html>
  );
}
