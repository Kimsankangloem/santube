"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  formatCount,
  formatDuration,
  formatRelativeTime,
  type YouTubeVideo,
} from "@/lib/youtube";
import { isVideoSaved, toggleVideo } from "@/lib/storage";
import { useMiniPlayer } from "./MiniPlayerProvider";

export function VideoCard({
  video,
  compact = false,
  layout = "grid",
}: {
  video: YouTubeVideo;
  compact?: boolean;
  layout?: "grid" | "row";
}) {
  const { playVideoInGesture } = useMiniPlayer();
  const [fav, setFav] = useState(false);
  const [later, setLater] = useState(false);

  useEffect(() => {
    const sync = () => {
      setFav(isVideoSaved("favorites", video.id));
      setLater(isVideoSaved("later", video.id));
    };
    sync();
    window.addEventListener("santube-storage", sync);
    return () => window.removeEventListener("santube-storage", sync);
  }, [video.id]);

  function onFav(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    setFav(toggleVideo("favorites", video));
  }

  function onLater(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    setLater(toggleVideo("later", video));
  }

  function onCardClick(e: React.MouseEvent<HTMLAnchorElement>) {
    if (
      e.defaultPrevented ||
      e.metaKey ||
      e.ctrlKey ||
      e.shiftKey ||
      e.altKey ||
      e.button !== 0
    ) {
      return;
    }
    playVideoInGesture({
      videoId: video.id,
      title: video.title,
      thumbnailUrl:
        video.thumbnailUrl ||
        `https://i.ytimg.com/vi/${video.id}/hqdefault.jpg`,
    });
  }

  const duration = video.isLive ? "LIVE" : formatDuration(video.durationSec);
  const viewsPart =
    video.viewCount > 0 ? `${formatCount(video.viewCount)} views` : "";
  const timePart = video.publishedAt
    ? formatRelativeTime(video.publishedAt)
    : "";
  const metaParts = [viewsPart, timePart].filter(Boolean).join(" • ");

  if (layout === "row") {
    return (
      <Link
        href={`/watch?v=${video.id}`}
        onClick={onCardClick}
        className="group flex w-full flex-col gap-3 sm:flex-row sm:items-start sm:gap-4"
      >
        <div className="relative aspect-video w-full shrink-0 self-start overflow-hidden bg-zinc-900 sm:w-80 sm:rounded-xl md:w-96">
          {video.thumbnailUrl && (
            <img
              src={video.thumbnailUrl}
              alt={video.title}
              loading="lazy"
              referrerPolicy="no-referrer"
              className="absolute inset-0 h-full w-full object-cover transition duration-300 group-hover:scale-[1.02]"
            />
          )}

          <div className="absolute right-2 top-2 z-10 flex gap-1.5 opacity-95 sm:opacity-0 sm:transition sm:group-hover:opacity-100">
            <button
              type="button"
              onClick={onFav}
              aria-label="Toggle favorite"
              className={`rounded-full px-2 py-1 text-xs backdrop-blur ${
                fav ? "bg-rose-600 text-white" : "bg-black/75 text-zinc-100"
              }`}
            >
              {fav ? "♥" : "♡"}
            </button>
            <button
              type="button"
              onClick={onLater}
              aria-label="Toggle watch later"
              className={`rounded-full px-2 py-1 text-xs backdrop-blur ${
                later ? "bg-white text-black" : "bg-black/75 text-zinc-100"
              }`}
            >
              {later ? "✓" : "◷"}
            </button>
          </div>

          {duration && (
            <span
              className={`absolute bottom-2 right-2 z-10 rounded px-1.5 py-0.5 text-[11px] font-semibold ${
                video.isLive
                  ? "bg-[#ff0033] text-white"
                  : "bg-black/85 text-white"
              }`}
            >
              {duration}
            </span>
          )}
        </div>

        <div className="min-w-0 flex-1 px-3 sm:px-0 sm:py-0.5">
          <h3 className="line-clamp-2 text-base font-semibold leading-snug text-white sm:text-lg">
            {video.title}
          </h3>
          {metaParts && (
            <p className="mt-1 text-xs text-zinc-400">{metaParts}</p>
          )}
          <div className="mt-2.5 flex items-center gap-2">
            <div className="h-6 w-6 shrink-0 overflow-hidden rounded-full bg-zinc-800">
              {video.channelAvatar ? (
                <img
                  src={video.channelAvatar}
                  alt={video.channelTitle}
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center text-[10px] font-bold text-zinc-300">
                  {video.channelTitle.slice(0, 1).toUpperCase()}
                </div>
              )}
            </div>
            <span className="truncate text-xs text-zinc-400">
              {video.channelTitle}
            </span>
          </div>
          {video.description && (
            <div className="mt-2 hidden sm:block">
              <p className="line-clamp-2 break-words text-xs leading-relaxed text-zinc-400">
                {video.description}
              </p>
            </div>
          )}
        </div>
      </Link>
    );
  }

  return (
    <Link
      href={`/watch?v=${video.id}`}
      onClick={onCardClick}
      className={`group flex flex-col ${
        compact ? "w-56 shrink-0 sm:w-60" : "w-full"
      }`}
    >
      <div className="relative aspect-video w-full shrink-0 overflow-hidden bg-zinc-900 sm:rounded-xl">
        {video.thumbnailUrl && (
          <img
            src={video.thumbnailUrl}
            alt={video.title}
            loading="lazy"
            referrerPolicy="no-referrer"
            className="absolute inset-0 h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]"
          />
        )}

        <div className="absolute right-2 top-2 z-10 flex gap-1.5 opacity-95 sm:opacity-0 sm:transition sm:group-hover:opacity-100">
          <button
            type="button"
            onClick={onFav}
            aria-label="Toggle favorite"
            className={`rounded-full px-2 py-1 text-xs backdrop-blur ${
              fav ? "bg-rose-600 text-white" : "bg-black/75 text-zinc-100"
            }`}
          >
            {fav ? "♥" : "♡"}
          </button>
          <button
            type="button"
            onClick={onLater}
            aria-label="Toggle watch later"
            className={`rounded-full px-2 py-1 text-xs backdrop-blur ${
              later ? "bg-white text-black" : "bg-black/75 text-zinc-100"
            }`}
          >
            {later ? "✓" : "◷"}
          </button>
        </div>

        {duration && (
          <span
            className={`absolute bottom-2 right-2 z-10 rounded px-1.5 py-0.5 text-[11px] font-semibold ${
              video.isLive
                ? "bg-[#ff0033] text-white"
                : "bg-black/85 text-white"
            }`}
          >
            {duration}
          </span>
        )}
      </div>

      <div className="flex gap-3 px-3 pt-2.5 sm:px-0">
        {!compact && (
          <div className="h-9 w-9 shrink-0 overflow-hidden rounded-full bg-zinc-800">
            {video.channelAvatar ? (
              <img
                src={video.channelAvatar}
                alt={video.channelTitle}
                referrerPolicy="no-referrer"
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-xs font-bold text-zinc-300">
                {video.channelTitle.slice(0, 1).toUpperCase()}
              </div>
            )}
          </div>
        )}

        <div className="min-w-0 flex-1">
          <h3 className="line-clamp-2 text-sm font-semibold leading-snug text-white">
            {video.title}
          </h3>
          <p className="mt-0.5 truncate text-xs text-zinc-400">
            {!compact && video.channelTitle}
            {!compact && metaParts ? " • " : ""}
            {metaParts}
          </p>
        </div>
      </div>
    </Link>
  );
}
