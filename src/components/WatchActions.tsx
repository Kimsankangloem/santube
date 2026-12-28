"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  formatCount,
  formatDateLabel,
  type YouTubeChannel,
  type YouTubeVideo,
} from "@/lib/youtube";
import {
  addToHistory,
  isChannelFollowed,
  isVideoSaved,
  toggleFollowChannel,
  toggleVideo,
} from "@/lib/storage";

export function WatchActions({
  video,
  channel,
}: {
  video: YouTubeVideo;
  channel: YouTubeChannel | null;
}) {
  const [fav, setFav] = useState(false);
  const [later, setLater] = useState(false);
  const [followed, setFollowed] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    addToHistory(video);
    setFav(isVideoSaved("favorites", video.id));
    setLater(isVideoSaved("later", video.id));
    if (channel) setFollowed(isChannelFollowed(channel.id));
  }, [video, channel]);

  function onCopy() {
    navigator.clipboard?.writeText(`https://www.youtube.com/watch?v=${video.id}`);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  const statLine = [
    video.viewCount > 0 ? `${formatCount(video.viewCount)} views` : "",
    video.likeCount > 0 ? `${formatCount(video.likeCount)} likes` : "",
    video.publishedAt ? formatDateLabel(video.publishedAt) : "",
  ]
    .filter(Boolean)
    .join(" • ");

  return (
    <div className="space-y-4 px-3 sm:px-0">
      <h1 className="text-lg font-bold leading-snug text-white sm:text-xl">
        {video.title}
      </h1>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          {channel ? (
            <Link
              href={`/channel?id=${encodeURIComponent(channel.id)}`}
              className="h-10 w-10 shrink-0 overflow-hidden rounded-full bg-zinc-800"
            >
              {channel.avatarUrl && (
                <img
                  src={channel.avatarUrl}
                  alt={video.channelTitle}
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover"
                />
              )}
            </Link>
          ) : (
            <div className="h-10 w-10 shrink-0 rounded-full bg-zinc-800" />
          )}

          <div>
            {channel ? (
              <Link
                href={`/channel?id=${encodeURIComponent(channel.id)}`}
                className="text-sm font-semibold text-white hover:underline"
              >
                {video.channelTitle}
              </Link>
            ) : (
              <p className="text-sm font-semibold text-white">
                {video.channelTitle}
              </p>
            )}
            {channel && channel.subscriberCount > 0 && (
              <p className="text-xs text-zinc-400">
                {formatCount(channel.subscriberCount)} subscribers
              </p>
            )}
          </div>

          {channel && (
            <button
              type="button"
              onClick={() => setFollowed(toggleFollowChannel(channel))}
              className={`ml-2 rounded-full px-4 py-1.5 text-xs font-semibold transition ${
                followed
                  ? "bg-zinc-800 text-white hover:bg-zinc-700"
                  : "bg-white text-black hover:bg-zinc-200"
              }`}
            >
              {followed ? "Following" : "Follow"}
            </button>
          )}
        </div>

        <div className="no-scrollbar flex items-center gap-2 overflow-x-auto">
          <button
            type="button"
            onClick={() => setFav(toggleVideo("favorites", video))}
            className={`shrink-0 rounded-full px-3.5 py-2 text-xs font-medium ${
              fav
                ? "bg-rose-600 text-white"
                : "bg-zinc-800 text-zinc-100 hover:bg-zinc-700"
            }`}
          >
            {fav ? "♥ Favorited" : "♡ Favorite"}
          </button>

          <button
            type="button"
            onClick={() => setLater(toggleVideo("later", video))}
            className={`shrink-0 rounded-full px-3.5 py-2 text-xs font-medium ${
              later
                ? "bg-white text-black"
                : "bg-zinc-800 text-zinc-100 hover:bg-zinc-700"
            }`}
          >
            {later ? "✓ In Watch Later" : "◷ Watch Later"}
          </button>

          <button
            type="button"
            onClick={onCopy}
            className="shrink-0 rounded-full bg-zinc-800 px-3.5 py-2 text-xs font-medium text-zinc-100 hover:bg-zinc-700"
          >
            {copied ? "Copied!" : "Copy link"}
          </button>

          <a
            href={`https://www.youtube.com/watch?v=${video.id}`}
            target="_blank"
            rel="noopener noreferrer"
            className="shrink-0 rounded-full bg-zinc-800 px-3.5 py-2 text-xs font-medium text-zinc-100 hover:bg-zinc-700"
          >
            YouTube ↗
          </a>
        </div>
      </div>

      {/* Expandable Description */}
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className="w-full rounded-xl bg-zinc-900 p-3.5 text-left transition hover:bg-zinc-800/80"
      >
        {statLine && (
          <p className="mb-1.5 text-xs font-semibold text-white">{statLine}</p>
        )}
        <p
          className={`whitespace-pre-wrap break-words text-sm leading-relaxed text-zinc-300 ${
            expanded ? "" : "line-clamp-3"
          }`}
        >
          {video.description.trim() || "No description provided."}
        </p>
        <span className="mt-2 inline-block text-xs font-semibold text-white">
          {expanded ? "Show less" : "...more"}
        </span>
      </button>
    </div>
  );
}
