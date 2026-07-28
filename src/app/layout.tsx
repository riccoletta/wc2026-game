import "./globals.css";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "WC 2026 Prediction Game",
  description: "Predict the World Cup 2026 with your colleagues",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen">{children}</body>
    </html>
  );
}
