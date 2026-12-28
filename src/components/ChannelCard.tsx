"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  formatCount,
  type YouTubeChannel,
  type YouTubeVideo,
} from "@/lib/youtube";
import { isChannelFollowed, toggleFollowChannel } from "@/lib/storage";
import { VideoCard } from "./VideoCard";

export function ChannelCard({
  channel,
  videos,
}: {
  channel: YouTubeChannel;
  videos: YouTubeVideo[];
}) {
  const [followed, setFollowed] = useState(false);

  useEffect(() => {
    setFollowed(isChannelFollowed(channel.id));
  }, [channel.id]);

  const statsParts = [
    channel.handle,
    channel.subscriberCount > 0
      ? `${formatCount(channel.subscriberCount)} subscribers`
      : "",
    channel.videoCount > 0 ? `${formatCount(channel.videoCount)} videos` : "",
  ].filter(Boolean);

  return (
    <section className="space-y-4 px-3 pb-4 pt-2 sm:rounded-2xl sm:border sm:border-zinc-800 sm:bg-zinc-900/40 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <Link
            href={`/channel?id=${encodeURIComponent(channel.id)}`}
            className="h-16 w-16 shrink-0 overflow-hidden rounded-full bg-zinc-800 sm:h-20 sm:w-20"
          >
            {channel.avatarUrl && (
              <img
                src={channel.avatarUrl}
                alt={channel.title}
                referrerPolicy="no-referrer"
                className="h-full w-full object-cover"
              />
            )}
          </Link>
          <div className="min-w-0">
            <Link
              href={`/channel?id=${encodeURIComponent(channel.id)}`}
              className="text-xl font-bold text-white hover:underline sm:text-2xl"
            >
              {channel.title}
            </Link>
            {statsParts.length > 0 && (
              <p className="mt-0.5 text-xs text-zinc-400">
                {statsParts.join(" • ")}
              </p>
            )}
            {channel.description && (
              <p className="mt-1 hidden line-clamp-1 max-w-md text-xs text-zinc-400 sm:block">
                {channel.description}
              </p>
            )}
          </div>
        </div>

        <div className="flex w-full gap-2 sm:w-auto">
          <button
            type="button"
            onClick={() => setFollowed(toggleFollowChannel(channel))}
            className={`flex-1 rounded-full px-5 py-2 text-sm font-semibold transition sm:flex-none ${
              followed
                ? "bg-zinc-800 text-white hover:bg-zinc-700"
                : "bg-white text-black hover:bg-zinc-200"
            }`}
          >
            {followed ? "Following" : "Follow"}
          </button>
          <Link
            href={`/channel?id=${encodeURIComponent(channel.id)}`}
            className="flex-1 rounded-full border border-zinc-700 px-5 py-2 text-center text-sm font-medium text-white hover:bg-zinc-800 sm:flex-none"
          >
            View Channel
          </Link>
        </div>
      </div>

      {videos.length > 0 && (
        <div className="space-y-2.5">
          <h3 className="text-base font-bold text-white">Latest videos</h3>
          <div className="no-scrollbar flex gap-3 overflow-x-auto pb-2">
            {videos.map((video) => (
              <VideoCard key={video.id} video={video} compact />
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
