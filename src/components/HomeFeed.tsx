"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  CATEGORIES,
  type YouTubeChannel,
  type YouTubeVideo,
} from "@/lib/youtube";
import { ChannelCard } from "./ChannelCard";
import { VideoCard } from "./VideoCard";

type SearchFilter =
  | "all"
  | "videos"
  | "channels"
  | "date"
  | "viewCount"
  | "short";

const SEARCH_FILTERS: { id: SearchFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "videos", label: "Videos" },
  { id: "channels", label: "Channels" },
  { id: "date", label: "Newest" },
  { id: "viewCount", label: "Most viewed" },
  { id: "short", label: "Under 4 min" },
];

const MAX_HOME_VIDEOS = 600;

export function HomeFeed() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const query = (searchParams.get("q") || "").trim();
  const refreshToken = searchParams.get("r") || "";

  const [category, setCategory] = useState("0");
  const [filter, setFilter] = useState<SearchFilter>("all");
  const [channel, setChannel] = useState<YouTubeChannel | null>(null);
  const [channelVideos, setChannelVideos] = useState<YouTubeVideo[]>([]);
  const [videos, setVideos] = useState<YouTubeVideo[]>([]);
  const [nextPageToken, setNextPageToken] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);

  const requestIdRef = useRef(0);
  const loadingMoreRef = useRef(false);
  const videoIdsRef = useRef<Set<string>>(new Set());
  const homeEmptyStreakRef = useRef(0);
  const homePageRef = useRef(1);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  const serverOrder =
    filter === "date"
      ? "date"
      : filter === "viewCount"
      ? "viewCount"
      : "relevance";

  const loadFeed = useCallback(async () => {
    requestIdRef.current += 1;
    const reqId = requestIdRef.current;

    loadingMoreRef.current = false;
    homeEmptyStreakRef.current = 0;
    homePageRef.current = 1;
    videoIdsRef.current = new Set();

    setLoading(true);
    setLoadingMore(false);
    setError(null);
    setLoadMoreError(null);
    setNextPageToken(null);
    setHasMore(false);

    try {
      if (query) {
        const res = await fetch(
          `/api/search?q=${encodeURIComponent(query)}&order=${encodeURIComponent(serverOrder)}`,
          { cache: "no-store" }
        );
        const data = await res.json();
        if (reqId !== requestIdRef.current) return;
        if (!res.ok) throw new Error(data.error || "Search failed.");

        const incoming: YouTubeVideo[] = Array.isArray(data.videos)
          ? data.videos
          : [];
        const seen = new Set<string>();
        const unique: YouTubeVideo[] = [];
        for (const v of incoming) {
          if (v?.id && !seen.has(v.id)) {
            seen.add(v.id);
            unique.push(v);
          }
        }
        videoIdsRef.current = seen;

        const token =
          typeof data.nextPageToken === "string" && data.nextPageToken.length > 0
            ? data.nextPageToken
            : null;

        setChannel(data.channel || null);
        setChannelVideos(data.channelVideos || []);
        setVideos(unique);
        setNextPageToken(token);
        setHasMore(Boolean(token));
      } else {
        setChannel(null);
        setChannelVideos([]);
        const res = await fetch(
          `/api/home?category=${encodeURIComponent(category)}&page=1&ts=${Date.now()}`,
          { cache: "no-store" }
        );
        const data = await res.json();
        if (reqId !== requestIdRef.current) return;
        if (!res.ok) throw new Error(data.error || "Could not load videos.");

        const incoming: YouTubeVideo[] = Array.isArray(data.videos)
          ? data.videos
          : [];
        const seen = new Set<string>();
        const unique: YouTubeVideo[] = [];
        for (const v of incoming) {
          if (v?.id && !seen.has(v.id)) {
            seen.add(v.id);
            unique.push(v);
          }
        }
        videoIdsRef.current = seen;

        setVideos(unique);
        setHasMore(unique.length > 0 && unique.length < MAX_HOME_VIDEOS);
      }
    } catch (err) {
      if (reqId !== requestIdRef.current) return;
      setError(err instanceof Error ? err.message : "Something went wrong.");
      setVideos([]);
      setChannel(null);
      setChannelVideos([]);
      setNextPageToken(null);
      setHasMore(false);
    } finally {
      if (reqId === requestIdRef.current) {
        setLoading(false);
      }
    }
  }, [query, category, serverOrder]);

  useEffect(() => {
    loadFeed();
  }, [loadFeed, refreshToken]);

  const loadMore = useCallback(async () => {
    if (loading || loadingMoreRef.current || !hasMore) return;
    if (query && !nextPageToken) {
      setHasMore(false);
      return;
    }

    const reqId = requestIdRef.current;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    setLoadMoreError(null);

    try {
      if (query) {
        const res = await fetch(
          `/api/search?q=${encodeURIComponent(query)}&order=${encodeURIComponent(
            serverOrder
          )}&pageToken=${encodeURIComponent(nextPageToken || "")}`,
          { cache: "no-store" }
        );
        const data = await res.json();
        if (reqId !== requestIdRef.current) return;
        if (!res.ok) throw new Error(data.error || "Could not load more videos.");

        const incoming: YouTubeVideo[] = Array.isArray(data.videos)
          ? data.videos
          : [];
        const fresh: YouTubeVideo[] = [];
        for (const v of incoming) {
          if (v?.id && !videoIdsRef.current.has(v.id)) {
            videoIdsRef.current.add(v.id);
            fresh.push(v);
          }
        }
        if (fresh.length > 0) {
          setVideos((prev) => [...prev, ...fresh]);
        }

        const nextToken =
          typeof data.nextPageToken === "string" &&
          data.nextPageToken.length > 0 &&
          data.nextPageToken !== nextPageToken
            ? data.nextPageToken
            : null;
        setNextPageToken(nextToken);
        setHasMore(Boolean(nextToken));
      } else {
        homePageRef.current += 1;
        const res = await fetch(
          `/api/home?category=${encodeURIComponent(category)}&page=${homePageRef.current}&ts=${Date.now()}`,
          { cache: "no-store" }
        );
        const data = await res.json();
        if (reqId !== requestIdRef.current) return;
        if (!res.ok) throw new Error(data.error || "Could not load more videos.");

        const incoming: YouTubeVideo[] = Array.isArray(data.videos)
          ? data.videos
          : [];
        const fresh: YouTubeVideo[] = [];
        for (const v of incoming) {
          if (v?.id && !videoIdsRef.current.has(v.id)) {
            videoIdsRef.current.add(v.id);
            fresh.push(v);
          }
        }

        if (fresh.length > 0) {
          homeEmptyStreakRef.current = 0;
          setVideos((prev) => [...prev, ...fresh]);
        } else {
          homeEmptyStreakRef.current += 1;
        }

        if (
          videoIdsRef.current.size >= MAX_HOME_VIDEOS ||
          homeEmptyStreakRef.current >= 5
        ) {
          setHasMore(false);
        }
      }
    } catch (err) {
      if (reqId !== requestIdRef.current) return;
      setLoadMoreError(
        err instanceof Error ? err.message : "Could not load more videos."
      );
    } finally {
      if (reqId === requestIdRef.current) {
        loadingMoreRef.current = false;
        setLoadingMore(false);
      }
    }
  }, [loading, hasMore, query, nextPageToken, serverOrder, category]);

  // Dual trigger: IntersectionObserver + scroll position fallback
  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel) return;
    if (loading || loadingMore || !hasMore || loadMoreError) return;
    if (query && filter === "channels") return;

    const checkPosition = () => {
      const rect = sentinel.getBoundingClientRect();
      if (rect.top <= window.innerHeight + 800) {
        loadMore();
      }
    };

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          loadMore();
        }
      },
      { rootMargin: "800px 0px" }
    );

    observer.observe(sentinel);
    window.addEventListener("scroll", checkPosition, { passive: true });
    window.addEventListener("resize", checkPosition, { passive: true });

    // Immediately check in case the sentinel is already near the viewport
    checkPosition();

    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", checkPosition);
      window.removeEventListener("resize", checkPosition);
    };
  }, [loading, loadingMore, hasMore, loadMoreError, query, filter, loadMore]);

  const showChannelCard =
    Boolean(channel) && filter !== "videos" && filter !== "short";

  const visibleVideos = useMemo(() => {
    if (!query) return videos;
    if (filter === "channels") return [];
    if (filter === "short") {
      return videos.filter(
        (v) => !v.isLive && v.durationSec > 0 && v.durationSec <= 240
      );
    }
    return videos;
  }, [query, filter, videos]);

  const canPaginate = !(query && filter === "channels");

  return (
    <div className="space-y-5">
      {/* Category chips (Home) or Filter chips (Search) */}
      <div className="no-scrollbar flex items-center gap-2 overflow-x-auto px-3 sm:px-0">
        {query ? (
          <>
            {SEARCH_FILTERS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setFilter(opt.id)}
                className={`shrink-0 rounded-lg px-3.5 py-1.5 text-xs font-medium transition ${
                  filter === opt.id
                    ? "bg-white text-black"
                    : "bg-zinc-800 text-zinc-200 hover:bg-zinc-700"
                }`}
              >
                {opt.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => {
                setFilter("all");
                router.push("/");
              }}
              className="ml-auto shrink-0 rounded-lg border border-zinc-700 px-3 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800"
            >
              Clear search
            </button>
          </>
        ) : (
          <>
            {CATEGORIES.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setCategory(cat.id)}
                className={`shrink-0 rounded-lg px-3.5 py-1.5 text-xs font-medium transition ${
                  category === cat.id
                    ? "bg-white text-black"
                    : "bg-zinc-800 text-zinc-200 hover:bg-zinc-700"
                }`}
              >
                {cat.label}
              </button>
            ))}
            <button
              type="button"
              onClick={loadFeed}
              className="ml-auto shrink-0 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
            >
              ↻ Refresh mix
            </button>
          </>
        )}
      </div>

      {/* Error */}
      {error && (
        <div className="mx-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-900/70 bg-red-950/40 p-4 text-sm text-red-200 sm:mx-0">
          <span>{error}</span>
          <button
            type="button"
            onClick={loadFeed}
            className="rounded-full bg-white px-3.5 py-1 text-xs font-semibold text-black"
          >
            Retry
          </button>
        </div>
      )}

      {/* Channel highlight on search */}
      {!loading && showChannelCard && channel && (
        <ChannelCard channel={channel} videos={channelVideos} />
      )}

      {/* Loading skeletons */}
      {loading && (
        <div className="grid grid-cols-1 gap-x-4 gap-y-7 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="animate-pulse space-y-2.5">
              <div className="aspect-video bg-zinc-800 sm:rounded-xl" />
              <div className="flex gap-3 px-3 sm:px-0">
                <div className="h-9 w-9 shrink-0 rounded-full bg-zinc-800" />
                <div className="flex-1 space-y-2">
                  <div className="h-4 w-4/5 rounded bg-zinc-800" />
                  <div className="h-3 w-1/2 rounded bg-zinc-800" />
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Empty state */}
      {!loading &&
        !error &&
        visibleVideos.length === 0 &&
        !(showChannelCard && channel) && (
          <p className="mx-3 rounded-xl border border-zinc-800 bg-zinc-900/50 p-8 text-center text-sm text-zinc-400 sm:mx-0">
            No matching results found. Try a different filter or search term.
          </p>
        )}

      {/* Results: YouTube-style list on desktop search, grid on Home */}
      {!loading &&
        visibleVideos.length > 0 &&
        (query ? (
          <div className="flex flex-col gap-5 sm:gap-4">
            {visibleVideos.map((video) => (
              <VideoCard key={video.id} video={video} layout="row" />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-x-4 gap-y-7 sm:grid-cols-2 lg:grid-cols-3">
            {visibleVideos.map((video) => (
              <VideoCard key={video.id} video={video} />
            ))}
          </div>
        ))}

      {/* Infinite scroll sentinel & manual fallback */}
      {!loading && canPaginate && videos.length > 0 && (
        <div className="flex flex-col items-center gap-3 py-6">
          <div ref={sentinelRef} className="h-4 w-full" aria-hidden="true" />

          {loadingMore && (
            <div className="flex items-center gap-2 text-xs text-zinc-400">
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-zinc-600 border-t-white" />
              <span>Loading more videos… ({visibleVideos.length} loaded)</span>
            </div>
          )}

          {!loadingMore && hasMore && !loadMoreError && (
            <button
              type="button"
              onClick={loadMore}
              className="rounded-full border border-zinc-700 bg-zinc-900 px-4 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-zinc-800"
            >
              Load more videos ({visibleVideos.length} loaded)
            </button>
          )}

          {loadMoreError && (
            <div className="flex flex-wrap items-center justify-center gap-3 rounded-xl border border-zinc-800 bg-zinc-900/80 px-4 py-2.5 text-xs text-zinc-300">
              <span>{loadMoreError}</span>
              <button
                type="button"
                onClick={loadMore}
                className="rounded-full bg-white px-3 py-1 text-xs font-semibold text-black"
              >
                Retry
              </button>
            </div>
          )}

          {!hasMore && !loadingMore && !loadMoreError && (
            <p className="text-xs text-zinc-500">
              You&apos;ve reached the end ({visibleVideos.length} videos loaded).
            </p>
          )}
        </div>
      )}
    </div>
  );
}
