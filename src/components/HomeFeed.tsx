"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  CATEGORIES,
  type YouTubeChannel,
  type YouTubeVideo,
} from "@/lib/youtube";
import {
  SEARCH_HISTORY_EVENT,
  TOPIC_CACHE_PREFIX,
  clearSearchHistory,
  getSearchHistory,
  getWeightedSearchTopics,
  recordSearchHistory,
  removeSearchHistoryItem,
  type SearchHistoryItem,
} from "@/lib/search-history";
import { ChannelCard } from "./ChannelCard";
import { VideoCard } from "./VideoCard";

type SearchFilter =
  | "all"
  | "videos"
  | "channels"
  | "date"
  | "viewCount"
  | "short";

interface TopicState {
  query: string;
  weight: number;
  buffer: YouTubeVideo[];
  nextPageToken: string | null;
  exhausted: boolean;
}

interface CachedTopicPage {
  expiresAt: number;
  videos: YouTubeVideo[];
  nextPageToken: string | null;
}

const SEARCH_FILTERS: { id: SearchFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "videos", label: "Videos" },
  { id: "channels", label: "Channels" },
  { id: "date", label: "Newest" },
  { id: "viewCount", label: "Most viewed" },
  { id: "short", label: "Under 4 min" },
];

const MAX_HOME_VIDEOS = 600;
const HOME_BATCH_SIZE = 30;
const PERSONAL_PER_CYCLE = 2; // 2 personalized : 1 general (~67% history / ~33% discovery)
const TOPIC_CACHE_TTL_MS = 15 * 60 * 1000;

