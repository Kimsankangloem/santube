"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";

export function BottomNav() {
  const pathname = usePathname();
  const params = useSearchParams();
  const tab = params.get("tab") || "favorites";

  const items = [
    { href: "/", label: "Home", icon: "⌂", active: pathname === "/" },
    {
      href: "/library?tab=favorites",
      label: "Favorites",
      icon: "♡",
      active: pathname === "/library" && tab === "favorites",
    },
    {
      href: "/library?tab=later",
      label: "Later",
      icon: "◷",
      active: pathname === "/library" && tab === "later",
    },
    {
      href: "/library?tab=history",
      label: "History",
      icon: "↺",
      active: pathname === "/library" && tab === "history",
    },
  ];

  return (
    <nav className="fixed inset-x-0 bottom-0 z-40 flex h-14 items-center justify-around border-t border-zinc-800 bg-[#0f0f0f]/95 backdrop-blur md:hidden">
      {items.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          className={`flex flex-1 flex-col items-center justify-center gap-0.5 text-[11px] ${
            item.active ? "font-semibold text-white" : "text-zinc-400"
          }`}
        >
          <span className="text-base leading-none">{item.icon}</span>
          <span>{item.label}</span>
        </Link>
      ))}
    </nav>
  );
}
