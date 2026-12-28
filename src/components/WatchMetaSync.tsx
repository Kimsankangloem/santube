"use client";

import { useEffect } from "react";
import { useMiniPlayer } from "./MiniPlayerProvider";

interface WatchMetaSyncProps {
  videoId: string;
  title: string;
  thumbnailUrl?: string;
  nextVideoId?: string;
  nextVideoTitle?: string;
  blocked?: boolean;
}

export function WatchMetaSync({
  videoId,
  title,
  thumbnailUrl,
  nextVideoId,
  nextVideoTitle,
  blocked = false,
}: WatchMetaSyncProps) {
  const { updateActiveMeta, closePlayer } = useMiniPlayer();

  useEffect(() => {
    if (blocked) {
      closePlayer();
      return;
    }
    updateActiveMeta({
      videoId,
      title,
      thumbnailUrl,
      nextVideoId,
      nextVideoTitle,
    });
  }, [
    blocked,
    closePlayer,
    videoId,
    title,
    thumbnailUrl,
    nextVideoId,
    nextVideoTitle,
    updateActiveMeta,
  ]);

  return null;
}
