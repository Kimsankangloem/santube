"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";

const AUTOPLAY_STORAGE_KEY = "santube_autoplay";

interface YTPlayerInstance {
  playVideo: () => void;
  pauseVideo: () => void;
  seekTo?: (seconds: number, allowSeekAhead?: boolean) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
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

export interface MiniPlayerVideo {
  videoId: string;
  title: string;
  thumbnailUrl?: string;
  nextVideoId?: string;
  nextVideoTitle?: string;
}

type PlayerMode = "docked" | "mini" | "external";
type Corner = "br" | "bl" | "tr" | "tl";

interface SlotRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

interface MiniPlayerContextValue {
  activeVideoId: string | null;
  mode: PlayerMode;
  autoplay: boolean;
  supportsExternalPip: boolean;
  dockDragging: boolean;
  registerWatchSlot: (el: HTMLDivElement, meta: MiniPlayerVideo) => void;
  updateActiveMeta: (meta: MiniPlayerVideo) => void;
  unregisterWatchSlot: (videoId: string) => void;
  toggleAutoplay: () => void;
  minimizeToCorner: () => void;
  toggleExternalPip: () => Promise<void>;
  closePlayer: () => void;
  onDockDragStart: (e: ReactPointerEvent<HTMLElement>) => void;
  onDockDragMove: (e: ReactPointerEvent<HTMLElement>) => void;
  onDockDragEnd: (e: ReactPointerEvent<HTMLElement>) => void;
  onDockDragCancel: (e: ReactPointerEvent<HTMLElement>) => void;
}

const MiniPlayerContext = createContext<MiniPlayerContextValue | null>(null);

export function useMiniPlayer() {
  const ctx = useContext(MiniPlayerContext);
  if (!ctx) {
    throw new Error("useMiniPlayer must be used inside MiniPlayerProvider");
  }
  return ctx;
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

const CORNER_CLASSES: Record<Corner, string> = {
  br: "bottom-[calc(4.25rem+env(safe-area-inset-bottom))] right-3 md:bottom-5 md:right-5",
  bl: "bottom-[calc(4.25rem+env(safe-area-inset-bottom))] left-3 md:bottom-5 md:left-5",
  tr: "top-[calc(4rem+env(safe-area-inset-top))] right-3 md:top-[4.5rem] md:right-5",
  tl: "top-[calc(4rem+env(safe-area-inset-top))] left-3 md:top-[4.5rem] md:left-5",
};

const DOCK_MINIMIZE_DISTANCE = 95;
const DOCK_MINIMIZE_FLICK_DISTANCE = 42;
const DOCK_MINIMIZE_FLICK_VELOCITY = 0.45;

export function MiniPlayerProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [video, setVideo] = useState<MiniPlayerVideo | null>(null);
  const [mode, setMode] = useState<PlayerMode>("docked");
  const [corner, setCorner] = useState<Corner>("br");
  const [slotRect, setSlotRect] = useState<SlotRect | null>(null);
  const [autoplay, setAutoplay] = useState(true);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isEnded, setIsEnded] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [autoMuted, setAutoMuted] = useState(false);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [supportsExternalPip, setSupportsExternalPip] = useState(false);
  const [dockDragging, setDockDragging] = useState(false);

  const frameWrapperRef = useRef<HTMLDivElement | null>(null);
  const playerHostRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<YTPlayerInstance | null>(null);
  const watchSlotRef = useRef<HTMLDivElement | null>(null);
  const pipWindowRef = useRef<Window | null>(null);
  const pipStartSecRef = useRef(0);
  const pipOpenedAtRef = useRef(0);
  const lastNonWatchUrlRef = useRef("");
  const pendingUnregisterTimerRef = useRef<number | null>(null);
  const fallbackTimerRef = useRef<number | null>(null);
  const snapBackTimerRef = useRef<number | null>(null);
  const resizeObserverRef = useRef<ResizeObserver | null>(null);
  const shouldPopMiniRef = useRef(false);

