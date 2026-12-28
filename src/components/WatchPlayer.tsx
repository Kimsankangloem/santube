"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

const AUTOPLAY_STORAGE_KEY = "santube_autoplay";

interface YTPlayerInstance {
  playVideo: () => void;
  pauseVideo: () => void;
  getCurrentTime: () => number;
  mute: () => void;
  unMute: () => void;
  isMuted: () => boolean;
  setVolume: (volume: number) => void;
  getPlayerState: () => number;
  destroy: () => void;
}

interface YTPlayerOptions {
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
  const [autoplay, setAutoplay] = useState(true);
  const [autoMuted, setAutoMuted] = useState(false);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [inAppPip, setInAppPip] = useState(false);
  const [inExternalPip, setInExternalPip] = useState(false);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<YTPlayerInstance | null>(null);
  const pipWindowRef = useRef<Window | null>(null);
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

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(AUTOPLAY_STORAGE_KEY);
      if (saved === "0" || saved === "false") {
        setAutoplay(false);
      }
    } catch {
      // Ignore storage errors
    }
  }, []);

  // Close any open floating PiP window when changing videos or unmounting
  useEffect(() => {
    return () => {
      if (pipWindowRef.current && !pipWindowRef.current.closed) {
        try {
          pipWindowRef.current.close();
        } catch {
          // Ignore
        }
      }
      pipWindowRef.current = null;
      setInExternalPip(false);
    };
  }, [videoId]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let cancelled = false;
    let hasStarted = false;
    setAutoMuted(false);
    setCountdown(null);

    const clearFallbackTimer = () => {
      if (fallbackTimerRef.current !== null) {
        window.clearTimeout(fallbackTimerRef.current);
        fallbackTimerRef.current = null;
      }
    };

    const params = new URLSearchParams({
      autoplay: "1",
      playsinline: "1",
      rel: "0",
      enablejsapi: "1",
      origin: window.location.origin,
    });

    const iframe = document.createElement("iframe");
    iframe.id = `santube-player-${videoId}`;
    iframe.src = `https://www.youtube.com/embed/${videoId}?${params.toString()}`;
    iframe.title = titleRef.current;
    iframe.allow =
      "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share";
    iframe.referrerPolicy = "strict-origin-when-cross-origin";
    iframe.allowFullscreen = true;
    iframe.className = "h-full w-full border-0";

    container.innerHTML = "";
    container.appendChild(iframe);

    loadYouTubeIframeApi()
      .then((YT) => {
        if (cancelled || !containerRef.current) return;

        const player = new YT.Player(iframe, {
          events: {
            onReady: (event) => {
              if (cancelled) return;

              try {
                const state = event.target.getPlayerState();
                if (state === 1) {
                  hasStarted = true;
                  return;
                }
                if (state !== 3) {
                  event.target.playVideo();
                }
              } catch {
                // Ignore if player is still settling
              }

              clearFallbackTimer();
              fallbackTimerRef.current = window.setTimeout(() => {
                if (cancelled || hasStarted || !playerRef.current) return;
                try {
                  const state = playerRef.current.getPlayerState();
                  if (state !== 1 && state !== 3) {
                    playerRef.current.mute();
                    playerRef.current.playVideo();
                    setAutoMuted(true);
                  }
                } catch {
                  // Ignore if torn down
                }
              }, 1500);
            },
            onStateChange: (event) => {
              if (cancelled) return;

              if (event.data === 1) {
                hasStarted = true;
                clearFallbackTimer();
                try {
                  if (!event.target.isMuted()) {
                    setAutoMuted(false);
                  }
                } catch {
                  // Ignore
                }
              }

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
      })
      .catch(() => {
        // Direct iframe above keeps playing if the API script is blocked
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
  }, [videoId]);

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
      // Ignore
    }
    setAutoMuted(false);
  }

  function playNextNow() {
    if (!nextVideoId) return;
    setCountdown(null);
    router.push(`/watch?v=${nextVideoId}`);
  }

  function closeExternalPip() {
    if (pipWindowRef.current && !pipWindowRef.current.closed) {
      try {
        pipWindowRef.current.close();
      } catch {
        // Ignore
      }
    }
    pipWindowRef.current = null;
    setInExternalPip(false);
  }

  async function togglePictureInPicture() {
    // Close active PiP if already open
    if (inExternalPip) {
      closeExternalPip();
      return;
    }
    if (inAppPip) {
      setInAppPip(false);
      return;
    }

    // 1. Try true always-on-top OS floating window (Chrome / Edge / Brave desktop)
    const docPip = (
      window as unknown as {
        documentPictureInPicture?: {
          requestWindow: (opts?: {
            width?: number;
            height?: number;
          }) => Promise<Window>;
        };
      }
    ).documentPictureInPicture;

    if (docPip?.requestWindow) {
      try {
        let startSec = 0;
        try {
          startSec = Math.floor(playerRef.current?.getCurrentTime?.() || 0);
          playerRef.current?.pauseVideo?.();
        } catch {
          // Ignore if player isn't ready
        }

        const pipWin = await docPip.requestWindow({
          width: 480,
          height: 270,
        });
        pipWindowRef.current = pipWin;
        pipWin.document.title = titleRef.current || "SanTube PiP";
        pipWin.document.documentElement.style.height = "100%";
        pipWin.document.body.style.margin = "0";
        pipWin.document.body.style.padding = "0";
        pipWin.document.body.style.height = "100%";
        pipWin.document.body.style.background = "#000";
        pipWin.document.body.style.overflow = "hidden";

        const pipParams = new URLSearchParams({
          autoplay: "1",
          playsinline: "1",
          rel: "0",
        });
        if (startSec > 0) pipParams.set("start", String(startSec));

        const pipIframe = pipWin.document.createElement("iframe");
        pipIframe.src = `https://www.youtube.com/embed/${videoId}?${pipParams.toString()}`;
        pipIframe.title = titleRef.current || "SanTube PiP";
        pipIframe.allow =
          "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share";
        pipIframe.referrerPolicy = "strict-origin-when-cross-origin";
        pipIframe.allowFullscreen = true;
        pipIframe.style.width = "100%";
        pipIframe.style.height = "100%";
        pipIframe.style.border = "0";
        pipIframe.style.display = "block";
        pipWin.document.body.appendChild(pipIframe);

        setInExternalPip(true);

        pipWin.addEventListener("pagehide", () => {
          pipWindowRef.current = null;
          setInExternalPip(false);
        });
        return;
      } catch {
        // Fall through to in-app floating mini-player
      }
    }

    // 2. Fallback: seamless in-app floating mini-player (Safari, mobile, Firefox)
    setInAppPip(true);
  }

  const pipActive = inExternalPip || inAppPip;

  return (
    <div className="space-y-2.5">
      <div className="relative">
        {thumbnailUrl && !inAppPip && (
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
          {/* Keep the player frame at a stable position so toggling mini-player never reloads it */}
          <div
            className={
              inAppPip
                ? "fixed bottom-4 right-4 z-50 w-72 overflow-hidden rounded-xl border border-zinc-700 bg-black shadow-2xl sm:w-96"
                : "relative h-full w-full"
            }
          >
            {inAppPip && (
              <div className="flex items-center justify-between bg-zinc-900 px-3 py-1.5 text-[11px] text-zinc-200">
                <span className="truncate pr-2 font-medium">{title}</span>
                <button
                  type="button"
                  onClick={() => setInAppPip(false)}
                  className="shrink-0 rounded bg-zinc-800 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-zinc-700"
                >
                  Restore
                </button>
              </div>
            )}

            <div className={inAppPip ? "relative aspect-video w-full" : "relative h-full w-full"}>
              <div ref={containerRef} className="h-full w-full" />

              {autoMuted && !inExternalPip && (
                <button
                  type="button"
                  onClick={handleUnmute}
                  className="absolute left-3 top-3 z-10 rounded-full bg-black/80 px-3.5 py-1.5 text-xs font-medium text-white backdrop-blur transition hover:bg-black"
                >
                  Tap to unmute
                </button>
              )}

              {countdown !== null && nextVideoId && !inExternalPip && (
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

          {pipActive && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-zinc-950/95 p-4 text-center">
              <p className="text-sm font-medium text-zinc-200">
                {inExternalPip
                  ? "Playing in Picture-in-Picture window"
                  : "Playing in floating mini-player"}
              </p>
              <button
                type="button"
                onClick={() =>
                  inExternalPip ? closeExternalPip() : setInAppPip(false)
                }
                className="rounded-full bg-white px-4 py-1.5 text-xs font-semibold text-black transition hover:bg-zinc-200"
              >
                Return to player
              </button>
            </div>
          )}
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
          <button
            type="button"
            onClick={togglePictureInPicture}
            className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition ${
              pipActive
                ? "bg-white text-black hover:bg-zinc-200"
                : "bg-[#272727] text-[#f1f1f1] hover:bg-[#3f3f3f]"
            }`}
          >
            <span>{pipActive ? "Exit PiP" : "Picture-in-Picture"}</span>
          </button>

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
