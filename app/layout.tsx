import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Review Desk · Brand review management",
  description: "Manage genuine customer reviews, moderate submissions, and export complete brand-specific records.",
  icons: {
    icon: "/favicon.svg",
    shortcut: "/favicon.svg",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="antialiased">{children}</body>
    </html>
  );
}