  const videoRef = useRef<MiniPlayerVideo | null>(null);
  const modeRef = useRef<PlayerMode>("docked");
  const autoplayRef = useRef(true);
  const isPlayingRef = useRef(false);

  const miniDragRef = useRef({
    active: false,
    startX: 0,
    startY: 0,
    moved: false,
  });

  const dockDragRef = useRef({
    active: false,
    startX: 0,
    startY: 0,
    lastY: 0,
    lastTime: 0,
    velocityY: 0,
    dy: 0,
    moved: false,
  });

  useEffect(() => {
    videoRef.current = video;
  }, [video]);

  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);

  useEffect(() => {
    autoplayRef.current = autoplay;
  }, [autoplay]);

  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(AUTOPLAY_STORAGE_KEY);
      if (saved === "0" || saved === "false") {
        setAutoplay(false);
      }
    } catch {
      // Ignore storage errors
    }

    setSupportsExternalPip(
      typeof window.documentPictureInPicture?.requestWindow === "function"
    );

    // Pre-warm YouTube IFrame API when browser is idle so first video starts faster
    const timer = window.setTimeout(() => {
      loadYouTubeIframeApi().catch(() => {
        // Non-fatal; will retry on video open
      });
    }, 1200);

    return () => window.clearTimeout(timer);
  }, []);

  const syncProgress = useCallback(() => {
    const player = playerRef.current;
    if (!player) return;
    try {
      const duration =
        typeof player.getDuration === "function" ? player.getDuration() : 0;
      const current =
        typeof player.getCurrentTime === "function"
          ? player.getCurrentTime()
          : 0;
      if (duration > 0 && Number.isFinite(current)) {
        const pct = Math.min(100, Math.max(0, (current / duration) * 100));
        setProgressPct(pct);
      }
    } catch {
      // Ignore if player is still settling
    }
  }, []);

  // Poll progress smoothly for the mini-player bottom red bar
  const activeVideoId = video?.videoId || null;

  useEffect(() => {
    if (mode !== "mini" || !activeVideoId) return;
    syncProgress();
    if (!isPlaying || isEnded) return;
    const id = window.setInterval(syncProgress, 250);
    return () => window.clearInterval(id);
  }, [mode, activeVideoId, isPlaying, isEnded, syncProgress]);

  // Animate mini-player snapping smoothly into its corner
  useEffect(() => {
    if (mode !== "mini" || !shouldPopMiniRef.current) return;
    shouldPopMiniRef.current = false;
    const el = frameWrapperRef.current;
    if (!el || typeof el.animate !== "function") return;
    try {
      el.animate(
        [
          { transform: "translate3d(0, -18px, 0) scale(0.86)", opacity: 0.75 },
          { transform: "translate3d(0, 0, 0) scale(1)", opacity: 1 },
        ],
        {
          duration: 200,
          easing: "cubic-bezier(0.2, 0.9, 0.25, 1)",
        }
      );
    } catch {
      // Ignore if animation API unavailable
    }
  }, [mode]);

  // Remember the feed page the user came from before opening /watch
  useEffect(() => {
    function handleDocumentClick(e: MouseEvent) {
      if (window.location.pathname === "/watch") return;
      const target = e.target as Element | null;
      const anchor = target?.closest?.("a[href]");
      if (!anchor) return;
      const href = anchor.getAttribute("href") || "";
      if (href.startsWith("/watch")) {
        lastNonWatchUrlRef.current =
          window.location.pathname + window.location.search;
      }
    }
    document.addEventListener("click", handleDocumentClick, true);
    return () =>
      document.removeEventListener("click", handleDocumentClick, true);
  }, []);

  const clearInlineDockStyles = useCallback(() => {
    if (snapBackTimerRef.current !== null) {
      window.clearTimeout(snapBackTimerRef.current);
      snapBackTimerRef.current = null;
    }
    const el = frameWrapperRef.current;
    if (!el) return;
    el.style.transform = "";
    el.style.transition = "";
    el.style.borderRadius = "";
    el.style.boxShadow = "";
    el.style.transformOrigin = "";
    el.style.willChange = "";
  }, []);

  const measureSlot = useCallback(() => {
    if (dockDragRef.current.active) return;
    const el = watchSlotRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;

    const next: SlotRect = {
      top: Math.round(rect.top + window.scrollY),
      left: Math.round(rect.left + window.scrollX),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    };

    setSlotRect((prev) => {
      if (
        prev &&
        prev.top === next.top &&
        prev.left === next.left &&
        prev.width === next.width &&
        prev.height === next.height
      ) {
        return prev;
      }
      return next;
    });
  }, []);

  const disconnectObservers = useCallback(() => {
    if (resizeObserverRef.current) {
      resizeObserverRef.current.disconnect();
      resizeObserverRef.current = null;
    }
  }, []);

  const attachSlotObservers = useCallback(
    (el: HTMLDivElement) => {
      disconnectObservers();
      measureSlot();
      if (typeof ResizeObserver !== "undefined") {
        const ro = new ResizeObserver(() => measureSlot());
        ro.observe(el);
        if (el.parentElement) {
          ro.observe(el.parentElement);
        }
        resizeObserverRef.current = ro;
      }
    },
    [disconnectObservers, measureSlot]
  );

  useEffect(() => {
    if (mode !== "docked") return;
    const onResize = () => measureSlot();
    window.addEventListener("resize", onResize, { passive: true });
    window.addEventListener("orientationchange", onResize, { passive: true });
    const rafId = window.requestAnimationFrame(measureSlot);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("orientationchange", onResize);
      window.cancelAnimationFrame(rafId);
    };
  }, [mode, video?.videoId, measureSlot]);

  const resumeMainFromExternalPip = useCallback(() => {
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
        // Ignore if player is still settling
      }
    }
  }, []);

  const closeExternalPipWindow = useCallback(() => {
    const win = pipWindowRef.current;
    pipWindowRef.current = null;
    if (win && !win.closed) {
      try {
        win.close();
      } catch {
        // Ignore
      }
    }
  }, []);

  const closePlayer = useCallback(() => {
    closeExternalPipWindow();
    clearInlineDockStyles();
    dockDragRef.current.active = false;
    setDockDragging(false);
    pipOpenedAtRef.current = 0;
    disconnectObservers();
    watchSlotRef.current = null;
    setCountdown(null);
    setAutoMuted(false);
    setIsPlaying(false);
    setIsEnded(false);
    setProgressPct(0);
    setSlotRect(null);
    setMode("docked");
    setVideo(null);
  }, [closeExternalPipWindow, clearInlineDockStyles, disconnectObservers]);

  const registerWatchSlot = useCallback(
    (el: HTMLDivElement, meta: MiniPlayerVideo) => {
      if (pendingUnregisterTimerRef.current !== null) {
        window.clearTimeout(pendingUnregisterTimerRef.current);
        pendingUnregisterTimerRef.current = null;
      }

      clearInlineDockStyles();
      setDockDragging(false);
      watchSlotRef.current = el;
      attachSlotObservers(el);

      const current = videoRef.current;
      const isSameVideo = current?.videoId === meta.videoId;

      if (!isSameVideo) {
        if (pipWindowRef.current && !pipWindowRef.current.closed) {
          closeExternalPipWindow();
        }
        pipOpenedAtRef.current = 0;
        setCountdown(null);
        setAutoMuted(false);
        setIsPlaying(false);
        setIsEnded(false);
        setProgressPct(0);
        setVideo(meta);
        setMode("docked");
        return;
      }

      setVideo((prev) =>
        prev
          ? {
              ...prev,
              title: meta.title,
              thumbnailUrl: meta.thumbnailUrl,
              nextVideoId: meta.nextVideoId,
              nextVideoTitle: meta.nextVideoTitle,
            }
          : meta
      );

      if (pipWindowRef.current && !pipWindowRef.current.closed) {
        setMode("external");
      } else {
        setMode("docked");
      }
    },
    [attachSlotObservers, clearInlineDockStyles, closeExternalPipWindow]
  );

  const updateActiveMeta = useCallback((meta: MiniPlayerVideo) => {
    setVideo((prev) => {
      if (!prev || prev.videoId !== meta.videoId) return prev;
      if (
        prev.title === meta.title &&
        prev.thumbnailUrl === meta.thumbnailUrl &&
        prev.nextVideoId === meta.nextVideoId &&
        prev.nextVideoTitle === meta.nextVideoTitle
      ) {
        return prev;
      }
      return {
        ...prev,
        title: meta.title,
        thumbnailUrl: meta.thumbnailUrl,
        nextVideoId: meta.nextVideoId,
        nextVideoTitle: meta.nextVideoTitle,
      };
    });
  }, []);

  const unregisterWatchSlot = useCallback(
    (videoId: string) => {
      if (pendingUnregisterTimerRef.current !== null) {
        window.clearTimeout(pendingUnregisterTimerRef.current);
      }

      pendingUnregisterTimerRef.current = window.setTimeout(() => {
        pendingUnregisterTimerRef.current = null;
        if (videoRef.current?.videoId !== videoId) return;
        if (window.location.pathname === "/watch") return;

        clearInlineDockStyles();
        setDockDragging(false);
        disconnectObservers();
        watchSlotRef.current = null;

        if (pipWindowRef.current && !pipWindowRef.current.closed) {
          setMode("external");
          return;
        }

        if (modeRef.current === "mini") return;

        if (isPlayingRef.current) {
          shouldPopMiniRef.current = true;
          setCountdown(null);
          setMode("mini");
        } else {
          closePlayer();
        }
      }, 0);
    },
    [clearInlineDockStyles, disconnectObservers, closePlayer]
  );

  // Mount / destroy the single persistent YouTube iframe only when videoId changes
  useEffect(() => {
    const host = playerHostRef.current;
    if (!host) return;

    if (!activeVideoId) {
      if (fallbackTimerRef.current !== null) {
        window.clearTimeout(fallbackTimerRef.current);
        fallbackTimerRef.current = null;
      }
      if (playerRef.current) {
        try {
          playerRef.current.destroy();
        } catch {
          // Ignore teardown errors
        }
        playerRef.current = null;
      }
      host.innerHTML = "";
      return;
    }

    let cancelled = false;
    let hasStarted = false;
    setAutoMuted(false);
    setCountdown(null);
    setIsEnded(false);
    setProgressPct(0);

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
    iframe.id = `santube-player-${activeVideoId}`;
    iframe.src = `https://www.youtube.com/embed/${activeVideoId}?${params.toString()}`;
    iframe.title = videoRef.current?.title || "SanTube player";
    iframe.allow =
      "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share";
    iframe.referrerPolicy = "strict-origin-when-cross-origin";
    iframe.allowFullscreen = true;
    iframe.loading = "eager";
    iframe.className = "h-full w-full border-0";

    host.innerHTML = "";
    host.appendChild(iframe);

    loadYouTubeIframeApi()
      .then((YT) => {
        if (cancelled || !playerHostRef.current) return;

        const player = new YT.Player(iframe, {
          events: {
            onReady: (event) => {
              if (cancelled) return;
              try {
                const state = event.target.getPlayerState();
                if (state === 1) {
                  hasStarted = true;
                  setIsPlaying(true);
                  setIsEnded(false);
                  syncProgress();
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
                if (pipWindowRef.current && !pipWindowRef.current.closed) return;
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
                setIsPlaying(true);
                setIsEnded(false);
                clearFallbackTimer();
                syncProgress();
                try {
                  if (!event.target.isMuted()) {
                    setAutoMuted(false);
                  }
                } catch {
                  // Ignore
                }
              } else if (event.data === 2) {
                setIsPlaying(false);
                syncProgress();
              } else if (event.data === 0) {
                setIsPlaying(false);
                setIsEnded(true);
                setProgressPct(100);
              } else if (event.data === 5) {
                setIsPlaying(false);
                setIsEnded(false);
                setProgressPct(0);
              }

              if (
                event.data === 0 &&
                autoplayRef.current &&
                modeRef.current === "docked" &&
                videoRef.current?.nextVideoId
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
      host.innerHTML = "";
    };
  }, [activeVideoId, syncProgress]);

  useEffect(() => {
    if (countdown === null) return;
    const nextId = video?.nextVideoId;
    if (!autoplay || !nextId || mode !== "docked") {
      setCountdown(null);
      return;
    }

    if (countdown <= 0) {
      setCountdown(null);
      router.push(`/watch?v=${nextId}`);
      return;
    }

    const timer = window.setTimeout(() => {
      setCountdown((prev) => (prev === null ? null : prev - 1));
    }, 1000);

    return () => window.clearTimeout(timer);
  }, [countdown, autoplay, video?.nextVideoId, mode, router]);

  const toggleAutoplay = useCallback(() => {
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
  }, []);

  const minimizeToCorner = useCallback(() => {
    if (!videoRef.current) return;
    clearInlineDockStyles();
    dockDragRef.current.active = false;
    setDockDragging(false);
    if (pipWindowRef.current && !pipWindowRef.current.closed) {
      closeExternalPipWindow();
    }
    pipOpenedAtRef.current = 0;
    disconnectObservers();
    watchSlotRef.current = null;
    shouldPopMiniRef.current = true;
    setCountdown(null);
    setMode("mini");

    if (window.location.pathname === "/watch") {
      if (lastNonWatchUrlRef.current) {
        router.back();
      } else {
        router.push("/");
      }
    }
  }, [
    clearInlineDockStyles,
    closeExternalPipWindow,
    disconnectObservers,
    router,
  ]);

  const toggleExternalPip = useCallback(async () => {
    const current = videoRef.current;
    if (!current) return;

    if (pipWindowRef.current && !pipWindowRef.current.closed) {
      closeExternalPipWindow();
      if (watchSlotRef.current) {
        setMode("docked");
        resumeMainFromExternalPip();
      } else {
        setMode("mini");
        resumeMainFromExternalPip();
      }
      return;
    }

    const docPip = window.documentPictureInPicture;
    if (!docPip || typeof docPip.requestWindow !== "function") {
      minimizeToCorner();
      return;
    }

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

      pipWin.document.title = current.title || "SanTube PiP";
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
      pipIframe.src = `https://www.youtube.com/embed/${current.videoId}?${pipParams.toString()}`;
      pipIframe.title = current.title || "SanTube PiP";
      pipIframe.allow =
        "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen; web-share";
      pipIframe.referrerPolicy = "strict-origin-when-cross-origin";
      pipIframe.allowFullscreen = true;
      pipIframe.style.width = "100%";
      pipIframe.style.height = "100%";
      pipIframe.style.border = "0";
      pipIframe.style.display = "block";

      pipWin.document.body.appendChild(pipIframe);
      setCountdown(null);
      setMode("external");

      pipWin.addEventListener(
        "pagehide",
        () => {
          if (!pipWindowRef.current) return;
          pipWindowRef.current = null;
          if (watchSlotRef.current && window.location.pathname === "/watch") {
            setMode("docked");
            resumeMainFromExternalPip();
          } else {
            pipOpenedAtRef.current = 0;
            closePlayer();
          }
        },
        { once: true }
      );
    } catch {
      minimizeToCorner();
    }
  }, [
    closeExternalPipWindow,
    closePlayer,
    minimizeToCorner,
    resumeMainFromExternalPip,
  ]);

  // --- Pull down from top to turn into floating mini-player ---
  const onDockDragStart = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => {
      if (modeRef.current !== "docked" || !videoRef.current) return;
      if (e.pointerType === "mouse" && e.button !== 0) return;

      if (snapBackTimerRef.current !== null) {
        window.clearTimeout(snapBackTimerRef.current);
        snapBackTimerRef.current = null;
      }

      const now = performance.now();
      dockDragRef.current = {
        active: true,
        startX: e.clientX,
        startY: e.clientY,
        lastY: e.clientY,
        lastTime: now,
        velocityY: 0,
        dy: 0,
        moved: false,
      };

      const el = frameWrapperRef.current;
      if (el) {
        el.style.transition = "none";
        el.style.transformOrigin = "center top";
        el.style.willChange = "transform, border-radius";
      }

      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if pointer capture isn't supported
      }
    },
    []
  );

  const onDockDragMove = useCallback((e: ReactPointerEvent<HTMLElement>) => {
    const drag = dockDragRef.current;
    if (!drag.active) return;

    const rawDx = e.clientX - drag.startX;
    const rawDy = e.clientY - drag.startY;
    const dy = Math.max(0, rawDy);
    const dx = rawDx * 0.25;

    const now = performance.now();
    const dt = now - drag.lastTime;
    if (dt > 0) {
      drag.velocityY = (e.clientY - drag.lastY) / dt;
    }
    drag.lastY = e.clientY;
    drag.lastTime = now;
    drag.dy = dy;

    if (!drag.moved && dy > 6) {
      drag.moved = true;
      setDockDragging(true);
    }

    const el = frameWrapperRef.current;
    if (el && drag.moved) {
      const progress = Math.min(1, dy / 260);
      const scale = 1 - progress * 0.42;
      const radius = Math.round(progress * 18);
      el.style.transform = `translate3d(${dx}px, ${dy}px, 0) scale(${scale})`;
      el.style.borderRadius = `${radius}px`;
      el.style.boxShadow =
        progress > 0.04 ? "0 16px 40px rgba(0, 0, 0, 0.68)" : "";
    }
  }, []);

  const finishDockDrag = useCallback(
    (e: ReactPointerEvent<HTMLElement>, cancelled: boolean) => {
      const drag = dockDragRef.current;
      if (!drag.active) return;

      const { dy, velocityY, moved } = drag;
      drag.active = false;
      drag.moved = false;
      drag.dy = 0;
      drag.velocityY = 0;

      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore
      }

      const shouldMinimize =
        !cancelled &&
        moved &&
        (dy >= DOCK_MINIMIZE_DISTANCE ||
          (dy >= DOCK_MINIMIZE_FLICK_DISTANCE &&
            velocityY >= DOCK_MINIMIZE_FLICK_VELOCITY));

      if (shouldMinimize) {
        minimizeToCorner();
        return;
      }

      const el = frameWrapperRef.current;
      if (el && moved) {
        el.style.transition =
          "transform 220ms cubic-bezier(0.2, 0.9, 0.25, 1), border-radius 220ms ease, box-shadow 220ms ease";
        el.style.transform = "translate3d(0, 0, 0) scale(1)";
        el.style.borderRadius = "";
        el.style.boxShadow = "";
        snapBackTimerRef.current = window.setTimeout(() => {
          snapBackTimerRef.current = null;
          clearInlineDockStyles();
          setDockDragging(false);
        }, 230);
      } else {
        clearInlineDockStyles();
        setDockDragging(false);
      }
    },
    [clearInlineDockStyles, minimizeToCorner]
  );

  const onDockDragEnd = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => finishDockDrag(e, false),
    [finishDockDrag]
  );

  const onDockDragCancel = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => finishDockDrag(e, true),
    [finishDockDrag]
  );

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

  function handleMiniTogglePlay() {
    const player = playerRef.current;
    if (!player) return;

    try {
      const state = player.getPlayerState();

      if (state === 0 || isEnded) {
        player.seekTo?.(0, true);
        if (autoMuted) {
          player.unMute();
          player.setVolume(100);
          setAutoMuted(false);
        }
        player.playVideo();
        setIsEnded(false);
        setProgressPct(0);
        setIsPlaying(true);
        return;
      }

      if (state === 1 || state === 3) {
        player.pauseVideo();
        setIsPlaying(false);
        syncProgress();
      } else {
        if (autoMuted) {
          player.unMute();
          player.setVolume(100);
          setAutoMuted(false);
        }
        player.playVideo();
        setIsEnded(false);
        setIsPlaying(true);
      }
    } catch {
      // Ignore
    }
  }

  function expandToWatch() {
    const current = videoRef.current;
    if (!current) return;
    if (window.location.pathname !== "/watch") {
      lastNonWatchUrlRef.current =
        window.location.pathname + window.location.search;
    }
    router.push(`/watch?v=${current.videoId}`);
  }

  function handleMiniPointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    miniDragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      moved: false,
    };
    const el = frameWrapperRef.current;
    if (el) el.style.transition = "none";
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
  }

  function handleMiniPointerMove(e: ReactPointerEvent<HTMLDivElement>) {
    if (!miniDragRef.current.active) return;
    const dx = e.clientX - miniDragRef.current.startX;
    const dy = e.clientY - miniDragRef.current.startY;
    if (Math.hypot(dx, dy) > 8) {
      miniDragRef.current.moved = true;
    }
    const el = frameWrapperRef.current;
    if (el && miniDragRef.current.moved) {
      el.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
    }
  }

  function finishMiniDrag(
    e: ReactPointerEvent<HTMLDivElement>,
    cancelled: boolean
  ) {
    if (!miniDragRef.current.active) return;
    const moved = miniDragRef.current.moved;
    miniDragRef.current.active = false;
    miniDragRef.current.moved = false;

    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }

    const el = frameWrapperRef.current;
    if (!cancelled && moved && el) {
      const rect = el.getBoundingClientRect();
      const centerX = rect.left + rect.width / 2;
      const centerY = rect.top + rect.height / 2;
      const horizontal = centerX < window.innerWidth / 2 ? "l" : "r";
      const vertical = centerY < window.innerHeight / 2 ? "t" : "b";
      const nextCorner = `${vertical}${horizontal}` as Corner;
      el.style.transform = "";
      el.style.transition = "";
      setCorner(nextCorner);
      return;
    }

    if (el) {
      el.style.transform = "";
      el.style.transition = "";
    }

    if (!cancelled && !moved) {
      expandToWatch();
    }
  }

  const isDockedVisible = Boolean(video && mode === "docked" && slotRect);
  const isMiniVisible = Boolean(video && mode === "mini");

  const wrapperClassName = isMiniVisible
    ? `fixed z-[45] aspect-video w-[46vw] min-w-[180px] max-w-[232px] overflow-hidden rounded-xl bg-black shadow-[0_10px_28px_rgba(0,0,0,0.65)] ring-1 ring-white/10 sm:w-[272px] sm:max-w-none md:w-[320px] ${CORNER_CLASSES[corner]}`
    : isDockedVisible
      ? `absolute overflow-hidden bg-black sm:rounded-xl ${
          dockDragging ? "z-[45]" : "z-30"
        }`
      : "pointer-events-none fixed left-[-9999px] top-0 h-px w-px opacity-0";

  const wrapperStyle =
    isDockedVisible && slotRect
      ? {
          top: `${slotRect.top}px`,
          left: `${slotRect.left}px`,
          width: `${slotRect.width}px`,
          height: `${slotRect.height}px`,
        }
      : undefined;

  return (
    <MiniPlayerContext.Provider
      value={{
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
        closePlayer,
        onDockDragStart,
        onDockDragMove,
        onDockDragEnd,
        onDockDragCancel,
      }}
    >
      {children}

      {/* Single persistent player container - never unmounts when switching pages */}
      <div
        ref={frameWrapperRef}
        style={wrapperStyle}
        className={wrapperClassName}
      >
        <div ref={playerHostRef} className="h-full w-full" />

        {/* Narrow centered top-edge swipe zone so pulling down from top of video works too */}
        {isDockedVisible && (
          <div
            aria-hidden="true"
            onPointerDown={onDockDragStart}
            onPointerMove={onDockDragMove}
            onPointerUp={onDockDragEnd}
            onPointerCancel={onDockDragCancel}
            className="absolute left-1/4 right-1/4 top-0 z-20 h-7 cursor-grab touch-none select-none active:cursor-grabbing"
          />
        )}

        {/* Docked controls: unmute & autoplay countdown */}
        {isDockedVisible && autoMuted && (
          <button
            type="button"
            onClick={handleUnmute}
            className="absolute left-3 top-3 z-20 rounded-full bg-black/80 px-3.5 py-1.5 text-xs font-medium text-white backdrop-blur transition hover:bg-black"
          >
            Tap to unmute
          </button>
        )}

        {isDockedVisible && countdown !== null && video?.nextVideoId && (
          <div className="absolute bottom-4 right-4 z-20 max-w-xs space-y-2 rounded-xl border border-zinc-700 bg-zinc-950/95 p-3.5 text-white shadow-xl backdrop-blur">
            <p className="text-[11px] font-medium uppercase tracking-wide text-zinc-400">
              Up next in {countdown}s
            </p>
            <p className="line-clamp-2 text-sm font-semibold">
              {video.nextVideoTitle || "Next video"}
            </p>
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  const id = video.nextVideoId;
                  setCountdown(null);
                  if (id) router.push(`/watch?v=${id}`);
                }}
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

        {/* Mini-player drag/tap surface + YouTube-style overlay controls */}
        {isMiniVisible && (
          <>
            <div
              role="button"
              tabIndex={0}
              aria-label={`Return to ${video?.title || "video"}`}
              onPointerDown={handleMiniPointerDown}
              onPointerMove={handleMiniPointerMove}
              onPointerUp={(e) => finishMiniDrag(e, false)}
              onPointerCancel={(e) => finishMiniDrag(e, true)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  expandToWatch();
                }
              }}
              className="absolute inset-0 z-10 cursor-grab touch-none select-none active:cursor-grabbing"
            />

            {/* Top-left: Play / Pause / Replay */}
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                handleMiniTogglePlay();
              }}
              aria-label={
                isEnded
                  ? "Replay video"
                  : isPlaying
                    ? "Pause video"
                    : "Play video"
              }
              className="absolute left-2 top-2 z-20 flex h-9 w-9 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur-[2px] transition hover:bg-black/80 active:scale-90"
            >
              {isEnded ? (
                <svg
                  viewBox="0 0 24 24"
                  className="h-[18px] w-[18px]"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.1"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
                  <path d="M3 3v5h5" />
                </svg>
              ) : isPlaying ? (
                <svg
                  viewBox="0 0 24 24"
                  className="h-[18px] w-[18px]"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <rect x="6.5" y="5" width="4" height="14" rx="1" />
                  <rect x="13.5" y="5" width="4" height="14" rx="1" />
                </svg>
              ) : (
                <svg
                  viewBox="0 0 24 24"
                  className="h-[18px] w-[18px] translate-x-[1px]"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <path d="M8 5.5v13l10.5-6.5L8 5.5z" />
                </svg>
              )}
            </button>

            {/* Top-right: Close (×) */}
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                closePlayer();
              }}
              aria-label="Close mini-player"
              className="absolute right-2 top-2 z-20 flex h-9 w-9 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur-[2px] transition hover:bg-black/80 active:scale-90"
            >
              <svg
                viewBox="0 0 24 24"
                className="h-[18px] w-[18px]"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />
              </svg>
            </button>

            {autoMuted && (
              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  handleUnmute();
                }}
                className="absolute bottom-2.5 left-2 z-20 rounded-full bg-black/70 px-2.5 py-1 text-[10px] font-medium text-white backdrop-blur-sm"
              >
                Unmute
              </button>
            )}

            {/* Flush bottom red progress bar */}
            <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 h-[3px] bg-white/25">
              <div
                className="h-full bg-[#ff0000] transition-[width] duration-200 ease-linear"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </>
        )}
      </div>
    </MiniPlayerContext.Provider>
  );
}
