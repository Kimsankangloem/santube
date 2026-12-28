"use client";

import { FormEvent, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { extractYouTubeVideoId } from "@/lib/youtube";

export function AppHeader() {
  const router = useRouter();
  const params = useSearchParams();
  const urlQuery = params.get("q") || "";
  const [query, setQuery] = useState(urlQuery);

  useEffect(() => {
    setQuery(urlQuery);
  }, [urlQuery]);

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const cleaned = query.trim();
    if (!cleaned) {
      router.push(`/?r=${Date.now()}`);
      return;
    }

    const directId = extractYouTubeVideoId(cleaned);
    if (directId) {
      router.push(`/watch?v=${directId}`);
      return;
    }

    router.push(`/?q=${encodeURIComponent(cleaned)}`);
  }

  return (
    <header className="sticky top-0 z-40 border-b border-zinc-800/80 bg-[#0f0f0f]/95 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-7xl items-center gap-3 px-3 sm:px-5">
        <Link
          href={`/?r=${Date.now()}`}
          className="flex shrink-0 items-center gap-2"
          onClick={() => setQuery("")}
        >
          <span className="flex h-7 w-9 items-center justify-center rounded-lg bg-[#ff0033] text-xs font-black text-white">
            ▶
          </span>
          <span className="hidden text-base font-bold tracking-tight text-white sm:inline sm:text-lg">
            SanTube
          </span>
        </Link>

        <form onSubmit={handleSubmit} className="mx-auto flex w-full max-w-xl">
          <div className="relative flex w-full items-center">
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search YouTube or paste link..."
              className="w-full rounded-l-full border border-zinc-700 bg-zinc-900 py-1.5 pl-4 pr-8 text-sm text-white placeholder-zinc-400 outline-none focus:border-sky-500"
            />
            {query && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setQuery("")}
                className="absolute right-2.5 text-sm text-zinc-400 hover:text-white"
              >
                ×
              </button>
            )}
          </div>
          <button
            type="submit"
            aria-label="Search"
            className="shrink-0 rounded-r-full border border-l-0 border-zinc-700 bg-zinc-800 px-4 py-1.5 text-sm text-zinc-200 transition hover:bg-zinc-700"
          >
            <svg
              className="h-4 w-4"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" strokeLinecap="round" />
            </svg>
          </button>
        </form>

        <nav className="hidden shrink-0 items-center gap-1 md:flex">
          <Link
            href="/library?tab=favorites"
            className="rounded-full px-3 py-1.5 text-xs font-medium text-zinc-300 transition hover:bg-zinc-800 hover:text-white"
          >
            Favorites
          </Link>
          <Link
            href="/library?tab=later"
            className="rounded-full px-3 py-1.5 text-xs font-medium text-zinc-300 transition hover:bg-zinc-800 hover:text-white"
          >
            Watch Later
          </Link>
          <Link
            href="/library?tab=history"
            className="rounded-full px-3 py-1.5 text-xs font-medium text-zinc-300 transition hover:bg-zinc-800 hover:text-white"
          >
            History
          </Link>
          <Link
            href="/library?tab=following"
            className="rounded-full px-3 py-1.5 text-xs font-medium text-zinc-300 transition hover:bg-zinc-800 hover:text-white"
          >
            Following
          </Link>
        </nav>
      </div>
    </header>
  );
}
