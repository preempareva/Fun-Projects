import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = { title: "OpsPilot", description: "Orders, stock and exceptions for a small manufacturer" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-IN">
      <body>{children}</body>
    </html>
  );
}
