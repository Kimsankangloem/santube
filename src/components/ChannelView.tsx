"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  formatCount,
  type YouTubeChannel,
  type YouTubeVideo,
} from "@/lib/youtube";
import { isChannelFollowed, toggleFollowChannel } from "@/lib/storage";
import { VideoCard } from "./VideoCard";

export function ChannelView() {
  const params = useSearchParams();
  const id = (params.get("id") || "").trim();

  const [channel, setChannel] = useState<YouTubeChannel | null>(null);
  const [videos, setVideos] = useState<YouTubeVideo[]>([]);
  const [streams, setStreams] = useState<YouTubeVideo[]>([]);
  const [tab, setTab] = useState<"videos" | "streams">("videos");
  const [followed, setFollowed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!id) {
      setError("Missing channel ID.");
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);

    fetch(`/api/channel?id=${encodeURIComponent(id)}`)
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Failed to load channel.");
        if (cancelled) return;
        setChannel(data.channel || null);
        const vids: YouTubeVideo[] = data.videos || [];
        const lives: YouTubeVideo[] = data.streams || [];
        setVideos(vids);
        setStreams(lives);
        setTab(vids.length > 0 ? "videos" : lives.length > 0 ? "streams" : "videos");
        if (data.channel) setFollowed(isChannelFollowed(data.channel.id));
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Could not load channel.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [id]);

  if (loading) {
    return (
      <div className="space-y-6 px-3 sm:px-0">
        <div className="flex animate-pulse items-center gap-4">
          <div className="h-20 w-20 rounded-full bg-zinc-800" />
          <div className="space-y-2">
            <div className="h-6 w-44 rounded bg-zinc-800" />
            <div className="h-3 w-64 rounded bg-zinc-800" />
          </div>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="aspect-video animate-pulse rounded-xl bg-zinc-800" />
          ))}
        </div>
      </div>
    );
  }

  if (error || !channel) {
    return (
      <div className="mx-3 space-y-3 rounded-2xl border border-zinc-800 bg-zinc-900 p-6 sm:mx-0">
        <p className="text-sm text-zinc-300">{error || "Channel not found."}</p>
        <Link href="/" className="text-sm font-medium text-sky-400 hover:underline">
          ← Back to Home
        </Link>
      </div>
    );
  }

  const statsParts = [
    channel.handle,
    channel.subscriberCount > 0
      ? `${formatCount(channel.subscriberCount)} subscribers`
      : "",
    channel.videoCount > 0 ? `${formatCount(channel.videoCount)} videos` : "",
  ].filter(Boolean);

  const activeList = tab === "streams" ? streams : videos;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 px-3 sm:px-0">
        <div className="flex items-center gap-4">
          <div className="h-20 w-20 shrink-0 overflow-hidden rounded-full bg-zinc-800 sm:h-24 sm:w-24">
            {channel.avatarUrl && (
              <img
                src={channel.avatarUrl}
                alt={channel.title}
                referrerPolicy="no-referrer"
                className="h-full w-full object-cover"
              />
            )}
          </div>
          <div className="min-w-0">
            <h1 className="text-2xl font-bold text-white">{channel.title}</h1>
            {statsParts.length > 0 && (
              <p className="mt-0.5 text-xs text-zinc-400">
                {statsParts.join(" • ")}
              </p>
            )}
            {channel.description && (
              <p className="mt-1.5 line-clamp-2 max-w-xl text-xs text-zinc-400">
                {channel.description}
              </p>
            )}
          </div>
        </div>

        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setFollowed(toggleFollowChannel(channel))}
            className={`rounded-full px-5 py-2 text-sm font-semibold transition ${
              followed
                ? "bg-zinc-800 text-white hover:bg-zinc-700"
                : "bg-white text-black hover:bg-zinc-200"
            }`}
          >
            {followed ? "Following" : "Follow"}
          </button>
          <a
            href={`https://www.youtube.com/channel/${channel.id}`}
            target="_blank"
            rel="noopener noreferrer"
            className="rounded-full border border-zinc-700 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-800"
          >
            YouTube ↗
          </a>
        </div>
      </div>

      <div className="flex gap-2 border-b border-zinc-800 px-3 sm:px-0">
        <button
          type="button"
          onClick={() => setTab("videos")}
          className={`border-b-2 px-4 py-2.5 text-sm font-medium transition ${
            tab === "videos"
              ? "border-white text-white"
              : "border-transparent text-zinc-400 hover:text-white"
          }`}
        >
          Videos ({videos.length})
        </button>
        <button
          type="button"
          onClick={() => setTab("streams")}
          className={`border-b-2 px-4 py-2.5 text-sm font-medium transition ${
            tab === "streams"
              ? "border-white text-white"
              : "border-transparent text-zinc-400 hover:text-white"
          }`}
        >
          Live ({streams.length})
        </button>
      </div>

      {activeList.length === 0 ? (
        <p className="mx-3 rounded-xl border border-zinc-800 bg-zinc-900/50 p-8 text-center text-sm text-zinc-400 sm:mx-0">
          No {tab === "streams" ? "live streams" : "videos"} found on this tab.
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-x-4 gap-y-7 sm:grid-cols-2 lg:grid-cols-3">
          {activeList.map((video) => (
            <VideoCard key={video.id} video={video} />
          ))}
        </div>
      )}
    </div>
  );
}
