"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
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
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const serverOrder =
    filter === "date" ? "date" : filter === "viewCount" ? "viewCount" : "relevance";

  const loadFeed = useCallback(async () => {
    setLoading(true);
    setError(null);

    try {
      if (query) {
        const res = await fetch(
          `/api/search?q=${encodeURIComponent(query)}&order=${encodeURIComponent(serverOrder)}`
        );
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Search failed.");
        setChannel(data.channel || null);
        setChannelVideos(data.channelVideos || []);
        setVideos(data.videos || []);
      } else {
        setChannel(null);
        setChannelVideos([]);
        const res = await fetch(
          `/api/home?category=${encodeURIComponent(category)}&ts=${Date.now()}`,
          { cache: "no-store" }
        );
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Could not load videos.");
        setVideos(data.videos || []);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
      setVideos([]);
      setChannel(null);
      setChannelVideos([]);
    } finally {
      setLoading(false);
    }
  }, [query, category, serverOrder]);

  useEffect(() => {
    loadFeed();
  }, [loadFeed, refreshToken]);

  const showChannelCard =
    Boolean(channel) &&
    filter !== "videos" &&
    filter !== "short";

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
      {!loading && visibleVideos.length > 0 &&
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
    </div>
  );
}
