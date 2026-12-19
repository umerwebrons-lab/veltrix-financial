import type { Metadata, Viewport } from "next";
import { connection } from "next/server";
import { Manrope, DM_Sans, JetBrains_Mono } from "next/font/google";
import "./globals.css";

const manrope = Manrope({ subsets: ["latin"], variable: "--font-manrope", weight: ["500", "600", "700", "800"] });
const dmSans = DM_Sans({ subsets: ["latin"], variable: "--font-dm-sans" });
const jetbrains = JetBrains_Mono({ subsets: ["latin"], variable: "--font-jetbrains", weight: ["400", "500"] });

export const viewport: Viewport = { themeColor: "#F8FAFC" };

export const metadata: Metadata = {
  applicationName: "Veltrix",
  title: { default: "Veltrix", template: "%s · Veltrix" },
  description: "Subscription and financial operations",
  robots: { index: false, follow: false },
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Every page is rendered per request, so its scripts can carry the nonce the security policy asks for (see proxy.ts).
  await connection();
  return (
    <html lang="en" className={`${manrope.variable} ${dmSans.variable} ${jetbrains.variable}`}>
      <body className="min-h-dvh">{children}</body>
    </html>
  );
}
