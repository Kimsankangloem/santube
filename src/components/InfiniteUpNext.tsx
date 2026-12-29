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

const MAX_EMPTY_RETRIES = 3;
const MAX_SEED_POOL = 80;

export function InfiniteUpNext({
  videoId,
  videoTitle,
  channelTitle,
  initialVideos,
}: InfiniteUpNextProps) {
  const [videos, setVideos] = useState<YouTubeVideo[]>(initialVideos);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pausedForEmpty, setPausedForEmpty] = useState(false);

  const seenIdsRef = useRef<Set<string>>(
    new Set([videoId, ...initialVideos.map((v) => v.id)])
  );
  const poolRef = useRef<YouTubeVideo[]>([...initialVideos]);
  const seedCursorRef = useRef(0);
  const pageRef = useRef(1);
  const loadingRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      loadingRef.current = false;
    };
  }, []);

  const loadMore = useCallback(async () => {
    if (loadingRef.current) return;

    loadingRef.current = true;
    setLoading(true);
    setError(null);
    setPausedForEmpty(false);

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      let addedCount = 0;

      for (let attempt = 0; attempt < MAX_EMPTY_RETRIES; attempt++) {
        if (controller.signal.aborted) return;

        const nextPage = pageRef.current + 1;
        pageRef.current = nextPage;

        const pool = poolRef.current;
        const seedVideo =
          pool.length > 0 ? pool[seedCursorRef.current % pool.length] : null;
        if (seedVideo) {
          seedCursorRef.current += 1;
        }

        // Stay anchored on the active video early on, then alternate to related seeds
        // so the endless feed stays fresh without losing relevance immediately.
        const useSeedQuery =
          Boolean(seedVideo) && nextPage >= 4 && nextPage % 2 === 0;
        const queryTitle =
          useSeedQuery && seedVideo ? seedVideo.title : videoTitle;
        const queryChannel =
          useSeedQuery && seedVideo ? seedVideo.channelTitle : channelTitle;

        const params = new URLSearchParams({
          v: videoId,
          page: String(nextPage),
        });
        if (seedVideo?.id) params.set("seed", seedVideo.id);
        if (queryTitle) params.set("title", queryTitle);
        if (queryChannel) params.set("channel", queryChannel);

        const res = await fetch(`/api/related?${params.toString()}`, {
          signal: controller.signal,
        });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }

        const data = await res.json();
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
          addedCount = fresh.length;
          poolRef.current = [...poolRef.current, ...fresh].slice(
            -MAX_SEED_POOL
          );
          setVideos((prev) => [...prev, ...fresh]);
          break;
        }
      }

      if (!controller.signal.aborted && addedCount === 0) {
        setPausedForEmpty(true);
      }
    } catch (err) {
      if ((err as { name?: string })?.name === "AbortError") return;
      setError("Could not load more videos.");
    } finally {
      if (abortRef.current === controller) {
        loadingRef.current = false;
        setLoading(false);
      }
    }
  }, [videoId, videoTitle, channelTitle]);

  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel || loading || error || pausedForEmpty) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          loadMore();
        }
      },
      { rootMargin: "600px 0px" }
    );

    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [loadMore, loading, error, pausedForEmpty, videos.length]);

  return (
    <aside className="space-y-4 px-3 sm:px-0">
      <h2 className="text-sm font-bold text-white">Up next</h2>

      <div className="grid grid-cols-1 gap-5">
        {videos.map((rel) => (
          <VideoCard key={rel.id} video={rel} />
        ))}

        {loading &&
          Array.from({ length: 3 }).map((_, i) => (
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

      {error && (
        <div className="flex justify-center pt-1">
          <button
            type="button"
            onClick={loadMore}
            className="rounded-full bg-zinc-800 px-4 py-2 text-xs font-medium text-zinc-200 transition hover:bg-zinc-700 active:scale-95"
          >
            {error} · Retry
          </button>
        </div>
      )}

      {pausedForEmpty && !loading && !error && (
        <div className="flex justify-center pt-1">
          <button
            type="button"
            onClick={loadMore}
            className="rounded-full bg-zinc-800 px-4 py-2 text-xs font-medium text-zinc-200 transition hover:bg-zinc-700 active:scale-95"
          >
            Load more videos
          </button>
        </div>
      )}

      <div ref={sentinelRef} className="h-4 w-full" aria-hidden="true" />
    </aside>
  );
}
