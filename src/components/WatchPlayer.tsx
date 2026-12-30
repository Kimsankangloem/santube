"use client";

import { useEffect, useRef } from "react";
import { useMiniPlayer } from "./MiniPlayerProvider";

export function WatchPlayer({
  videoId,
  title,
  thumbnailUrl,
  embedHintBlocked = false,
  nextVideoId,
  nextVideoTitle,
}: {
  videoId: string;
  title: string;
  thumbnailUrl?: string;
  embedHintBlocked?: boolean;
  nextVideoId?: string;
  nextVideoTitle?: string;
}) {
  const slotRef = useRef<HTMLDivElement | null>(null);
  const {
    activeVideoId,
    mode,
    autoplay,
    audioMode,
    isMuted,
    supportsExternalPip,
    dockDragging,
    registerWatchSlot,
    updateActiveMeta,
    unregisterWatchSlot,
    toggleAutoplay,
    toggleAudioMode,
    toggleMute,
    minimizeToCorner,
    toggleExternalPip,
  } = useMiniPlayer();

  const metaRef = useRef({
    title,
    thumbnailUrl,
    nextVideoId,
    nextVideoTitle,
  });
  metaRef.current = {
    title,
    thumbnailUrl,
    nextVideoId,
    nextVideoTitle,
  };

  useEffect(() => {
    const el = slotRef.current;
    if (!el) return;
    registerWatchSlot(el, {
      videoId,
      ...metaRef.current,
    });
    return () => {
      unregisterWatchSlot(videoId);
    };
  }, [videoId, registerWatchSlot, unregisterWatchSlot]);

  useEffect(() => {
    updateActiveMeta({
      videoId,
      title,
      thumbnailUrl,
      nextVideoId,
      nextVideoTitle,
    });
  }, [
    videoId,
    title,
    thumbnailUrl,
    nextVideoId,
    nextVideoTitle,
    updateActiveMeta,
  ]);

  const isCurrent = activeVideoId === videoId;
  const inExternalPip = isCurrent && mode === "external";

  return (
    <div className="-mt-3 sm:mt-0">
      {/* Safe-area spacer matching the pinned black status-bar backdrop on mobile */}
      <div
        aria-hidden="true"
        className="h-[env(safe-area-inset-top)] bg-black sm:hidden"
      />
      <div className="relative">
        {thumbnailUrl && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -inset-4 hidden rounded-3xl opacity-25 blur-3xl sm:block"
            style={{
              backgroundImage: `url(${thumbnailUrl})`,
              backgroundSize: "cover",
              backgroundPosition: "center",
            }}
          />
        )}

        {/* Reserved 16:9 slot where MiniPlayerProvider positions the live iframe or audio UI */}
        <div
          ref={slotRef}
          className="relative aspect-video w-full overflow-hidden bg-black sm:rounded-xl"
        >
          {inExternalPip ? (
            <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-zinc-950 p-4 text-center">
              <p className="text-sm font-medium text-zinc-200">
                Playing in Picture-in-Picture window
              </p>
              <button
                type="button"
                onClick={toggleExternalPip}
                className="rounded-full bg-white px-4 py-1.5 text-xs font-semibold text-black transition hover:bg-zinc-200 active:scale-95"
              >
                Return to player
              </button>
            </div>
          ) : dockDragging ? (
            <div className="flex h-full w-full items-center justify-center bg-zinc-950/85 text-xs font-medium text-zinc-400">
              Release for mini-player
            </div>
          ) : null}
        </div>
      </div>

      {/* Controls cleanly below the player so nothing collides with YouTube's UI */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 pt-2.5 sm:px-0">
        <div className="flex items-center gap-2">
          {isCurrent && !audioMode && isMuted && (
            <button
              type="button"
              onClick={toggleMute}
              className="flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-black transition hover:bg-zinc-200 active:scale-95"
            >
              <svg
                viewBox="0 0 24 24"
                className="h-3.5 w-3.5"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.1"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M11 5L6 9H2v6h4l5 4V5z" />
                <path d="M23 9l-6 6M17 9l6 6" />
              </svg>
              <span>Unmute</span>
            </button>
          )}

          <button
            type="button"
            onClick={minimizeToCorner}
            disabled={!isCurrent}
            className="flex items-center gap-1.5 rounded-full bg-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-100 transition hover:bg-zinc-700 active:scale-95 disabled:opacity-50"
          >
            <svg
              viewBox="0 0 24 24"
              className="h-3.5 w-3.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.1"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="m6 9 6 6 6-6" />
            </svg>
            <span>Mini</span>
          </button>

          {supportsExternalPip && !audioMode && (
            <button
              type="button"
              onClick={toggleExternalPip}
              disabled={!isCurrent}
              className="flex items-center gap-1.5 rounded-full bg-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-100 transition hover:bg-zinc-700 active:scale-95 disabled:opacity-50"
            >
              <svg
                viewBox="0 0 24 24"
                className="h-3.5 w-3.5"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <rect x="3" y="5" width="18" height="14" rx="2" />
                <rect
                  x="12"
                  y="12"
                  width="7"
                  height="5"
                  rx="1"
                  fill="currentColor"
                  stroke="none"
                />
              </svg>
              <span>PiP</span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            role="switch"
            aria-checked={audioMode}
            onClick={toggleAudioMode}
            className="flex items-center gap-1.5 rounded-full bg-zinc-800 px-2.5 py-1.5 text-xs font-medium text-zinc-100 transition hover:bg-zinc-700 active:scale-95"
          >
            <span>Audio</span>
            <span
              className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors ${
                audioMode ? "bg-[#ff0000]" : "bg-white/25"
              }`}
            >
              <span
                className={`inline-block h-3 w-3 rounded-full bg-white shadow transition-transform ${
                  audioMode ? "translate-x-3.5" : "translate-x-0.5"
                }`}
              />
            </span>
          </button>

          <button
            type="button"
            role="switch"
            aria-checked={autoplay}
            onClick={toggleAutoplay}
            className="flex items-center gap-1.5 rounded-full bg-zinc-800 px-2.5 py-1.5 text-xs font-medium text-zinc-100 transition hover:bg-zinc-700 active:scale-95"
          >
            <span>Auto</span>
            <span
              className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors ${
                autoplay ? "bg-[#ff0000]" : "bg-white/25"
              }`}
            >
              <span
                className={`inline-block h-3 w-3 rounded-full bg-white shadow transition-transform ${
                  autoplay ? "translate-x-3.5" : "translate-x-0.5"
                }`}
              />
            </span>
          </button>

          <a
            href={`https://www.youtube.com/watch?v=${videoId}`}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-1.5 rounded-full bg-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-100 transition hover:bg-zinc-700 active:scale-95"
          >
            <span>YouTube</span>
          </a>
        </div>
      </div>

      {embedHintBlocked && !audioMode && (
        <p className="px-3 pt-2 text-xs text-[#aaaaaa] sm:px-0">
          YouTube may restrict embedding for this video if the uploader disabled
          embeds.
        </p>
      )}
    </div>
  );
}
