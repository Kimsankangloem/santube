"use client";

import {
  FormEvent,
  MouseEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { extractYouTubeVideoId } from "@/lib/youtube";
import {
  SEARCH_HISTORY_EVENT,
  clearSearchHistory,
  getSearchHistory,
  removeSearchHistoryItem,
  type SearchHistoryItem,
} from "@/lib/search-history";

export function AppHeader() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const urlQuery = params.get("q") || "";
  const isWatchMobileHidden = pathname === "/watch";

  const [query, setQuery] = useState(urlQuery);
  const [history, setHistory] = useState<SearchHistoryItem[]>([]);
  const [desktopOpen, setDesktopOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  const desktopWrapRef = useRef<HTMLDivElement | null>(null);
  const desktopInputRef = useRef<HTMLInputElement | null>(null);
  const mobileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setQuery(urlQuery);
  }, [urlQuery]);

  // Close mobile search screen if navigating into /watch
  useEffect(() => {
    if (isWatchMobileHidden) {
      setMobileOpen(false);
    }
  }, [isWatchMobileHidden]);

  // Sync saved search history across HomeFeed, dropdown, and other tabs
  useEffect(() => {
    const syncHistory = () => setHistory(getSearchHistory());
    syncHistory();
    window.addEventListener(SEARCH_HISTORY_EVENT, syncHistory);
    window.addEventListener("storage", syncHistory);
    return () => {
      window.removeEventListener(SEARCH_HISTORY_EVENT, syncHistory);
      window.removeEventListener("storage", syncHistory);
    };
  }, []);

  // Close desktop dropdown when clicking outside or pressing Escape
  useEffect(() => {
    function handlePointerDown(e: globalThis.PointerEvent) {
      if (
        desktopWrapRef.current &&
        !desktopWrapRef.current.contains(e.target as Node)
      ) {
        setDesktopOpen(false);
      }
    }
    function handleKeyDown(e: globalThis.KeyboardEvent) {
      if (e.key === "Escape") {
        setDesktopOpen(false);
        setMobileOpen(false);
        desktopInputRef.current?.blur();
        mobileInputRef.current?.blur();
      }
    }
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  // Lock background page scroll while mobile search screen is open
  useEffect(() => {
    if (!mobileOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [mobileOpen]);

  const trimmedQuery = query.trim();

  const filteredHistory = useMemo(() => {
    if (!trimmedQuery) return history;
    const needle = trimmedQuery.toLowerCase();
    return history.filter((item) => item.query.toLowerCase().includes(needle));
  }, [history, trimmedQuery]);

  function runSearch(raw: string) {
    const cleaned = raw.trim();
    setDesktopOpen(false);
    setMobileOpen(false);
    desktopInputRef.current?.blur();
    mobileInputRef.current?.blur();

    if (!cleaned) {
      setQuery("");
      router.push(`/?r=${Date.now()}`);
      return;
    }

    const directId = extractYouTubeVideoId(cleaned);
    if (directId) {
      router.push(`/watch?v=${directId}`);
      return;
    }

    setQuery(cleaned);
    router.push(`/?q=${encodeURIComponent(cleaned)}`);
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    runSearch(query);
  }

  function handleLogoClick(e: MouseEvent<HTMLAnchorElement>) {
    if (
      e.metaKey ||
      e.ctrlKey ||
      e.shiftKey ||
      e.altKey ||
      e.button !== 0
    ) {
      return;
    }
    e.preventDefault();
    setQuery("");
    setDesktopOpen(false);
    setMobileOpen(false);
    desktopInputRef.current?.blur();
    mobileInputRef.current?.blur();
    router.push(`/?r=${Date.now()}`);
    if (pathname === "/") {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }

  function openMobileSearch() {
    setMobileOpen(true);
    mobileInputRef.current?.focus();
  }

  function closeMobileSearch() {
    setMobileOpen(false);
    setQuery(urlQuery);
    mobileInputRef.current?.blur();
  }

  function handleFillQuery(itemQuery: string) {
    setQuery(itemQuery);
    if (mobileOpen) {
      mobileInputRef.current?.focus();
    } else {
      setDesktopOpen(true);
      desktopInputRef.current?.focus();
    }
  }

  function handleDeleteHistory(itemQuery: string) {
    removeSearchHistoryItem(itemQuery);
  }

  function handleClearAll() {
    clearSearchHistory();
  }

  function renderHistoryRows() {
    return (
      <div className="divide-y divide-zinc-800/50">
        {trimmedQuery && (
          <button
            type="button"
            onClick={() => runSearch(trimmedQuery)}
            className="flex min-h-[52px] w-full items-center gap-3.5 px-4 py-2 text-left transition hover:bg-zinc-800/70 active:bg-zinc-800"
          >
            <svg
              className="h-5 w-5 shrink-0 text-zinc-400"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              aria-hidden="true"
            >
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" strokeLinecap="round" />
            </svg>
            <span className="min-w-0 flex-1 truncate text-[15px] font-medium leading-relaxed text-white">
              {trimmedQuery}
            </span>
          </button>
        )}

        {!trimmedQuery && history.length > 0 && (
          <div className="flex items-center justify-between px-4 py-2 text-[11px] font-medium text-zinc-400">
            <span>Recent searches</span>
            <button
              type="button"
              onClick={handleClearAll}
              className="min-h-[30px] rounded-full px-2.5 text-[11px] font-medium text-zinc-400 transition hover:bg-zinc-800 hover:text-red-300 active:scale-95"
            >
              Clear all
            </button>
          </div>
        )}

        {filteredHistory.map((item) => (
          <div
            key={item.query.toLowerCase()}
            className="flex min-h-[52px] items-center gap-1 px-2 transition hover:bg-zinc-800/60"
          >
            <button
              type="button"
              onClick={() => runSearch(item.query)}
              className="flex min-w-0 flex-1 items-center gap-3.5 py-2 pl-2 pr-1 text-left active:opacity-80"
            >
              <svg
                className="h-5 w-5 shrink-0 text-zinc-400"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
                <path d="M3 3v5h5" />
                <path d="M12 7v5l3 2" />
              </svg>
              <span className="min-w-0 flex-1 truncate text-[15px] font-medium leading-relaxed text-zinc-100">
                {item.query}
              </span>
              {item.thumbnailUrl && (
                <img
                  src={item.thumbnailUrl}
                  alt=""
                  loading="lazy"
                  onError={(e) => {
                    e.currentTarget.style.display = "none";
                  }}
                  className="h-9 w-16 shrink-0 rounded-md bg-zinc-800 object-cover"
                />
              )}
            </button>

            <button
              type="button"
              onClick={() => handleDeleteHistory(item.query)}
              aria-label={`Delete "${item.query}" from search history`}
              title="Delete"
              className="flex h-9 w-8 shrink-0 items-center justify-center rounded-full text-lg leading-none text-zinc-500 transition hover:bg-zinc-700/70 hover:text-white active:scale-90"
            >
              ×
            </button>

            <button
              type="button"
              onClick={() => handleFillQuery(item.query)}
              aria-label={`Use "${item.query}" in search bar`}
              title="Insert into search"
              className="flex h-9 w-8 shrink-0 items-center justify-center rounded-full text-zinc-300 transition hover:bg-zinc-700/70 hover:text-white active:scale-90"
            >
              <svg
                className="h-4 w-4"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M17 17 7 7" />
                <path d="M7 16V7h9" />
              </svg>
            </button>
          </div>
        ))}

        {!trimmedQuery && history.length === 0 && (
          <p className="px-4 py-8 text-center text-xs text-zinc-500">
            No recent searches yet.
          </p>
        )}
      </div>
    );
  }

  return (
    <>
      <header
        className={`sticky top-0 z-40 border-b border-zinc-800/80 bg-[#0f0f0f]/95 pt-[env(safe-area-inset-top)] backdrop-blur ${
          isWatchMobileHidden ? "hidden sm:block" : ""
        }`}
      >
        <div className="mx-auto flex h-14 max-w-7xl items-center gap-2.5 px-3 sm:gap-3 sm:px-5">
          {/* Clickable logo returns Home from any page */}
          <Link
            href="/"
            onClick={handleLogoClick}
            className="flex shrink-0 items-center gap-2 rounded-lg py-1 pr-1 transition active:scale-95"
            aria-label="SanTube Home"
          >
            <svg
              viewBox="0 0 28 20"
              className="h-[22px] w-[31px] shrink-0 sm:h-6 sm:w-[34px]"
              aria-hidden="true"
            >
              <path
                fill="#ff0000"
                d="M27.4 3.12a3.52 3.52 0 0 0-2.48-2.49C22.73 0 14 0 14 0S5.27 0 3.08.63A3.52 3.52 0 0 0 .6 3.12C0 5.33 0 10 0 10s0 4.67.6 6.88a3.52 3.52 0 0 0 2.48 2.49C5.27 20 14 20 14 20s8.73 0 10.92-.63a3.52 3.52 0 0 0 2.48-2.49C28 14.67 28 10 28 10s0-4.67-.6-6.88z"
              />
              <polygon points="11.2,5.7 11.2,14.3 18.6,10" fill="#ffffff" />
            </svg>
            <span className="text-base font-bold tracking-tight text-white sm:text-lg">
              SanTube
            </span>
          </Link>

          {/* Mobile: active query pill (if searching) + crisp Search icon button */}
          <div className="flex min-w-0 flex-1 items-center justify-end gap-1.5 sm:hidden">
            {urlQuery && (
              <button
                type="button"
                onClick={openMobileSearch}
                className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-full bg-zinc-900 px-3.5 text-left text-sm text-zinc-200 ring-1 ring-zinc-800 transition active:scale-[0.98]"
              >
                <span className="min-w-0 flex-1 truncate">{urlQuery}</span>
              </button>
            )}
            <button
              type="button"
              onClick={openMobileSearch}
              aria-label="Open search"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-zinc-200 transition hover:bg-zinc-800 active:scale-90"
            >
              <svg
                className="h-5 w-5"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                aria-hidden="true"
              >
                <circle cx="11" cy="11" r="7" />
                <path d="m20 20-3.5-3.5" strokeLinecap="round" />
              </svg>
            </button>
          </div>

          {/* Desktop: centered search bar with dropdown history */}
          <div
            ref={desktopWrapRef}
            className="relative mx-auto hidden w-full max-w-xl sm:block"
          >
            <form onSubmit={handleSubmit} className="flex w-full">
              <div className="relative flex w-full items-center">
                <input
                  ref={desktopInputRef}
                  type="search"
                  value={query}
                  onFocus={() => setDesktopOpen(true)}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setDesktopOpen(true);
                  }}
                  placeholder="Search YouTube or paste link..."
                  enterKeyHint="search"
                  className="w-full rounded-l-full border border-zinc-700 bg-zinc-900 py-1.5 pl-4 pr-9 text-sm text-white placeholder-zinc-400 outline-none focus:border-sky-500"
                />
                {query && (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => {
                      setQuery("");
                      desktopInputRef.current?.focus();
                    }}
                    className="absolute right-2.5 flex h-6 w-6 items-center justify-center rounded-full text-base leading-none text-zinc-400 transition hover:bg-zinc-800 hover:text-white"
                  >
                    ×
                  </button>
                )}
              </div>
              <button
                type="submit"
                aria-label="Search"
                className="shrink-0 rounded-r-full border border-l-0 border-zinc-700 bg-zinc-800 px-4 py-1.5 text-sm text-zinc-200 transition hover:bg-zinc-700 active:bg-zinc-600"
              >
                <svg
                  className="h-4 w-4"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  aria-hidden="true"
                >
                  <circle cx="11" cy="11" r="7" />
                  <path d="m20 20-3.5-3.5" strokeLinecap="round" />
                </svg>
              </button>
            </form>

            {desktopOpen && (history.length > 0 || trimmedQuery) && (
              <div className="absolute left-0 right-0 top-full z-50 mt-2 max-h-[70vh] overflow-y-auto overscroll-contain rounded-2xl border border-zinc-800 bg-[#181818] py-1.5 shadow-2xl">
                {renderHistoryRows()}
              </div>
            )}
          </div>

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

      {/* Mobile full-screen YouTube-style search & history overlay */}
      <div
        aria-hidden={!mobileOpen}
        className={`fixed inset-0 z-50 flex flex-col bg-[#0f0f0f] transition-all duration-150 sm:hidden ${
          mobileOpen
            ? "pointer-events-auto translate-y-0 opacity-100"
            : "pointer-events-none translate-y-2 opacity-0"
        }`}
      >
        <div className="flex items-center gap-2 border-b border-zinc-800/80 px-2 pb-2 pt-[calc(0.5rem+env(safe-area-inset-top))]">
          <button
            type="button"
            tabIndex={mobileOpen ? 0 : -1}
            onClick={closeMobileSearch}
            aria-label="Back"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-zinc-200 transition hover:bg-zinc-800 active:scale-90"
          >
            <svg
              className="h-5 w-5"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="m15 18-6-6 6-6" />
            </svg>
          </button>

          <form
            onSubmit={handleSubmit}
            className="relative flex min-w-0 flex-1 items-center"
          >
            <input
              ref={mobileInputRef}
              type="search"
              tabIndex={mobileOpen ? 0 : -1}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search YouTube or paste link..."
              enterKeyHint="search"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              className="h-10 w-full rounded-full bg-zinc-800/90 pl-4 pr-10 text-base text-white placeholder-zinc-400 outline-none focus:ring-1 focus:ring-zinc-600"
            />
            {query && (
              <button
                type="button"
                tabIndex={mobileOpen ? 0 : -1}
                aria-label="Clear search"
                onClick={() => {
                  setQuery("");
                  mobileInputRef.current?.focus();
                }}
                className="absolute right-1.5 flex h-8 w-8 items-center justify-center rounded-full text-lg leading-none text-zinc-400 transition active:bg-zinc-700"
              >
                ×
              </button>
            )}
          </form>

          <button
            type="button"
            tabIndex={mobileOpen ? 0 : -1}
            onClick={() => runSearch(query)}
            aria-label="Search"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-zinc-200 transition hover:bg-zinc-800 active:scale-90"
          >
            <svg
              className="h-5 w-5"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              aria-hidden="true"
            >
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" strokeLinecap="round" />
            </svg>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto overscroll-contain pb-[calc(1rem+env(safe-area-inset-bottom))]">
          {renderHistoryRows()}
        </div>
      </div>
    </>
  );
}
