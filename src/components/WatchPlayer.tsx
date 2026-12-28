"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

const AUTOPLAY_STORAGE_KEY = "santube_autoplay";

interface YTPlayerInstance {
  playVideo: () => void;
  pauseVideo: () => void;
  seekTo?: (seconds: number, allowSeekAhead?: boolean) => void;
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

interface DocPipOptions {
  width?: number;
  height?: number;
}

interface DocPipApi {
  window?: Window | null;
  requestWindow: (opts?: DocPipOptions) => Promise<Window>;
}

declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
    documentPictureInPicture?: DocPipApi;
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
  const pipStartSecRef = useRef(0);
  const pipOpenedAtRef = useRef(0);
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
      const win = pipWindowRef.current;
      pipWindowRef.current = null;
      pipOpenedAtRef.current = 0;
      if (win && !win.closed) {
        try {
          win.close();
        } catch {
          // Ignore
        }
      }
      setInExternalPip(false);
      setInAppPip(false);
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

  function resumeMainFromPip() {
    const elapsedSec =
      pipOpenedAtRef.current > 0
        ? Math.floor((Date.now() - pipOpenedAtRef.current) / 1000)
        : 0;
    const resumeSec = pipStartSecRef.current + Math.max(0, elapsedSec);
    pipOpenedAtRef.current = 0;

    if (playerRef.current) {
      try {
        if (resumeSec > 0 && typeof playerRef.current.seekTo === "function") {
          playerRef.current.seekTo(resumeSec, true);
        }
        playerRef.current.playVideo();
      } catch {
        // Ignore
      }
    }
  }

  function closeExternalPip() {
    const win = pipWindowRef.current;
    pipWindowRef.current = null;
    if (win && !win.closed) {
      try {
        win.close();
      } catch {
        // Ignore
      }
    }
    setInExternalPip(false);
    resumeMainFromPip();
  }

  async function togglePictureInPicture() {
    if (inExternalPip) {
      closeExternalPip();
      return;
    }
    if (inAppPip) {
      setInAppPip(false);
      return;
    }

    // 1. Try true always-on-top OS floating window (Chrome / Edge / Brave desktop)
    const docPip = window.documentPictureInPicture;
    if (docPip && typeof docPip.requestWindow === "function") {
      try {
        if (docPip.window && !docPip.window.closed) {
          docPip.window.close();
        }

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
        pipStartSecRef.current = startSec;
        pipOpenedAtRef.current = Date.now();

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
          origin: window.location.origin,
        });
        if (startSec > 0) pipParams.set("start", String(startSec));

        const pipIframe = pipWin.document.createElement("iframe");
        pipIframe.src = `https://www.youtube.com/embed/${videoId}?${pipParams.toString()}`;
        pipIframe.title = titleRef.current || "SanTube PiP";
        pipIframe.allow =
          "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen; web-share";
        pipIframe.referrerPolicy = "strict-origin-when-cross-origin";
        pipIframe.allowFullscreen = true;
        pipIframe.style.width = "100%";
        pipIframe.style.height = "100%";
        pipIframe.style.border = "0";
        pipIframe.style.display = "block";
        pipWin.document.body.appendChild(pipIframe);

        setInExternalPip(true);

        pipWin.addEventListener(
          "pagehide",
          () => {
            if (!pipWindowRef.current) return;
            pipWindowRef.current = null;
            setInExternalPip(false);
            resumeMainFromPip();
          },
          { once: true }
        );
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

        <div
          className={
            inAppPip
              ? "relative aspect-video w-full bg-black sm:rounded-xl"
              : "relative aspect-video w-full overflow-hidden bg-black sm:rounded-xl"
          }
        >
          {/* Keep player container at stable tree position so toggling mini-player never reloads iframe */}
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
                  aria-label="Restore player"
                  title="Restore player"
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
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 overflow-hidden bg-zinc-950/95 p-4 text-center sm:rounded-xl">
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
            aria-label={pipActive ? "Exit Picture-in-Picture" : "Picture-in-Picture"}
            title={pipActive ? "Exit Picture-in-Picture" : "Picture-in-Picture"}
            className={`flex h-8 w-8 items-center justify-center rounded-full transition ${
              pipActive
                ? "bg-white text-black hover:bg-zinc-200"
                : "bg-[#272727] text-[#f1f1f1] hover:bg-[#3f3f3f]"
            }`}
          >
            {pipActive ? (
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
                <path d="M12 12L8 8m0 0v3m0-3h3" />
                <rect
                  x="13"
                  y="13"
                  width="6"
                  height="4"
                  rx="0.8"
                  fill="currentColor"
                  stroke="none"
                  opacity="0.35"
                />
              </svg>
            ) : (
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
            )}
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
