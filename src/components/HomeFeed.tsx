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
  getSearchHistory,
  getWeightedSearchTopics,
  recordSearchHistory,
  updateSearchHistoryThumbnail,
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

interface CachedHomeFeed {
  expiresAt: number;
  historySig: string;
  videos: YouTubeVideo[];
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
const PERSONAL_PER_CYCLE = 2;
const TOPIC_CACHE_TTL_MS = 30 * 60 * 1000;
const HOME_CACHE_KEY = "santube_home_feed_cache_v1";
const HOME_CACHE_TTL_MS = 5 * 60 * 1000;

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
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedTopicPage;
    if (
      !parsed ||
      typeof parsed.expiresAt !== "number" ||
      Date.now() > parsed.expiresAt
    ) {
      window.localStorage.removeItem(key);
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
    window.localStorage.setItem(key, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors
  }
}

function readHomeCache(historySig: string): YouTubeVideo[] | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(HOME_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedHomeFeed;
    if (
      !parsed ||
      typeof parsed.expiresAt !== "number" ||
      Date.now() > parsed.expiresAt ||
      parsed.historySig !== historySig ||
      !Array.isArray(parsed.videos) ||
      parsed.videos.length === 0
    ) {
      return null;
    }
    return parsed.videos;
  } catch {
    return null;
  }
}

function writeHomeCache(historySig: string, videos: YouTubeVideo[]) {
  if (typeof window === "undefined" || videos.length === 0) return;
  try {
    const payload: CachedHomeFeed = {
      expiresAt: Date.now() + HOME_CACHE_TTL_MS,
      historySig,
      videos: videos.slice(0, HOME_BATCH_SIZE),
    };
    window.localStorage.setItem(HOME_CACHE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors
  }
}

function clearHomeAndStaleTopicCache() {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(HOME_CACHE_KEY);
    const active = new Set(
      getSearchHistory().map((item) => item.query.trim().toLowerCase())
    );
    const toRemove: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (!key || !key.startsWith(TOPIC_CACHE_PREFIX)) continue;
      const rest = key.slice(TOPIC_CACHE_PREFIX.length);
      const topicName = rest.split(":")[0];
      if (!active.has(topicName)) {
        toRemove.push(key);
      }
    }
    for (const key of toRemove) {
      window.localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage errors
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
    for (
      let i = 0;
      i < PERSONAL_PER_CYCLE && p < personal.length && result.length < target;
      i++
    ) {
      result.push(personal[p++]);
    }
    if (g < general.length && result.length < target) {
      result.push(general[g++]);
    }
  }

  return result;
}

