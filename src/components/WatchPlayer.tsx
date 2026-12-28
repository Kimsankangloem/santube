"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { buildEmbedUrl } from "@/lib/youtube";

const AUTOPLAY_STORAGE_KEY = "santube_autoplay";

interface YTPlayerInstance {
  playVideo: () => void;
  mute: () => void;
  unMute: () => void;
  isMuted: () => boolean;
  setVolume: (volume: number) => void;
  getPlayerState: () => number;
  destroy: () => void;
}

interface YTPlayerOptions {
  host?: string;
  videoId: string;
  width?: string | number;
  height?: string | number;
  playerVars?: Record<string, string | number>;
  events?: {
    onReady?: (event: { target: YTPlayerInstance }) => void;
    onStateChange?: (event: {
      target: YTPlayerInstance;
      data: number;
    }) => void;
  };
}

interface YTNamespace {
  Player: new (
    element: HTMLElement,
    options: YTPlayerOptions
  ) => YTPlayerInstance;
}

declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let ytApiPromise: Promise<YTNamespace> | null = null;

function loadYouTubeIframeApi(): Promise<YTNamespace> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("Window unavailable"));
  }
  if (window.YT?.Player) {
    return Promise.resolve(window.YT);
  }
  if (ytApiPromise) return ytApiPromise;

  ytApiPromise = new Promise<YTNamespace>((resolve, reject) => {
    const existingReady = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (typeof existingReady === "function") existingReady();
      if (window.YT?.Player) resolve(window.YT);
    };

    const existingScript = document.querySelector(
      'script[src="https://www.youtube.com/iframe_api"]'
    );
    if (!existingScript) {
      const script = document.createElement("script");
      script.src = "https://www.youtube.com/iframe_api";
      script.async = true;
      script.onerror = () => {
        ytApiPromise = null;
        reject(new Error("Failed to load YouTube IFrame API"));
      };
      document.head.appendChild(script);
    }
  });

  return ytApiPromise;
}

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
  const router = useRouter();
  const [mode, setMode] = useState<"nocookie" | "standard">("standard");
  const [autoplay, setAutoplay] = useState(true);
  const [prefsLoaded, setPrefsLoaded] = useState(false);
  const [autoMuted, setAutoMuted] = useState(false);
  const [countdown, setCountdown] = useState<number | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<YTPlayerInstance | null>(null);
  const autoplayRef = useRef(autoplay);
  const nextVideoIdRef = useRef(nextVideoId);
  const titleRef = useRef(title);
  const fallbackTimerRef = useRef<number | null>(null);

  useEffect(() => {
    autoplayRef.current = autoplay;
  }, [autoplay]);

  useEffect(() => {
    nextVideoIdRef.current = nextVideoId;
  }, [nextVideoId]);

  useEffect(() => {
    titleRef.current = title;
  }, [title]);

  // Read saved Autoplay preference after mount to avoid hydration mismatches
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(AUTOPLAY_STORAGE_KEY);
      if (saved === "0" || saved === "false") {
        setAutoplay(false);
      }
    } catch {
      // Ignore storage errors in restricted contexts
    }
    setPrefsLoaded(true);
  }, []);

  // Initialize YouTube IFrame Player API
  useEffect(() => {
    if (!prefsLoaded) return;
    const container = containerRef.current;
    if (!container) return;

    let cancelled = false;
    setAutoMuted(false);
    setCountdown(null);

    const clearFallbackTimer = () => {
      if (fallbackTimerRef.current !== null) {
        window.clearTimeout(fallbackTimerRef.current);
        fallbackTimerRef.current = null;
      }
    };

    const mountFallbackIframe = () => {
      if (cancelled || !containerRef.current) return;
      const fallbackIframe = document.createElement("iframe");
      fallbackIframe.src = buildEmbedUrl(videoId, mode, autoplayRef.current);
      fallbackIframe.title = titleRef.current;
      fallbackIframe.allow =
        "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share";
      fallbackIframe.referrerPolicy = "strict-origin-when-cross-origin";
      fallbackIframe.allowFullscreen = true;
      fallbackIframe.className = "h-full w-full border-0";
      containerRef.current.innerHTML = "";
      containerRef.current.appendChild(fallbackIframe);
    };

    loadYouTubeIframeApi()
      .then((YT) => {
        if (cancelled || !containerRef.current) return;

        containerRef.current.innerHTML = "";
        const mountEl = document.createElement("div");
        mountEl.className = "h-full w-full";
        containerRef.current.appendChild(mountEl);

        const host =
          mode === "standard"
            ? "https://www.youtube.com"
            : "https://www.youtube-nocookie.com";

        const player = new YT.Player(mountEl, {
          host,
          videoId,
          width: "100%",
          height: "100%",
          playerVars: {
            autoplay: autoplayRef.current ? 1 : 0,
            playsinline: 1,
            rel: 0,
            enablejsapi: 1,
            origin: window.location.origin,
          },
          events: {
            onReady: (event) => {
              if (cancelled) return;
              const iframe = containerRef.current?.querySelector("iframe");
              if (iframe) {
                iframe.title = titleRef.current;
                iframe.setAttribute(
                  "allow",
                  "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                );
                iframe.setAttribute(
                  "referrerpolicy",
                  "strict-origin-when-cross-origin"
                );
                iframe.setAttribute("allowfullscreen", "");
                iframe.className = "h-full w-full border-0";
              }

              if (!autoplayRef.current) return;

              try {
                const initialState = event.target.getPlayerState();
                if (initialState !== 1 && initialState !== 3) {
                  event.target.playVideo();
                }
              } catch {
                // Ignore if player is still settling
              }

              // If browser policy blocked unmuted autoplay, mute and retry so video still plays immediately
              clearFallbackTimer();
              fallbackTimerRef.current = window.setTimeout(() => {
                if (cancelled || !autoplayRef.current || !playerRef.current) {
                  return;
                }
                try {
                  const state = playerRef.current.getPlayerState();
                  if (state === -1 || state === 5) {
                    playerRef.current.mute();
                    playerRef.current.playVideo();
                    setAutoMuted(true);
                  }
                } catch {
                  // Ignore if player was torn down
                }
              }, 1200);
            },
            onStateChange: (event) => {
              if (cancelled) return;

              // 1 = PLAYING, 2 = PAUSED, 3 = BUFFERING
              if (event.data === 1 || event.data === 2 || event.data === 3) {
                clearFallbackTimer();
                try {
                  if (!event.target.isMuted()) {
                    setAutoMuted(false);
                  }
                } catch {
                  // Ignore
                }
              }

              // 0 = ENDED -> start Up next countdown when Autoplay is ON
              if (
                event.data === 0 &&
                autoplayRef.current &&
                nextVideoIdRef.current
              ) {
                setCountdown(3);
              }
            },
          },
        });

        playerRef.current = player;

        // Ensure autoplay permission is set immediately on the newly created iframe
        const iframe = containerRef.current.querySelector("iframe");
        if (iframe) {
          iframe.title = titleRef.current;
          iframe.setAttribute(
            "allow",
            "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
          );
          iframe.setAttribute(
            "referrerpolicy",
            "strict-origin-when-cross-origin"
          );
          iframe.setAttribute("allowfullscreen", "");
          iframe.className = "h-full w-full border-0";
        }
      })
      .catch(() => {
        mountFallbackIframe();
      });

    return () => {
      cancelled = true;
      clearFallbackTimer();
      if (playerRef.current) {
        try {
          playerRef.current.destroy();
        } catch {
          // Ignore teardown errors
        }
        playerRef.current = null;
      }
      container.innerHTML = "";
    };
  }, [videoId, mode, prefsLoaded]);

  // Handle Up next countdown navigation
  useEffect(() => {
    if (countdown === null) return;
    if (!autoplay || !nextVideoId) {
      setCountdown(null);
      return;
    }
    if (countdown <= 0) {
      setCountdown(null);
      router.push(`/watch?v=${nextVideoId}`);
      return;
    }
    const timer = window.setTimeout(() => {
      setCountdown((prev) => (prev === null ? null : prev - 1));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [countdown, autoplay, nextVideoId, router]);

  function toggleAutoplay() {
    setAutoplay((prev) => {
      const next = !prev;
      if (!next) setCountdown(null);
      try {
        window.localStorage.setItem(AUTOPLAY_STORAGE_KEY, next ? "1" : "0");
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }

  function handleUnmute() {
    try {
      playerRef.current?.unMute();
      playerRef.current?.setVolume(100);
      playerRef.current?.playVideo();
    } catch {
      // Ignore if player isn't ready
    }
    setAutoMuted(false);
  }

  function playNextNow() {
    if (!nextVideoId) return;
    setCountdown(null);
    router.push(`/watch?v=${nextVideoId}`);
  }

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

        <div className="relative aspect-video w-full overflow-hidden bg-black sm:rounded-xl">
          <div ref={containerRef} className="h-full w-full" />

          {autoMuted && (
            <button
              type="button"
              onClick={handleUnmute}
              className="absolute left-3 top-3 z-10 rounded-full bg-black/80 px-3.5 py-1.5 text-xs font-medium text-white backdrop-blur transition hover:bg-black"
            >
              Tap to unmute
            </button>
          )}

          {countdown !== null && nextVideoId && (
            <div className="absolute bottom-4 right-4 z-10 max-w-xs space-y-2 rounded-xl border border-zinc-700 bg-zinc-950/95 p-3.5 text-white shadow-xl backdrop-blur">
              <p className="text-[11px] font-medium uppercase tracking-wide text-zinc-400">
                Up next in {countdown}s
              </p>
              <p className="line-clamp-2 text-sm font-semibold">
                {nextVideoTitle || "Next video"}
              </p>
              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={playNextNow}
                  className="rounded-full bg-white px-3 py-1 text-xs font-semibold text-black transition hover:bg-zinc-200"
                >
                  Play now
                </button>
                <button
                  type="button"
                  onClick={() => setCountdown(null)}
                  className="rounded-full bg-zinc-800 px-3 py-1 text-xs font-medium text-zinc-200 transition hover:bg-zinc-700"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="relative flex flex-wrap items-center justify-between gap-2 px-3 text-xs text-[#aaaaaa] sm:px-0">
        <span>
          {embedHintBlocked
            ? "YouTube may restrict embedding for this video if the uploader disabled embeds."
            : mode === "nocookie"
            ? "Playing with privacy-enhanced embed."
            : "Playing with standard YouTube embed."}
        </span>

        <div className="flex flex-wrap items-center gap-2">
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

          <button
            type="button"
            onClick={() =>
              setMode((prev) => (prev === "nocookie" ? "standard" : "nocookie"))
            }
            className="rounded-full bg-[#272727] px-3 py-1.5 text-xs font-medium text-[#f1f1f1] transition hover:bg-[#3f3f3f]"
          >
            {mode === "nocookie"
              ? "Having trouble? Switch player"
              : "Switch back to privacy player"}
          </button>
        </div>
      </div>
    </div>
  );
}
