import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = { title: "TenderBridge", description: "Tenders, bids and contracts for small Indian manufacturers" };
export const viewport: Viewport = { width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-IN">
      <body>{children}</body>
    </html>
  );
}
