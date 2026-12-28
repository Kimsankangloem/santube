"use client";

import { useState } from "react";
import { buildEmbedUrl } from "@/lib/youtube";

export function WatchPlayer({
  videoId,
  title,
  embedHintBlocked = false,
}: {
  videoId: string;
  title: string;
  embedHintBlocked?: boolean;
}) {
  const [mode, setMode] = useState<"nocookie" | "standard">("nocookie");

  return (
    <div className="space-y-2">
      <div className="aspect-video w-full overflow-hidden bg-black sm:rounded-2xl">
        <iframe
          key={`${videoId}-${mode}`}
          src={buildEmbedUrl(videoId, mode)}
          title={title}
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
          referrerPolicy="strict-origin-when-cross-origin"
          allowFullScreen
          className="h-full w-full border-0"
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 px-3 text-xs text-zinc-400 sm:px-0">
        <span>
          {embedHintBlocked
            ? "YouTube may restrict embedding for this video. If it asks to open YouTube, the uploader turned off embeds."
            : mode === "nocookie"
            ? "Playing with privacy-enhanced embed."
            : "Playing with standard YouTube embed."}
        </span>
        <button
          type="button"
          onClick={() =>
            setMode((prev) => (prev === "nocookie" ? "standard" : "nocookie"))
          }
          className="rounded-full border border-zinc-700 px-3 py-1 text-xs font-medium text-zinc-200 transition hover:bg-zinc-800"
        >
          {mode === "nocookie"
            ? "Having trouble? Switch player"
            : "Switch back to privacy player"}
        </button>
      </div>
    </div>
  );
}
