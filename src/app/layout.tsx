import type { Metadata, Viewport } from "next";
import { Suspense } from "react";
import { AppHeader } from "@/components/AppHeader";
import { BottomNav } from "@/components/BottomNav";
import { MiniPlayerProvider } from "@/components/MiniPlayerProvider";
import "./globals.css";

export const metadata: Metadata = {
  title: "SanTube",
  description:
    "Dark, phone-friendly YouTube browser powered by Next.js with no API key required.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#0f0f0f",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className="dark bg-[#0f0f0f]">
      <head>
        <link rel="preconnect" href="https://www.youtube.com" />
        <link rel="preconnect" href="https://i.ytimg.com" />
        <link rel="preconnect" href="https://yt3.ggpht.com" />
        <link rel="preconnect" href="https://s.ytimg.com" />
        <link rel="dns-prefetch" href="https://www.youtube.com" />
        <link rel="dns-prefetch" href="https://i.ytimg.com" />
      </head>
      <body className="relative min-h-screen bg-[#0f0f0f] pb-[calc(4.5rem+env(safe-area-inset-bottom))] text-[#f1f1f1] antialiased md:pb-8">
        <MiniPlayerProvider>
          <Suspense
            fallback={
              <header className="sticky top-0 z-40 h-14 border-b border-zinc-800/80 bg-[#0f0f0f] pt-[env(safe-area-inset-top)]" />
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
        </MiniPlayerProvider>
      </body>
    </html>
  );
}
