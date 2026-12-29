"use client";

import { useEffect, useRef, useState } from "react";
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
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    addToHistory(video);
    setFav(isVideoSaved("favorites", video.id));
    setLater(isVideoSaved("later", video.id));
    setFollowed(channel ? isChannelFollowed(channel.id) : false);
  }, [video, channel]);

  useEffect(() => {
    setExpanded(false);
    setCopied(false);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
  }, [video.id]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  function onCopy() {
    const url = `https://www.youtube.com/watch?v=${video.id}`;
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(url).catch(() => {});
    }
    setCopied(true);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      copyTimerRef.current = null;
      setCopied(false);
    }, 1800);
  }

  const channelLabel = channel?.handle?.trim()
    ? channel.handle.startsWith("@")
      ? channel.handle
      : `@${channel.handle}`
    : video.channelTitle;

  const statLine = [
    video.viewCount > 0 ? `${formatCount(video.viewCount)} views` : "",
    video.likeCount > 0 ? `${formatCount(video.likeCount)} likes` : "",
    video.publishedAt ? formatDateLabel(video.publishedAt) : "",
  ]
    .filter(Boolean)
    .join(" • ");

  return (
    <div className="space-y-2.5 px-3 sm:space-y-3 sm:px-0">
      {/* Compact title + inline stats row (matches YouTube mobile density) */}
      <div className="space-y-1">
        <h1
          onClick={() => setExpanded((prev) => !prev)}
          className={`cursor-pointer text-[15px] font-bold leading-[1.45] text-white sm:text-xl sm:leading-snug ${
            expanded ? "" : "line-clamp-1 sm:line-clamp-2"
          }`}
        >
          {video.title}
        </h1>

        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs leading-normal text-zinc-400">
          {channel ? (
            <Link
              href={`/channel?id=${encodeURIComponent(channel.id)}`}
              className="max-w-[44%] truncate font-medium text-zinc-200 hover:underline sm:hidden"
            >
              {channelLabel}
            </Link>
          ) : (
            <span className="max-w-[44%] truncate font-medium text-zinc-200 sm:hidden">
              {channelLabel}
            </span>
          )}

          {video.viewCount > 0 && (
            <span className="shrink-0 tabular-nums">
              {formatCount(video.viewCount)} views
            </span>
          )}
          {video.likeCount > 0 && (
            <span className="shrink-0 tabular-nums">
              {formatCount(video.likeCount)} likes
            </span>
          )}
          {video.publishedAt && (
            <span className="shrink-0">
              {formatDateLabel(video.publishedAt)}
            </span>
          )}

          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded((prev) => !prev)}
            className="shrink-0 font-semibold text-zinc-200 transition hover:text-white"
          >
            {expanded ? "less" : "more"}
          </button>
        </div>
      </div>

      {/* Single-row channel avatar + Follow + compact action icons */}
      <div className="flex items-center justify-between gap-2 pt-0.5">
        <div className="flex min-w-0 items-center gap-2 sm:gap-3">
          {channel ? (
            <Link
              href={`/channel?id=${encodeURIComponent(channel.id)}`}
              className="h-8 w-8 shrink-0 overflow-hidden rounded-full bg-zinc-800 sm:h-10 sm:w-10"
            >
              {channel.avatarUrl && (
                <img
                  src={channel.avatarUrl}
                  alt={video.channelTitle}
                  referrerPolicy="no-referrer"
                  decoding="async"
                  className="h-full w-full object-cover"
                />
              )}
            </Link>
          ) : (
            <div className="h-8 w-8 shrink-0 rounded-full bg-zinc-800 sm:h-10 sm:w-10" />
          )}

          {/* Full channel name & subscribers shown on larger screens */}
          <div className="hidden min-w-0 sm:block">
            {channel ? (
              <Link
                href={`/channel?id=${encodeURIComponent(channel.id)}`}
                className="block truncate text-sm font-semibold text-white hover:underline"
              >
                {video.channelTitle}
              </Link>
            ) : (
              <p className="truncate text-sm font-semibold text-white">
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
              aria-pressed={followed}
              onClick={() => setFollowed(toggleFollowChannel(channel))}
              className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold transition active:scale-95 ${
                followed
                  ? "bg-zinc-800 text-white hover:bg-zinc-700"
                  : "bg-white text-black hover:bg-zinc-200"
              }`}
            >
              {followed ? "Following" : "Follow"}
            </button>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            aria-pressed={fav}
            aria-label={fav ? "Remove from Favorites" : "Add to Favorites"}
            title={fav ? "Favorited" : "Favorite"}
            onClick={() => setFav(toggleVideo("favorites", video))}
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-medium transition active:scale-90 sm:w-auto sm:gap-1.5 sm:px-3.5 ${
              fav
                ? "bg-rose-600 text-white hover:bg-rose-500"
                : "bg-zinc-800/90 text-zinc-100 hover:bg-zinc-700"
            }`}
          >
            <svg
              viewBox="0 0 24 24"
              className="h-[18px] w-[18px] shrink-0"
              fill={fav ? "currentColor" : "none"}
              stroke="currentColor"
              strokeWidth="1.9"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M12 20.5s-7.5-4.7-9.3-9A5.2 5.2 0 0 1 12 6.8a5.2 5.2 0 0 1 9.3 4.7c-1.8 4.3-9.3 9-9.3 9Z" />
            </svg>
            <span className="hidden sm:inline">
              {fav ? "Favorited" : "Favorite"}
            </span>
          </button>

          <button
            type="button"
            aria-pressed={later}
            aria-label={
              later ? "Remove from Watch Later" : "Save to Watch Later"
            }
            title={later ? "In Watch Later" : "Watch Later"}
            onClick={() => setLater(toggleVideo("later", video))}
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-medium transition active:scale-90 sm:w-auto sm:gap-1.5 sm:px-3.5 ${
              later
                ? "bg-white text-black hover:bg-zinc-200"
                : "bg-zinc-800/90 text-zinc-100 hover:bg-zinc-700"
            }`}
          >
            {later ? (
              <svg
                viewBox="0 0 24 24"
                className="h-[18px] w-[18px] shrink-0"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="m5 13 4 4L19 7" />
              </svg>
            ) : (
              <svg
                viewBox="0 0 24 24"
                className="h-[18px] w-[18px] shrink-0"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <circle cx="12" cy="12" r="9" />
                <path d="M12 7.5V12l3 2" />
              </svg>
            )}
            <span className="hidden sm:inline">
              {later ? "Saved" : "Watch Later"}
            </span>
          </button>

          <button
            type="button"
            aria-label={copied ? "Link copied" : "Copy YouTube link"}
            title={copied ? "Copied!" : "Copy link"}
            onClick={onCopy}
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-medium transition active:scale-90 sm:w-auto sm:gap-1.5 sm:px-3.5 ${
              copied
                ? "bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40"
                : "bg-zinc-800/90 text-zinc-100 hover:bg-zinc-700"
            }`}
          >
            {copied ? (
              <svg
                viewBox="0 0 24 24"
                className="h-[18px] w-[18px] shrink-0"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="m5 13 4 4L19 7" />
              </svg>
            ) : (
              <svg
                viewBox="0 0 24 24"
                className="h-[18px] w-[18px] shrink-0"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M10 13a5 5 0 0 0 7.07 0l2.83-2.83a5 5 0 0 0-7.07-7.07L11 4.93" />
                <path d="M14 11a5 5 0 0 0-7.07 0l-2.83 2.83a5 5 0 0 0 7.07 7.07L13 19.07" />
              </svg>
            )}
            <span className="hidden sm:inline">
              {copied ? "Copied!" : "Copy link"}
            </span>
          </button>

          <a
            href={`https://www.youtube.com/watch?v=${video.id}`}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Open on YouTube"
            title="Open on YouTube"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-zinc-800/90 text-xs font-medium text-zinc-100 transition hover:bg-zinc-700 active:scale-90 sm:w-auto sm:gap-1.5 sm:px-3.5"
          >
            <svg
              viewBox="0 0 24 24"
              className="h-[18px] w-[18px] shrink-0"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.9"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M14 5h5v5" />
              <path d="M19 5 10 14" />
              <path d="M19 14v3a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h3" />
            </svg>
            <span className="hidden sm:inline">YouTube</span>
          </a>
        </div>
      </div>

      {/* Expandable description panel (only takes space when opened) */}
      {expanded && (
        <div className="space-y-2 rounded-xl bg-zinc-900 p-3.5 text-left">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {statLine && (
              <p className="text-xs font-semibold text-white">{statLine}</p>
            )}
            {channel && channel.subscriberCount > 0 && (
              <span className="text-xs text-zinc-400 sm:hidden">
                {formatCount(channel.subscriberCount)} subscribers
              </span>
            )}
          </div>
          <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-zinc-300">
            {video.description.trim() || "No description provided."}
          </p>
          <button
            type="button"
            onClick={() => setExpanded(false)}
            className="text-xs font-semibold text-white transition hover:text-zinc-300"
          >
            Show less
          </button>
        </div>
      )}
    </div>
  );
}
