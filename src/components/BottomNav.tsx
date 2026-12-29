"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";

export function BottomNav() {
  const pathname = usePathname();
  const params = useSearchParams();
  const tab = params.get("tab") || "favorites";

  if (pathname === "/watch") {
    return null;
  }

  const items = [
    {
      href: "/",
      label: "Home",
      active: pathname === "/",
      icon: (active: boolean) => (
        <svg
          viewBox="0 0 24 24"
          className="h-5 w-5"
          fill={active ? "currentColor" : "none"}
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M3 10.5 12 3l9 7.5" />
          <path d="M5 9.5V20a1 1 0 0 0 1 1h4.5v-6h3v6H18a1 1 0 0 0 1-1V9.5" />
        </svg>
      ),
    },
    {
      href: "/library?tab=favorites",
      label: "Favorites",
      active: pathname === "/library" && tab === "favorites",
      icon: (active: boolean) => (
        <svg
          viewBox="0 0 24 24"
          className="h-5 w-5"
          fill={active ? "currentColor" : "none"}
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M12 20.5s-7.5-4.7-9.3-9A5.2 5.2 0 0 1 12 6.8a5.2 5.2 0 0 1 9.3 4.7c-1.8 4.3-9.3 9-9.3 9Z" />
        </svg>
      ),
    },
    {
      href: "/library?tab=later",
      label: "Later",
      active: pathname === "/library" && tab === "later",
      icon: (active: boolean) => (
        <svg
          viewBox="0 0 24 24"
          className="h-5 w-5"
          fill="none"
          stroke="currentColor"
          strokeWidth={active ? "2.2" : "1.9"}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7.5V12l3 2" />
        </svg>
      ),
    },
    {
      href: "/library?tab=history",
      label: "History",
      active: pathname === "/library" && tab === "history",
      icon: (active: boolean) => (
        <svg
          viewBox="0 0 24 24"
          className="h-5 w-5"
          fill="none"
          stroke="currentColor"
          strokeWidth={active ? "2.2" : "1.9"}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
          <path d="M3 3v5h5" />
          <path d="M12 7.5V12l3 2" />
        </svg>
      ),
    },
  ];

  return (
    <nav className="fixed inset-x-0 bottom-0 z-40 flex min-h-[3.5rem] items-center justify-around border-t border-zinc-800 bg-[#0f0f0f]/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden">
      {items.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          className={`flex flex-1 flex-col items-center justify-center gap-0.5 py-1.5 text-[11px] transition active:scale-95 ${
            item.active ? "font-semibold text-white" : "text-zinc-400"
          }`}
        >
          {item.icon(item.active)}
          <span>{item.label}</span>
        </Link>
      ))}
    </nav>
  );
}
