import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";

// Kept in the project (Latin letters only): fetching them from Google during the
// build broke deploys whenever Google answered with a link Next couldn't read.
const geistSans = localFont({
  src: "./fonts/Geist.woff2",
  variable: "--font-geist-sans",
  weight: "100 900",
});

// Tight grotesque used for headings/UI chrome — the marketing-site look.
const interTight = localFont({
  src: "./fonts/InterTight.woff2",
  variable: "--font-display",
  weight: "100 900",
});

const geistMono = localFont({
  src: "./fonts/GeistMono.woff2",
  variable: "--font-geist-mono",
  weight: "100 900",
});

// The logo and Find match: chunky, with angled cuts like the forest's own facets.
const changaOne = localFont({
  src: "./fonts/ChangaOne.woff2",
  variable: "--font-game",
  weight: "400",
});

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
};

export const metadata: Metadata = {
  appleWebApp: { capable: true, statusBarStyle: "black-translucent" },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">

      <body
        className={`${geistSans.variable} ${geistMono.variable} ${interTight.variable} ${changaOne.variable} antialiased`}
      >
        {children}

      </body>
    </html>
  );
}