function shuffleVideos(arr: YouTubeVideo[]): YouTubeVideo[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

function readTopicCache(query: string, pageToken: string): CachedTopicPage | null {
  if (typeof window === "undefined") return null;
  const key = `${TOPIC_CACHE_PREFIX}${query.trim().toLowerCase()}:${pageToken || "first"}`;
  try {
    const raw = window.sessionStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedTopicPage;
    if (!parsed || typeof parsed.expiresAt !== "number" || Date.now() > parsed.expiresAt) {
      window.sessionStorage.removeItem(key);
      return null;
    }
    if (!Array.isArray(parsed.videos)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeTopicCache(
  query: string,
  pageToken: string,
  videos: YouTubeVideo[],
  nextPageToken: string | null
) {
  if (typeof window === "undefined") return;
  const key = `${TOPIC_CACHE_PREFIX}${query.trim().toLowerCase()}:${pageToken || "first"}`;
  try {
    const payload: CachedTopicPage = {
      expiresAt: Date.now() + TOPIC_CACHE_TTL_MS,
      videos,
      nextPageToken,
    };
    window.sessionStorage.setItem(key, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors
  }
}

function interleaveFeeds(
  personal: YouTubeVideo[],
  general: YouTubeVideo[],
  target: number
): YouTubeVideo[] {
  const result: YouTubeVideo[] = [];
  let p = 0;
  let g = 0;

  while (result.length < target && (p < personal.length || g < general.length)) {
    for (let i = 0; i < PERSONAL_PER_CYCLE && p < personal.length && result.length < target; i++) {
      result.push(personal[p++]);
    }
    if (g < general.length && result.length < target) {
      result.push(general[g++]);
    }
  }

  return result;
}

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
  const [history, setHistory] = useState<SearchHistoryItem[]>([]);
  const [historyVersion, setHistoryVersion] = useState(0);
  const [isPersonalized, setIsPersonalized] = useState(false);

  const requestIdRef = useRef(0);
  const loadingMoreRef = useRef(false);
  const videoIdsRef = useRef(new Set<string>());
  const homeEmptyStreakRef = useRef(0);
  const homePageRef = useRef(1);
  const topicStatesRef = useRef<TopicState[]>([]);
  const generalBufferRef = useRef<YouTubeVideo[]>([]);
  const lastRecordedQueryRef = useRef("");
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  const serverOrder =
    filter === "date"
      ? "date"
      : filter === "viewCount"
      ? "viewCount"
      : "relevance";

  // Keep search history list synced across components and tabs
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

  // Record each new search query once (not on filter changes or pagination)
  useEffect(() => {
    if (!query) {
      lastRecordedQueryRef.current = "";
      return;
    }
    const normalized = query.toLowerCase();
    if (lastRecordedQueryRef.current === normalized) return;
    lastRecordedQueryRef.current = normalized;
    recordSearchHistory(query);
  }, [query]);

  const fetchTopicOnce = useCallback(async (state: TopicState) => {
    if (state.exhausted) return;
    const token = state.nextPageToken || "";

    try {
      let incoming: YouTubeVideo[] = [];
      let nextToken: string | null = null;

      const cached = readTopicCache(state.query, token);
      if (cached) {
        incoming = cached.videos;
        nextToken = cached.nextPageToken;
      } else {
        const tokenParam = token ? `&pageToken=${encodeURIComponent(token)}` : "";
        const res = await fetch(
          `/api/search?q=${encodeURIComponent(state.query)}&order=relevance${tokenParam}`,
          { cache: "no-store" }
        );
        if (!res.ok) {
          state.exhausted = true;
          return;
        }
        const data = await res.json();
        incoming = Array.isArray(data.videos) ? data.videos : [];
        nextToken =
          typeof data.nextPageToken === "string" && data.nextPageToken.length > 0
            ? data.nextPageToken
            : null;
        writeTopicCache(state.query, token, incoming, nextToken);
      }

      const existingInBuffer = new Set(state.buffer.map((v) => v.id));
      const fresh = incoming.filter(
        (v) => v?.id && !videoIdsRef.current.has(v.id) && !existingInBuffer.has(v.id)
      );
      state.buffer.push(...shuffleVideos(fresh));

      if (!nextToken || nextToken === state.nextPageToken) {
        state.exhausted = true;
        state.nextPageToken = null;
      } else {
        state.nextPageToken = nextToken;
      }
    } catch {
      state.exhausted = true;
    }
  }, []);

  const drawPersonalizedBatch = useCallback(
    async (targetPersonalCount: number): Promise<YouTubeVideo[]> => {
      const states = topicStatesRef.current;
      if (states.length === 0) return [];

      // Only hit /api/search when a topic's local buffer runs low
      await Promise.all(
        states.map((state) => {
          const share = Math.max(4, Math.ceil(targetPersonalCount * state.weight));
          if (state.buffer.length < share && !state.exhausted) {
            return fetchTopicOnce(state);
          }
          return Promise.resolve();
        })
      );

      const picked: YouTubeVideo[] = [];
      const pickedIds = new Set<string>();

      // First pass: weighted share per topic
      for (const state of states) {
        const share = Math.max(1, Math.round(targetPersonalCount * state.weight));
        let taken = 0;
        while (taken < share && state.buffer.length > 0 && picked.length < targetPersonalCount) {
          const candidate = state.buffer.shift();
          if (candidate?.id && !videoIdsRef.current.has(candidate.id) && !pickedIds.has(candidate.id)) {
            pickedIds.add(candidate.id);
            picked.push(candidate);
            taken += 1;
          }
        }
      }

      // Second pass: top up from whichever topic still has videos buffered
      for (const state of states) {
        while (state.buffer.length > 0 && picked.length < targetPersonalCount) {
          const candidate = state.buffer.shift();
          if (candidate?.id && !videoIdsRef.current.has(candidate.id) && !pickedIds.has(candidate.id)) {
            pickedIds.add(candidate.id);
            picked.push(candidate);
          }
        }
      }

      return shuffleVideos(picked);
    },
    [fetchTopicOnce]
  );

  const loadFeed = useCallback(async () => {
    requestIdRef.current += 1;
    const reqId = requestIdRef.current;

    loadingMoreRef.current = false;
    homeEmptyStreakRef.current = 0;
    homePageRef.current = 1;
    videoIdsRef.current = new Set();
    topicStatesRef.current = [];
    generalBufferRef.current = [];

    setLoading(true);
    setLoadingMore(false);
    setError(null);
    setLoadMoreError(null);
    setNextPageToken(null);
    setHasMore(false);
    setIsPersonalized(false);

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

        // Personalize only on the "All" Home tab when search history exists
        const topics = category === "0" ? getWeightedSearchTopics(2) : [];
        if (topics.length > 0) {
          topicStatesRef.current = topics.map((t) => ({
            query: t.query,
            weight: t.weight,
            buffer: [],
            nextPageToken: null,
            exhausted: false,
          }));
        }

        const homePromise = fetch(
          `/api/home?category=${encodeURIComponent(category)}&page=1&ts=${Date.now()}`,
          { cache: "no-store" }
        ).then(async (res) => {
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || "Could not load videos.");
          return Array.isArray(data.videos) ? (data.videos as YouTubeVideo[]) : [];
        });

        const personalTarget = topics.length > 0 ? 20 : 0;
        const [generalIncoming, personalPicked] = await Promise.all([
          homePromise,
          topics.length > 0 ? drawPersonalizedBatch(personalTarget) : Promise.resolve([]),
        ]);

        if (reqId !== requestIdRef.current) return;

        const generalTarget = personalPicked.length > 0 ? HOME_BATCH_SIZE - personalPicked.length : HOME_BATCH_SIZE;
        const generalShuffled = shuffleVideos(generalIncoming);
        const personalIds = new Set(personalPicked.map((v) => v.id));
        const generalClean = generalShuffled.filter(
          (v) => v?.id && !personalIds.has(v.id)
        );

        const generalUsed = generalClean.slice(0, generalTarget);
        generalBufferRef.current = generalClean.slice(generalTarget);

        const mixed =
          personalPicked.length > 0
            ? interleaveFeeds(personalPicked, generalUsed, HOME_BATCH_SIZE)
            : generalClean;

        const seen = new Set<string>();
        const unique: YouTubeVideo[] = [];
        for (const v of mixed) {
          if (v?.id && !seen.has(v.id)) {
            seen.add(v.id);
            unique.push(v);
          }
        }
        videoIdsRef.current = seen;

        setIsPersonalized(personalPicked.length > 0);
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
  }, [query, category, serverOrder, drawPersonalizedBatch]);

  useEffect(() => {
    loadFeed();
  }, [loadFeed, refreshToken, historyVersion]);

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
        const hasTopics = topicStatesRef.current.length > 0;
        const personalTarget = hasTopics ? 20 : 0;
        const generalNeeded = hasTopics ? 10 : 24;

        let generalPromise: Promise<YouTubeVideo[]>;
        if (generalBufferRef.current.length >= generalNeeded) {
          const fromBuffer = generalBufferRef.current.splice(0, generalNeeded);
          generalPromise = Promise.resolve(fromBuffer);
        } else {
          homePageRef.current += 1;
          generalPromise = fetch(
            `/api/home?category=${encodeURIComponent(category)}&page=${homePageRef.current}&ts=${Date.now()}`,
            { cache: "no-store" }
          ).then(async (res) => {
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || "Could not load more videos.");
            const incoming = Array.isArray(data.videos) ? (data.videos as YouTubeVideo[]) : [];
            const combined = [...generalBufferRef.current, ...shuffleVideos(incoming)];
            const slice = combined.slice(0, generalNeeded);
            generalBufferRef.current = combined.slice(generalNeeded);
            return slice;
          });
        }

        const [generalSlice, personalSlice] = await Promise.all([
          generalPromise,
          hasTopics ? drawPersonalizedBatch(personalTarget) : Promise.resolve([]),
        ]);

        if (reqId !== requestIdRef.current) return;

        const batch =
          personalSlice.length > 0
            ? interleaveFeeds(personalSlice, generalSlice, HOME_BATCH_SIZE)
            : generalSlice;

        const fresh: YouTubeVideo[] = [];
        for (const v of batch) {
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
  }, [loading, hasMore, query, nextPageToken, serverOrder, category, drawPersonalizedBatch]);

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
    checkPosition();

    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", checkPosition);
      window.removeEventListener("resize", checkPosition);
    };
  }, [loading, loadingMore, hasMore, loadMoreError, query, filter, loadMore]);

  function handleDeleteHistory(itemQuery: string) {
    removeSearchHistoryItem(itemQuery);
    if (!query && category === "0") {
      setHistoryVersion((v) => v + 1);
    }
  }

  function handleClearHistory() {
    clearSearchHistory();
    if (!query && category === "0") {
      setHistoryVersion((v) => v + 1);
    }
  }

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
    <div className="space-y-4">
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

      {/* Compact search history strip on Home (click to search, × to delete) */}
      {!query && history.length > 0 && (
        <div className="no-scrollbar flex items-center gap-2 overflow-x-auto px-3 text-xs sm:px-0">
          <span className="shrink-0 text-[11px] text-zinc-400">
            {isPersonalized && category === "0"
              ? "Recent searches (shaping Home):"
              : "Recent searches:"}
          </span>
          {history.slice(0, 10).map((item) => (
            <div
              key={item.query.toLowerCase()}
              className="flex shrink-0 items-center rounded-full border border-zinc-800 bg-zinc-900/90 pl-3 pr-1.5 py-1 text-zinc-200 transition hover:border-zinc-700"
            >
              <button
                type="button"
                onClick={() =>
                  router.push(`/?q=${encodeURIComponent(item.query)}`)
                }
                className="max-w-[160px] truncate pr-1.5 text-[11px] font-medium hover:text-white"
                title={`Search "${item.query}" (${item.count}x)`}
              >
                {item.query}
              </button>
              <button
                type="button"
                onClick={() => handleDeleteHistory(item.query)}
                aria-label={`Delete "${item.query}" from search history`}
                title={`Delete "${item.query}"`}
                className="flex h-4 w-4 items-center justify-center rounded-full text-zinc-400 transition hover:bg-zinc-700 hover:text-white"
              >
                ×
              </button>
            </div>
          ))}
          <button
            type="button"
            onClick={handleClearHistory}
            className="ml-1 shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium text-zinc-400 transition hover:bg-zinc-800 hover:text-red-300"
          >
            Clear all
          </button>
        </div>
      )}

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
