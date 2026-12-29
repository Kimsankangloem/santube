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
    dockDragging,
    registerWatchSlot,
    updateActiveMeta,
    unregisterWatchSlot,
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

  const inExternalPip = activeVideoId === videoId && mode === "external";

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

      {embedHintBlocked && (
        <p className="px-3 pt-2 text-xs text-[#aaaaaa] sm:px-0">
          YouTube may restrict embedding for this video if the uploader disabled embeds.
        </p>
      )}
    </div>
  );
}
