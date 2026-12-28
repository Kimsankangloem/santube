"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import type { YouTubeChannel, YouTubeVideo } from "@/lib/youtube";
import {
  clearVideoList,
  getFollowedChannels,
  getVideos,
  type LibraryKey,
} from "@/lib/storage";
import { VideoCard } from "@/components/VideoCard";

function LibraryContent() {
  const params = useSearchParams();
  const activeTab = params.get("tab") || "favorites";

  const [favorites, setFavorites] = useState<YouTubeVideo[]>([]);
  const [later, setLater] = useState<YouTubeVideo[]>([]);
  const [history, setHistory] = useState<YouTubeVideo[]>([]);
  const [following, setFollowing] = useState<YouTubeChannel[]>([]);

  useEffect(() => {
    const sync = () => {
      setFavorites(getVideos("favorites"));
      setLater(getVideos("later"));
      setHistory(getVideos("history"));
      setFollowing(getFollowedChannels());
    };
    sync();
    window.addEventListener("santube-storage", sync);
    return () => window.removeEventListener("santube-storage", sync);
  }, []);

  const tabs = [
    { id: "favorites", label: "Favorites", count: favorites.length },
    { id: "later", label: "Watch Later", count: later.length },
    { id: "history", label: "History", count: history.length },
    { id: "following", label: "Following", count: following.length },
  ];

  const activeVideos =
    activeTab === "later"
      ? later
      : activeTab === "history"
      ? history
      : favorites;

  return (
    <div className="space-y-5 px-3 sm:px-0">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="no-scrollbar flex gap-2 overflow-x-auto">
          {tabs.map((t) => (
            <Link
              key={t.id}
              href={`/library?tab=${t.id}`}
              className={`shrink-0 rounded-lg px-3.5 py-1.5 text-xs font-medium ${
                activeTab === t.id
                  ? "bg-white text-black"
                  : "bg-zinc-800 text-zinc-200 hover:bg-zinc-700"
              }`}
            >
              {t.label} ({t.count})
            </Link>
          ))}
        </div>

        {activeTab !== "following" && activeVideos.length > 0 && (
          <button
            type="button"
            onClick={() => clearVideoList(activeTab as LibraryKey)}
            className="rounded-lg border border-zinc-700 px-3 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800"
          >
            Clear list
          </button>
        )}
      </div>

      {activeTab === "following" ? (
        following.length === 0 ? (
          <p className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-8 text-center text-sm text-zinc-400">
            No followed channels yet.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {following.map((ch) => (
              <Link
                key={ch.id}
                href={`/channel?id=${encodeURIComponent(ch.id)}`}
                className="flex items-center gap-3 rounded-xl border border-zinc-800 bg-zinc-900/60 p-3 hover:border-zinc-600"
              >
                <div className="h-12 w-12 shrink-0 overflow-hidden rounded-full bg-zinc-800">
                  {ch.avatarUrl && (
                    <img
                      src={ch.avatarUrl}
                      alt={ch.title}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                    />
                  )}
                </div>
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-white">
                    {ch.title}
                  </p>
                  <p className="truncate text-xs text-zinc-400">{ch.handle}</p>
                </div>
              </Link>
            ))}
          </div>
        )
      ) : activeVideos.length === 0 ? (
        <p className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-8 text-center text-sm text-zinc-400">
          Nothing saved here on this device yet.
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-x-4 gap-y-7 sm:grid-cols-2 lg:grid-cols-3">
          {activeVideos.map((video) => (
            <VideoCard key={video.id} video={video} />
          ))}
        </div>
      )}
    </div>
  );
}

export default function LibraryPage() {
  return (
    <Suspense
      fallback={
        <p className="px-4 py-8 text-sm text-zinc-400">Loading library…</p>
      }
    >
      <LibraryContent />
    </Suspense>
  );
}