function getHistorySignature(): string {
  return getSearchHistory()
    .map((item) => item.query.toLowerCase())
    .sort()
    .join("|");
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
  const [historyVersion, setHistoryVersion] = useState(0);

  const requestIdRef = useRef(0);
  const loadingMoreRef = useRef(false);
  const videoIdsRef = useRef(new Set<string>());
  const homeEmptyStreakRef = useRef(0);
  const homePageRef = useRef(1);
  const topicStatesRef = useRef<TopicState[]>([]);
  const generalBufferRef = useRef<YouTubeVideo[]>([]);
  const lastRecordedQueryRef = useRef("");
  const lastHistorySigRef = useRef("");
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  const serverOrder =
    filter === "date"
      ? "date"
      : filter === "viewCount"
      ? "viewCount"
      : "relevance";

  // Reset filters and scroll to top when returning Home via the logo
  useEffect(() => {
    if (!refreshToken) return;
    setFilter("all");
    setCategory("0");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, [refreshToken]);

  // Silently re-mix Home if the user deletes/clears history from the search overlay
  useEffect(() => {
    lastHistorySigRef.current = getHistorySignature();

    const handleHistoryChange = () => {
      const nextSig = getHistorySignature();
      const prevSig = lastHistorySigRef.current;
      lastHistorySigRef.current = nextSig;
      if (prevSig !== nextSig) {
        clearHomeAndStaleTopicCache();
        if (!query && category === "0") {
          setHistoryVersion((v) => v + 1);
        }
      }
    };

    window.addEventListener(SEARCH_HISTORY_EVENT, handleHistoryChange);
    window.addEventListener("storage", handleHistoryChange);
    return () => {
      window.removeEventListener(SEARCH_HISTORY_EVENT, handleHistoryChange);
      window.removeEventListener("storage", handleHistoryChange);
    };
  }, [query, category]);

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
        const tokenParam = token
          ? `&pageToken=${encodeURIComponent(token)}`
          : "";
        const res = await fetch(
          `/api/search?q=${encodeURIComponent(state.query)}&order=relevance${tokenParam}`
        );
        if (!res.ok) {
          state.exhausted = true;
          return;
        }
        const data = await res.json();
        incoming = Array.isArray(data.videos) ? data.videos : [];
        nextToken =
          typeof data.nextPageToken === "string" &&
          data.nextPageToken.length > 0
            ? data.nextPageToken
            : null;
        writeTopicCache(state.query, token, incoming, nextToken);
      }

      const existingInBuffer = new Set(state.buffer.map((v) => v.id));
      const fresh = incoming.filter(
        (v) =>
          v?.id && !videoIdsRef.current.has(v.id) && !existingInBuffer.has(v.id)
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

      for (const state of states) {
        const share = Math.max(1, Math.round(targetPersonalCount * state.weight));
        let taken = 0;
        while (
          taken < share &&
          state.buffer.length > 0 &&
          picked.length < targetPersonalCount
        ) {
          const candidate = state.buffer.shift();
          if (
            candidate?.id &&
            !videoIdsRef.current.has(candidate.id) &&
            !pickedIds.has(candidate.id)
          ) {
            pickedIds.add(candidate.id);
            picked.push(candidate);
            taken += 1;
          }
        }
      }

      for (const state of states) {
        while (state.buffer.length > 0 && picked.length < targetPersonalCount) {
          const candidate = state.buffer.shift();
          if (
            candidate?.id &&
            !videoIdsRef.current.has(candidate.id) &&
            !pickedIds.has(candidate.id)
          ) {
            pickedIds.add(candidate.id);
            picked.push(candidate);
          }
        }
      }

      return shuffleVideos(picked);
    },
    [fetchTopicOnce]
  );

  const loadFeed = useCallback(
    async (forceFresh = false) => {
      requestIdRef.current += 1;
      const reqId = requestIdRef.current;

      loadingMoreRef.current = false;
      homeEmptyStreakRef.current = 0;
      homePageRef.current = 1;
      videoIdsRef.current = new Set();
      topicStatesRef.current = [];
      generalBufferRef.current = [];

      setError(null);
      setLoadMoreError(null);
      setLoadingMore(false);
      setNextPageToken(null);

      // Instant Home paint from recent localStorage cache (zero skeleton flash)
      if (!query && category === "0" && !forceFresh) {
        const currentSig = getHistorySignature();
        const cachedVideos = readHomeCache(currentSig);
        if (cachedVideos) {
          const topics = getWeightedSearchTopics(2);
          topicStatesRef.current = topics.map((t) => ({
            query: t.query,
            weight: t.weight,
            buffer: [],
            nextPageToken: null,
            exhausted: false,
          }));
          videoIdsRef.current = new Set(cachedVideos.map((v) => v.id));
          setChannel(null);
          setChannelVideos([]);
          setVideos(cachedVideos);
          setHasMore(cachedVideos.length < MAX_HOME_VIDEOS);
          setLoading(false);
          return;
        }
      }

      setLoading(true);
      setHasMore(false);

      try {
        if (query) {
          const res = await fetch(
            `/api/search?q=${encodeURIComponent(query)}&order=${encodeURIComponent(serverOrder)}`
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

          if (unique[0]?.thumbnailUrl) {
            updateSearchHistoryThumbnail(query, unique[0].thumbnailUrl);
          }

          const token =
            typeof data.nextPageToken === "string" &&
            data.nextPageToken.length > 0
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

          const freshQuery = forceFresh ? `&ts=${Date.now()}` : "";
          const homePromise = fetch(
            `/api/home?category=${encodeURIComponent(category)}&page=1${freshQuery}`
          ).then(async (res) => {
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || "Could not load videos.");
            return Array.isArray(data.videos)
              ? (data.videos as YouTubeVideo[])
              : [];
          });

          const personalTarget = topics.length > 0 ? 20 : 0;
          const [generalIncoming, personalPicked] = await Promise.all([
            homePromise,
            topics.length > 0
              ? drawPersonalizedBatch(personalTarget)
              : Promise.resolve([]),
          ]);

          if (reqId !== requestIdRef.current) return;

          const generalTarget =
            personalPicked.length > 0
              ? HOME_BATCH_SIZE - personalPicked.length
              : HOME_BATCH_SIZE;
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

          if (category === "0") {
            writeHomeCache(getHistorySignature(), unique);
          }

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
    },
    [query, category, serverOrder, drawPersonalizedBatch]
  );

  useEffect(() => {
    loadFeed(false);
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
          )}&pageToken=${encodeURIComponent(nextPageToken || "")}`
        );
        const data = await res.json();
        if (reqId !== requestIdRef.current) return;
        if (!res.ok)
          throw new Error(data.error || "Could not load more videos.");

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
            `/api/home?category=${encodeURIComponent(category)}&page=${homePageRef.current}`
          ).then(async (res) => {
            const data = await res.json();
            if (!res.ok)
              throw new Error(data.error || "Could not load more videos.");
            const incoming = Array.isArray(data.videos)
              ? (data.videos as YouTubeVideo[])
              : [];
            const combined = [
              ...generalBufferRef.current,
              ...shuffleVideos(incoming),
            ];
            const slice = combined.slice(0, generalNeeded);
            generalBufferRef.current = combined.slice(generalNeeded);
            return slice;
          });
        }

        const [generalSlice, personalSlice] = await Promise.all([
          generalPromise,
          hasTopics
            ? drawPersonalizedBatch(personalTarget)
            : Promise.resolve([]),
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
  }, [
    loading,
    hasMore,
    query,
    nextPageToken,
    serverOrder,
    category,
    drawPersonalizedBatch,
  ]);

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
    <div className="space-y-4 sm:space-y-5">
      {/* Category chips (Home) or Filter chips (Search) */}
      <div className="no-scrollbar flex items-center gap-2 overflow-x-auto overscroll-x-contain px-3 pb-0.5 sm:px-0">
        {query ? (
          <>
            {SEARCH_FILTERS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setFilter(opt.id)}
                className={`min-h-[34px] shrink-0 touch-manipulation rounded-lg px-3.5 py-1.5 text-xs font-medium transition active:scale-95 ${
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
              className="ml-auto min-h-[34px] shrink-0 touch-manipulation rounded-lg border border-zinc-700 px-3 py-1.5 text-xs text-zinc-300 transition active:scale-95 hover:bg-zinc-800"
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
                onClick={() => {
                  setCategory(cat.id);
                  if (window.scrollY > 240) {
                    window.scrollTo({ top: 0, behavior: "smooth" });
                  }
                }}
                className={`min-h-[34px] shrink-0 touch-manipulation rounded-lg px-3.5 py-1.5 text-xs font-medium transition active:scale-95 ${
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
              onClick={() => loadFeed(true)}
              className="ml-auto min-h-[34px] shrink-0 touch-manipulation rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 transition active:scale-95 hover:bg-zinc-800"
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
            onClick={() => loadFeed(true)}
            className="min-h-[36px] touch-manipulation rounded-full bg-white px-4 py-1.5 text-xs font-semibold text-black transition active:scale-95"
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
        <div className="grid grid-cols-1 gap-x-4 gap-y-6 sm:grid-cols-2 sm:gap-y-7 lg:grid-cols-3">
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
          <div className="grid grid-cols-1 gap-x-4 gap-y-6 sm:grid-cols-2 sm:gap-y-7 lg:grid-cols-3">
            {visibleVideos.map((video) => (
              <VideoCard key={video.id} video={video} />
            ))}
          </div>
        ))}

      {/* Infinite scroll sentinel & manual fallback */}
      {!loading && canPaginate && videos.length > 0 && (
        <div className="flex flex-col items-center gap-3 py-6 pb-10">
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
              className="min-h-[38px] touch-manipulation rounded-full border border-zinc-700 bg-zinc-900 px-5 py-2 text-xs font-medium text-zinc-200 transition active:scale-95 hover:bg-zinc-800"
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
                className="min-h-[34px] touch-manipulation rounded-full bg-white px-3.5 py-1 text-xs font-semibold text-black transition active:scale-95"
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
