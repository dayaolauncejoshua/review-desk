import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Review Desk · Brand review management",
  description: "Manage customer reviews across Shopify stores, moderate submissions, and export each store’s complete records.",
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
