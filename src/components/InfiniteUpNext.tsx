"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { YouTubeVideo } from "@/lib/youtube";
import { VideoCard } from "./VideoCard";

interface InfiniteUpNextProps {
  videoId: string;
  videoTitle: string;
  channelTitle: string;
  initialVideos: YouTubeVideo[];
}

const MAX_SEED_POOL = 120;
const TRIGGER_MARGIN_PX = 900;

export function InfiniteUpNext({
  videoId,
  videoTitle,
  channelTitle,
  initialVideos,
}: InfiniteUpNextProps) {
  const [videos, setVideos] = useState<YouTubeVideo[]>(initialVideos);
  const [loading, setLoading] = useState(false);

  const seenIdsRef = useRef<Set<string>>(
    new Set([videoId, ...initialVideos.map((v) => v.id)])
  );
  const poolRef = useRef<YouTubeVideo[]>([...initialVideos]);
  const seedCursorRef = useRef(0);
  const discoveryIndexRef = useRef(0);
  const pageRef = useRef(1);
  const loadingRef = useRef(false);
  const cooldownUntilRef = useRef(0);
  const failStreakRef = useRef(0);
  const retryTimerRef = useRef<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const mountedRef = useRef(true);

  const isSentinelNear = useCallback(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel) return false;
    const rect = sentinel.getBoundingClientRect();
    return rect.top <= window.innerHeight + TRIGGER_MARGIN_PX;
  }, []);

  const clearRetryTimer = useCallback(() => {
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
  }, []);

  const loadMore = useCallback(async () => {
    if (!mountedRef.current || loadingRef.current) return;
    if (Date.now() < cooldownUntilRef.current) return;

    clearRetryTimer();
    loadingRef.current = true;
    setLoading(true);

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const scheduleBackgroundRetry = () => {
      failStreakRef.current += 1;
      const delayMs = Math.min(
        8000,
        Math.round(900 * Math.pow(1.6, failStreakRef.current - 1))
      );
      cooldownUntilRef.current = Date.now() + delayMs;
      clearRetryTimer();
      retryTimerRef.current = window.setTimeout(() => {
        retryTimerRef.current = null;
        if (!mountedRef.current) return;
        cooldownUntilRef.current = 0;
        if (isSentinelNear()) {
          loadMore();
        }
      }, delayMs);
    };

    try {
      const nextPage = pageRef.current + 1;
      pageRef.current = nextPage;

      const pool = poolRef.current;
      const seedVideo =
        pool.length > 0 ? pool[seedCursorRef.current % pool.length] : null;
      if (seedVideo) {
        seedCursorRef.current += 1;
      }

      const useSeedQuery =
        Boolean(seedVideo) && nextPage >= 3 && nextPage % 2 === 1;
      const queryTitle =
        useSeedQuery && seedVideo ? seedVideo.title : videoTitle;
      const queryChannel =
        useSeedQuery && seedVideo ? seedVideo.channelTitle : channelTitle;

      const res = await fetch("/api/related", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          v: videoId,
          seed: seedVideo?.id || "",
          title: queryTitle,
          channel: queryChannel,
          page: nextPage,
          discoveryIndex: discoveryIndexRef.current,
          exclude: Array.from(seenIdsRef.current).slice(-500),
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }

      const data = await res.json();
      if (
        typeof data?.nextDiscoveryIndex === "number" &&
        Number.isFinite(data.nextDiscoveryIndex)
      ) {
        discoveryIndexRef.current = Math.max(
          discoveryIndexRef.current,
          Math.floor(data.nextDiscoveryIndex)
        );
      }

      const incoming: YouTubeVideo[] = Array.isArray(data?.videos)
        ? data.videos
        : [];

      const fresh: YouTubeVideo[] = [];
      for (const item of incoming) {
        if (!item || !item.id || seenIdsRef.current.has(item.id)) continue;
        seenIdsRef.current.add(item.id);
        fresh.push(item);
      }

      if (fresh.length > 0) {
        failStreakRef.current = 0;
        cooldownUntilRef.current = 0;
        poolRef.current = [...poolRef.current, ...fresh].slice(-MAX_SEED_POOL);
        setVideos((prev) => [...prev, ...fresh]);
      } else {
        discoveryIndexRef.current += 2;
        scheduleBackgroundRetry();
      }
    } catch (err) {
      if ((err as { name?: string })?.name === "AbortError") return;
      discoveryIndexRef.current += 1;
      scheduleBackgroundRetry();
    } finally {
      if (abortRef.current === controller) {
        loadingRef.current = false;
        if (mountedRef.current) {
          setLoading(false);
        }
      }
    }
  }, [videoId, videoTitle, channelTitle, clearRetryTimer, isSentinelNear]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearRetryTimer();
      abortRef.current?.abort();
      loadingRef.current = false;
    };
  }, [clearRetryTimer]);

  // Continuous infinite scroll via IntersectionObserver + passive scroll fallback
  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          loadMore();
        }
      },
      { rootMargin: `${TRIGGER_MARGIN_PX}px 0px` }
    );
    observer.observe(sentinel);

    const onScrollOrResize = () => {
      if (isSentinelNear()) {
        loadMore();
      }
    };
    const onOnline = () => {
      failStreakRef.current = 0;
      cooldownUntilRef.current = 0;
      if (isSentinelNear()) {
        loadMore();
      }
    };

    window.addEventListener("scroll", onScrollOrResize, { passive: true });
    window.addEventListener("resize", onScrollOrResize, { passive: true });
    window.addEventListener("online", onOnline);

    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", onScrollOrResize);
      window.removeEventListener("resize", onScrollOrResize);
      window.removeEventListener("online", onOnline);
    };
  }, [loadMore, isSentinelNear]);

  // Auto-fill if the sentinel stays close after a batch renders (or initial list is short)
  useEffect(() => {
    if (loading) return;
    const rafId = window.requestAnimationFrame(() => {
      if (isSentinelNear()) {
        loadMore();
      }
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [videos.length, loading, isSentinelNear, loadMore]);

  return (
    <aside className="space-y-4 px-3 sm:px-0">
      <h2 className="text-sm font-bold text-white">Up next</h2>

      <div className="grid grid-cols-1 gap-5">
        {videos.map((rel) => (
          <VideoCard key={rel.id} video={rel} />
        ))}

        {loading &&
          Array.from({ length: 2 }).map((_, i) => (
            <div key={`sk-${i}`} className="animate-pulse space-y-2.5">
              <div className="aspect-video rounded-xl bg-zinc-800" />
              <div className="flex gap-3">
                <div className="h-9 w-9 shrink-0 rounded-full bg-zinc-800" />
                <div className="flex-1 space-y-2">
                  <div className="h-4 w-4/5 rounded bg-zinc-800" />
                  <div className="h-3 w-1/2 rounded bg-zinc-800" />
                </div>
              </div>
            </div>
          ))}
      </div>

      <div ref={sentinelRef} className="h-4 w-full" aria-hidden="true" />
    </aside>
  );
}
