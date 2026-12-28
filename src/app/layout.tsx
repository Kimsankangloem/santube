import type { Metadata } from "next";
import { Suspense } from "react";
import { AppHeader } from "@/components/AppHeader";
import { BottomNav } from "@/components/BottomNav";
import "./globals.css";

export const metadata: Metadata = {
  title: "SanTube",
  description: "Dark, phone-friendly YouTube browser powered by Next.js with no API key required.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-[#0f0f0f] pb-16 text-[#f1f1f1] antialiased md:pb-8">
        <Suspense
          fallback={
            <header className="sticky top-0 z-40 h-14 border-b border-zinc-800/80 bg-[#0f0f0f]" />
          }
        >
          <AppHeader />
        </Suspense>
        <main className="mx-auto max-w-7xl px-0 py-3 sm:px-5 sm:py-5">
          {children}
        </main>
        <Suspense fallback={null}>
          <BottomNav />
        </Suspense>
      </body>
    </html>
  );
}
