import type { ReactNode } from "react";
import Script from "next/script";
import "./globals.css";
import ReceiptProvider from "./register/receipt";
import { eventName } from "./event";
import { PublicAnalytics } from "./public-analytics";

export const metadata = {
  title: eventName,
  description: "Explore the hackathon and register your team.",
  verification: { google: process.env.GOOGLE_SITE_VERIFICATION },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="en" data-scroll-behavior="smooth">
    <head><link rel="stylesheet" href="/fonts/pixelify.css" /></head>
    <body>
      <Script src="/audio/menu-click.js" strategy="beforeInteractive" />
      <ReceiptProvider>{children}</ReceiptProvider>
      <PublicAnalytics />
    </body>
  </html>;
}
