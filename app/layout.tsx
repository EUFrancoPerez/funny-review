import type { Metadata, Viewport } from "next";
import { SITE_NAME, TAGLINE, siteUrl } from "@/lib/site";
import "./globals.css";

export const metadata: Metadata = {
  // Makes app/opengraph-image's og:image absolute (social previews need a full URL).
  metadataBase: siteUrl(),
  title: SITE_NAME,
  description: TAGLINE,
  openGraph: { siteName: SITE_NAME, title: SITE_NAME, description: TAGLINE, type: "website" },
  twitter: { card: "summary_large_image", title: SITE_NAME, description: TAGLINE },
};

export const viewport: Viewport = {
  themeColor: "#0b0d12",
  colorScheme: "dark",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-dvh bg-ink font-sans text-chalk antialiased">{children}</body>
    </html>
  );
}
