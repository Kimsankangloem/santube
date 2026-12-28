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
    supportsExternalPip,
    dockDragging,
    registerWatchSlot,
    updateActiveMeta,
    unregisterWatchSlot,
    toggleAutoplay,
    minimizeToCorner,
    toggleExternalPip,
    onDockDragStart,
    onDockDragMove,
    onDockDragEnd,
    onDockDragCancel,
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

  const inExternalPip = activeVideoId === videoId && mode === "external";

  return (
    <div className="space-y-2.5">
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

        {/* Top pull-down handle to shrink into floating mini-player */}
        {!inExternalPip && (
          <div
            role="slider"
            aria-label="Pull down to minimize video"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={dockDragging ? 50 : 0}
            tabIndex={0}
            onPointerDown={onDockDragStart}
            onPointerMove={onDockDragMove}
            onPointerUp={onDockDragEnd}
            onPointerCancel={onDockDragCancel}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown" || e.key === "Enter") {
                e.preventDefault();
                minimizeToCorner();
              }
            }}
            className="-mt-2.5 flex h-7 w-full cursor-grab touch-none select-none items-center justify-center bg-[#0f0f0f] active:cursor-grabbing sm:mt-0 sm:h-4 sm:opacity-50 sm:transition-opacity sm:hover:opacity-100"
          >
            <span className="h-1 w-11 rounded-full bg-zinc-500/80 transition-colors hover:bg-zinc-300" />
          </div>
        )}

        {/* Reserved 16:9 slot where MiniPlayerProvider positions the live iframe */}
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

      <div
        className={`relative flex flex-wrap items-center gap-2 px-3 text-xs text-[#aaaaaa] sm:px-0 ${
          embedHintBlocked ? "justify-between" : "justify-end"
        }`}
      >
        {embedHintBlocked && (
          <span>
            YouTube may restrict embedding for this video if the uploader disabled embeds.
          </span>
        )}

        <div className="flex items-center gap-2">
          {/* In-app floating mini-player icon */}
          <button
            type="button"
            onClick={minimizeToCorner}
            aria-label="Minimize to mini-player"
            title="Mini-player (browse other videos)"
            className="flex h-8 w-8 items-center justify-center rounded-full bg-[#272727] text-[#f1f1f1] transition hover:bg-[#3f3f3f] active:scale-90"
          >
            <svg
              viewBox="0 0 24 24"
              className="h-4 w-4"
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
          </button>

          {/* Desktop OS always-on-top PiP window (Chrome / Edge / Brave) */}
          {supportsExternalPip && (
            <button
              type="button"
              onClick={toggleExternalPip}
              aria-label={
                inExternalPip
                  ? "Exit pop-out Picture-in-Picture"
                  : "Pop-out Picture-in-Picture window"
              }
              title={
                inExternalPip
                  ? "Exit pop-out window"
                  : "Pop-out Picture-in-Picture window"
              }
              className={`flex h-8 w-8 items-center justify-center rounded-full transition active:scale-90 ${
                inExternalPip
                  ? "bg-white text-black hover:bg-zinc-200"
                  : "bg-[#272727] text-[#f1f1f1] hover:bg-[#3f3f3f]"
              }`}
            >
              <svg
                viewBox="0 0 24 24"
                className="h-4 w-4"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M14 5h5v5" />
                <path d="M19 5l-7 7" />
                <path d="M19 14v3a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h3" />
              </svg>
            </button>
          )}

          <button
            type="button"
            role="switch"
            aria-checked={autoplay}
            onClick={toggleAutoplay}
            className="flex items-center gap-2 rounded-full bg-[#272727] px-3 py-1.5 text-xs font-medium text-[#f1f1f1] transition hover:bg-[#3f3f3f]"
          >
            <span>Autoplay</span>
            <span
              className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors ${
                autoplay ? "bg-[#ff0000]" : "bg-zinc-600"
              }`}
            >
              <span
                className={`inline-block h-3 w-3 transform rounded-full bg-white transition-transform ${
                  autoplay ? "translate-x-3.5" : "translate-x-0.5"
                }`}
              />
            </span>
            <span className={autoplay ? "text-white" : "text-zinc-400"}>
              {autoplay ? "On" : "Off"}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
