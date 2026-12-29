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
import { usePathname, useRouter } from "next/navigation";

const AUTOPLAY_STORAGE_KEY = "santube_autoplay";

interface YTPlayerInstance {
  playVideo: () => void;
  pauseVideo: () => void;
  loadVideoById?: (videoId: string, startSeconds?: number) => void;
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
  isMuted: boolean;
  supportsExternalPip: boolean;
  dockDragging: boolean;
  playVideoInGesture: (meta: MiniPlayerVideo) => void;
  registerWatchSlot: (el: HTMLDivElement, meta: MiniPlayerVideo) => void;
  updateActiveMeta: (meta: MiniPlayerVideo) => void;
  unregisterWatchSlot: (videoId: string) => void;
  toggleAutoplay: () => void;
  toggleMute: () => void;
  minimizeToCorner: () => void;
  toggleExternalPip: () => Promise<void>;
  closePlayer: () => void;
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

function isTouchMobile(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(pointer: coarse)").matches
  );
}

function buildEmbedUrl(videoId: string, startSec = 0, muted = false): string {
  const params = new URLSearchParams({
    autoplay: "1",
    playsinline: "1",
    rel: "0",
    controls: "1",
    iv_load_policy: "3",
    enablejsapi: "1",
    origin: typeof window !== "undefined" ? window.location.origin : "",
  });
  if (muted) {
    params.set("mute", "1");
  }
  if (startSec > 0) {
    params.set("start", String(Math.floor(startSec)));
  }
  return `https://www.youtube.com/embed/${videoId}?${params.toString()}`;
}

function isPlaceholderTitle(title?: string): boolean {
  return !title || title === "Loading video…";
}

function isFallbackThumb(url?: string): boolean {
  return Boolean(
    url && /^https:\/\/i\.ytimg\.com\/vi\/[^/]+\/hqdefault\.jpg$/.test(url)
  );
}

const CORNER_CLASSES: Record<Corner, string> = {
  br: "bottom-[calc(4.25rem+env(safe-area-inset-bottom))] right-3 md:bottom-5 md:right-5",
  bl: "bottom-[calc(4.25rem+env(safe-area-inset-bottom))] left-3 md:bottom-5 md:left-5",
  tr: "top-[calc(4rem+env(safe-area-inset-top))] right-3 md:top-[4.5rem] md:right-5",
  tl: "top-[calc(4rem+env(safe-area-inset-top))] left-3 md:top-[4.5rem] md:left-5",
};

const PREWARM_TIMEOUT_MS = 8000;
const COVER_SAFETY_MS = 2500;
const COVER_BLOCKED_MS = 900;

export function MiniPlayerProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const isWatchRoute = pathname === "/watch";

  const [video, setVideo] = useState<MiniPlayerVideo | null>(null);
  const [hasMountedPlayer, setHasMountedPlayer] = useState(false);
  const [mode, setMode] = useState<PlayerMode>("docked");
  const [corner, setCorner] = useState<Corner>("br");
  const [slotRect, setSlotRect] = useState<SlotRect | null>(null);
  const [isMobileViewport, setIsMobileViewport] = useState(false);
  const [autoplay, setAutoplay] = useState(true);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isEnded, setIsEnded] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [showLoadingCover, setShowLoadingCover] = useState(true);
  const [progressPct, setProgressPct] = useState(0);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [supportsExternalPip, setSupportsExternalPip] = useState(false);

  const frameWrapperRef = useRef<HTMLDivElement | null>(null);
  const playerHostRef = useRef<HTMLDivElement | null>(null);
  const iframeNodeRef = useRef<HTMLIFrameElement | null>(null);
  const playerRef = useRef<YTPlayerInstance | null>(null);
  const watchSlotRef = useRef<HTMLDivElement | null>(null);
  const pipWindowRef = useRef<Window | null>(null);
  const pipStartSecRef = useRef(0);
  const pipOpenedAtRef = useRef(0);
  const lastNonWatchUrlRef = useRef("");
  const pendingUnregisterTimerRef = useRef<number | null>(null);
  const prewarmTimerRef = useRef<number | null>(null);
  const coverTimerRef = useRef<number | null>(null);
  const resizeObserverRef = useRef<ResizeObserver | null>(null);
  const shouldPopMiniRef = useRef(false);
  const userMutedRef = useRef(false);
  const autoMutedRef = useRef(false);
  const mountedVideoIdRef = useRef<string | null>(null);
  const playerReadyRef = useRef(false);
  const apiFailedRef = useRef(false);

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
    const mq = window.matchMedia("(max-width: 639px)");
    const update = () => setIsMobileViewport(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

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

    const timer = window.setTimeout(() => {
      loadYouTubeIframeApi().catch(() => {
        // Non-fatal; retries on video open
      });
    }, 600);

    return () => window.clearTimeout(timer);
  }, []);

  const nextVideoId = video?.nextVideoId || null;
  useEffect(() => {
    if (!nextVideoId) return;
    try {
      router.prefetch(`/watch?v=${nextVideoId}`);
    } catch {
      // Ignore prefetch errors
    }
  }, [nextVideoId, router]);

  const clearPrewarmTimer = useCallback(() => {
    if (prewarmTimerRef.current !== null) {
      window.clearTimeout(prewarmTimerRef.current);
      prewarmTimerRef.current = null;
    }
  }, []);

  const clearCoverTimer = useCallback(() => {
    if (coverTimerRef.current !== null) {
      window.clearTimeout(coverTimerRef.current);
      coverTimerRef.current = null;
    }
  }, []);

  const scheduleCoverHide = useCallback(
    (delayMs = COVER_SAFETY_MS) => {
      clearCoverTimer();
      coverTimerRef.current = window.setTimeout(() => {
        coverTimerRef.current = null;
        setShowLoadingCover(false);
      }, delayMs);
    },
    [clearCoverTimer]
  );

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
      if (
        duration > 0 &&
        Number.isFinite(duration) &&
        Number.isFinite(current)
      ) {
        setProgressPct(Math.min(100, Math.max(0, (current / duration) * 100)));
      }
    } catch {
      // Ignore if player is still settling
    }
  }, []);

  const activeVideoId = video?.videoId || null;

  useEffect(() => {
    if (!activeVideoId || mode !== "mini") return;
    syncProgress();
    if (!isPlaying || isEnded) return;
    const id = window.setInterval(syncProgress, 250);
    return () => window.clearInterval(id);
  }, [mode, activeVideoId, isPlaying, isEnded, syncProgress]);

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
          duration: 180,
          easing: "cubic-bezier(0.2, 0.9, 0.25, 1)",
        }
      );
    } catch {
      // Ignore if animation API unavailable
    }
  }, [mode]);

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

  const measureSlot = useCallback(() => {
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
    if (mode !== "docked" || isMobileViewport || !isWatchRoute) return;
    const onResize = () => measureSlot();
    window.addEventListener("resize", onResize, { passive: true });
    window.addEventListener("orientationchange", onResize, { passive: true });
    const rafId = window.requestAnimationFrame(measureSlot);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("orientationchange", onResize);
      window.cancelAnimationFrame(rafId);
    };
  }, [mode, isMobileViewport, isWatchRoute, video?.videoId, measureSlot]);

  const ensureUnmuted = useCallback((player?: YTPlayerInstance | null) => {
    const target = player || playerRef.current;
    if (!target || userMutedRef.current || autoMutedRef.current) return;
    try {
      target.unMute();
      target.setVolume(100);
      setIsMuted(false);
    } catch {
      // Ignore if player is still settling
    }
  }, []);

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
        ensureUnmuted(playerRef.current);
        playerRef.current.playVideo();
      } catch {
        // Ignore if player is still settling
      }
    }
  }, [ensureUnmuted]);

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

  // Pause and hide off-screen instead of destroying the iframe so Safari keeps it warm
  const closePlayer = useCallback(() => {
    closeExternalPipWindow();
    clearPrewarmTimer();
    clearCoverTimer();
    try {
      playerRef.current?.pauseVideo?.();
    } catch {
      // Ignore if still settling
    }
    pipOpenedAtRef.current = 0;
    videoRef.current = null;
    isPlayingRef.current = false;
    disconnectObservers();
    watchSlotRef.current = null;
    setCountdown(null);
    setIsPlaying(false);
    setIsEnded(false);
    setShowLoadingCover(true);
    setProgressPct(0);
    setSlotRect(null);
    setMode("docked");
    setVideo(null);
  }, [
    closeExternalPipWindow,
    clearPrewarmTimer,
    clearCoverTimer,
    disconnectObservers,
  ]);

  const loadInGesture = useCallback(
    (meta: MiniPlayerVideo) => {
      if (!meta?.videoId) return;

      if (window.location.pathname !== "/watch") {
        lastNonWatchUrlRef.current =
          window.location.pathname + window.location.search;
      }

      if (pendingUnregisterTimerRef.current !== null) {
        window.clearTimeout(pendingUnregisterTimerRef.current);
        pendingUnregisterTimerRef.current = null;
      }

      const current = videoRef.current;

      if (current?.videoId === meta.videoId) {
        if (playerReadyRef.current && playerRef.current) {
          try {
            const state = playerRef.current.getPlayerState();
            if (state !== 1 && state !== 3 && state !== 0) {
              ensureUnmuted(playerRef.current);
              playerRef.current.playVideo();
            }
          } catch {
            // Ignore if settling
          }
        }
        return;
      }

      if (pipWindowRef.current && !pipWindowRef.current.closed) {
        closeExternalPipWindow();
        pipOpenedAtRef.current = 0;
      }

      if (modeRef.current !== "docked") {
        modeRef.current = "docked";
        setMode("docked");
      }

      clearPrewarmTimer();

      const nextMeta: MiniPlayerVideo = {
        videoId: meta.videoId,
        title: meta.title,
        thumbnailUrl:
          meta.thumbnailUrl ||
          `https://i.ytimg.com/vi/${meta.videoId}/hqdefault.jpg`,
        nextVideoId: meta.nextVideoId,
        nextVideoTitle: meta.nextVideoTitle,
      };

      videoRef.current = nextMeta;
      setHasMountedPlayer(true);
      setVideo(nextMeta);
      setIsPlaying(false);
      setIsEnded(false);
      setProgressPct(0);
      setCountdown(null);
      setShowLoadingCover(true);
      scheduleCoverHide(COVER_SAFETY_MS);

      if (iframeNodeRef.current) {
        iframeNodeRef.current.title = nextMeta.title;
      }

      if (window.location.pathname !== "/watch") {
        prewarmTimerRef.current = window.setTimeout(() => {
          prewarmTimerRef.current = null;
          if (
            !watchSlotRef.current &&
            window.location.pathname !== "/watch" &&
            modeRef.current === "docked"
          ) {
            closePlayer();
          }
        }, PREWARM_TIMEOUT_MS);
      }

      const player = playerRef.current;
      if (playerReadyRef.current && player) {
        try {
          if (userMutedRef.current || autoMutedRef.current) {
            player.mute();
            setIsMuted(true);
          } else {
            player.unMute();
            player.setVolume(100);
            setIsMuted(false);
          }
          player.loadVideoById?.(meta.videoId, 0);
          mountedVideoIdRef.current = meta.videoId;
          player.playVideo();
          return;
        } catch {
          // Fall through to Effect 2 / iframe src swap
        }
      }

      if (mountedVideoIdRef.current) {
        mountedVideoIdRef.current = meta.videoId;
      }

      if (apiFailedRef.current && iframeNodeRef.current) {
        iframeNodeRef.current.src = buildEmbedUrl(
          meta.videoId,
          0,
          autoMutedRef.current || userMutedRef.current
        );
      }
    },
    [
      clearPrewarmTimer,
      closeExternalPipWindow,
      closePlayer,
      ensureUnmuted,
      scheduleCoverHide,
    ]
  );

  const playVideoInGesture = useCallback(
    (meta: MiniPlayerVideo) => {
      loadInGesture(meta);
    },
    [loadInGesture]
  );

  const registerWatchSlot = useCallback(
    (el: HTMLDivElement, meta: MiniPlayerVideo) => {
      if (pendingUnregisterTimerRef.current !== null) {
        window.clearTimeout(pendingUnregisterTimerRef.current);
        pendingUnregisterTimerRef.current = null;
      }

      clearPrewarmTimer();
      watchSlotRef.current = el;
      attachSlotObservers(el);

      const current = videoRef.current;
      const isSameVideo = current?.videoId === meta.videoId;
      const alreadySwitchedInGesture =
        Boolean(current) &&
        !isSameVideo &&
        mountedVideoIdRef.current === meta.videoId;

      if (!isSameVideo && !alreadySwitchedInGesture) {
        if (pipWindowRef.current && !pipWindowRef.current.closed) {
          closeExternalPipWindow();
        }
        pipOpenedAtRef.current = 0;
        videoRef.current = meta;
        setHasMountedPlayer(true);
        setCountdown(null);
        setIsPlaying(false);
        setIsEnded(false);
        setProgressPct(0);
        setShowLoadingCover(true);
        scheduleCoverHide(COVER_SAFETY_MS);
        setVideo(meta);
        setMode("docked");

        const player = playerRef.current;
        if (playerReadyRef.current && player) {
          try {
            if (iframeNodeRef.current) {
              iframeNodeRef.current.title = meta.title;
            }
            if (userMutedRef.current || autoMutedRef.current) {
              player.mute();
              setIsMuted(true);
            } else {
              player.unMute();
              player.setVolume(100);
              setIsMuted(false);
            }
            mountedVideoIdRef.current = meta.videoId;
            player.loadVideoById?.(meta.videoId, 0);
            player.playVideo();
          } catch {
            // Ignore; fallback effect can retry if needed
          }
        }
        return;
      }

      setVideo((prev) => {
        if (!prev) return meta;
        const mergedTitle =
          isPlaceholderTitle(meta.title) && !isPlaceholderTitle(prev.title)
            ? prev.title
            : meta.title;
        const mergedThumb =
          prev.thumbnailUrl && isFallbackThumb(meta.thumbnailUrl)
            ? prev.thumbnailUrl
            : meta.thumbnailUrl || prev.thumbnailUrl;
        const nextMeta: MiniPlayerVideo = {
          ...prev,
          videoId: meta.videoId,
          title: mergedTitle,
          thumbnailUrl: mergedThumb,
          nextVideoId: meta.nextVideoId ?? prev.nextVideoId,
          nextVideoTitle: meta.nextVideoTitle ?? prev.nextVideoTitle,
        };
        videoRef.current = nextMeta;
        return nextMeta;
      });

      if (pipWindowRef.current && !pipWindowRef.current.closed) {
        setMode("external");
      } else {
        setMode("docked");
      }
    },
    [
      attachSlotObservers,
      clearPrewarmTimer,
      closeExternalPipWindow,
      scheduleCoverHide,
    ]
  );

  const updateActiveMeta = useCallback((meta: MiniPlayerVideo) => {
    setVideo((prev) => {
      if (!prev || prev.videoId !== meta.videoId) return prev;
      const mergedTitle =
        isPlaceholderTitle(meta.title) && !isPlaceholderTitle(prev.title)
          ? prev.title
          : meta.title;
      const mergedThumb =
        prev.thumbnailUrl && isFallbackThumb(meta.thumbnailUrl)
          ? prev.thumbnailUrl
          : meta.thumbnailUrl || prev.thumbnailUrl;
      if (
        prev.title === mergedTitle &&
        prev.thumbnailUrl === mergedThumb &&
        prev.nextVideoId === meta.nextVideoId &&
        prev.nextVideoTitle === meta.nextVideoTitle
      ) {
        return prev;
      }
      const nextMeta: MiniPlayerVideo = {
        ...prev,
        title: mergedTitle,
        thumbnailUrl: mergedThumb,
        nextVideoId: meta.nextVideoId,
        nextVideoTitle: meta.nextVideoTitle,
      };
      videoRef.current = nextMeta;
      return nextMeta;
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
    [disconnectObservers, closePlayer]
  );

  // Mount ONE persistent warm iframe with YouTube's single native UI (controls=1)
  useEffect(() => {
    const host = playerHostRef.current;
    if (!host || !hasMountedPlayer) return;

    const startVideoId = videoRef.current?.videoId;
    if (!startVideoId) return;

    const startMuted = isTouchMobile();
    autoMutedRef.current = startMuted;
    setIsMuted(startMuted);

    let cancelled = false;
    playerReadyRef.current = false;
    apiFailedRef.current = false;
    mountedVideoIdRef.current = startVideoId;
    setShowLoadingCover(true);
    scheduleCoverHide(COVER_SAFETY_MS);

    const iframe = document.createElement("iframe");
    iframe.id = "santube-persistent-player";
    iframe.src = buildEmbedUrl(startVideoId, 0, startMuted);
    iframe.title = videoRef.current?.title || "SanTube player";
    iframe.allow =
      "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen; web-share";
    iframe.referrerPolicy = "strict-origin-when-cross-origin";
    iframe.allowFullscreen = true;
    iframe.loading = "eager";
    iframe.className = "h-full w-full border-0";

    iframeNodeRef.current = iframe;
    host.innerHTML = "";
    host.appendChild(iframe);

    loadYouTubeIframeApi()
      .then((YT) => {
        if (cancelled || !playerHostRef.current) return;

        const player = new YT.Player(iframe, {
          events: {
            onReady: (event) => {
              if (cancelled) return;
              playerReadyRef.current = true;

              const desiredId = videoRef.current?.videoId;
              if (!desiredId) {
                try {
                  event.target.pauseVideo();
                } catch {
                  // Ignore
                }
                return;
              }

              try {
                if (desiredId !== startVideoId) {
                  mountedVideoIdRef.current = desiredId;
                  event.target.loadVideoById?.(desiredId, 0);
                }

                if (startMuted || userMutedRef.current) {
                  event.target.mute();
                  setIsMuted(true);
                } else {
                  event.target.unMute();
                  event.target.setVolume(100);
                  setIsMuted(false);
                }

                const state = event.target.getPlayerState();
                if (state === 1) {
                  isPlayingRef.current = true;
                  setIsPlaying(true);
                  setIsEnded(false);
                  setShowLoadingCover(false);
                  clearCoverTimer();
                  syncProgress();
                  return;
                }

                if (state !== 3) {
                  event.target.playVideo();
                  // If Low Power Mode or Safari still blocks autoplay, drop cover
                  // so YouTube's native Play button is tappable quickly.
                  scheduleCoverHide(COVER_BLOCKED_MS);
                }
              } catch {
                scheduleCoverHide(COVER_BLOCKED_MS);
              }
            },
            onStateChange: (event) => {
              if (cancelled || !videoRef.current) return;

              if (event.data === 1) {
                isPlayingRef.current = true;
                setIsPlaying(true);
                setIsEnded(false);
                setShowLoadingCover(false);
                clearCoverTimer();
                // Do NOT call unMute() here—unmuting outside a tap makes iOS pause again.
                syncProgress();
              } else if (event.data === 2) {
                isPlayingRef.current = false;
                setIsPlaying(false);
                setShowLoadingCover(false);
                clearCoverTimer();
                syncProgress();
              } else if (event.data === 0) {
                isPlayingRef.current = false;
                setIsPlaying(false);
                setIsEnded(true);
                setProgressPct(100);
                setShowLoadingCover(false);
                clearCoverTimer();
              } else if (event.data === 5) {
                isPlayingRef.current = false;
                setIsPlaying(false);
                setIsEnded(false);
                setProgressPct(0);
                setShowLoadingCover(false);
                clearCoverTimer();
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
        apiFailedRef.current = true;
        setShowLoadingCover(false);
        clearCoverTimer();
      });

    return () => {
      cancelled = true;
      clearCoverTimer();
      playerReadyRef.current = false;
      mountedVideoIdRef.current = null;
      iframeNodeRef.current = null;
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
  }, [hasMountedPlayer, clearCoverTimer, scheduleCoverHide, syncProgress]);

  // Fallback warm switch when video changes outside a VideoCard tap
  useEffect(() => {
    if (!activeVideoId) return;
    if (
      !mountedVideoIdRef.current ||
      mountedVideoIdRef.current === activeVideoId
    ) {
      return;
    }

    mountedVideoIdRef.current = activeVideoId;
    setIsPlaying(false);
    setIsEnded(false);
    setProgressPct(0);
    setCountdown(null);
    setShowLoadingCover(true);
    scheduleCoverHide(COVER_SAFETY_MS);

    if (iframeNodeRef.current) {
      iframeNodeRef.current.title = videoRef.current?.title || "SanTube player";
    }

    const player = playerRef.current;
    if (playerReadyRef.current && player) {
      try {
        if (typeof player.loadVideoById === "function") {
          player.loadVideoById(activeVideoId, 0);
          ensureUnmuted(player);
          player.playVideo();
          return;
        }
      } catch {
        // Fall through to src swap below
      }
    }

    if (apiFailedRef.current && iframeNodeRef.current) {
      iframeNodeRef.current.src = buildEmbedUrl(
        activeVideoId,
        0,
        autoMutedRef.current || userMutedRef.current
      );
      setShowLoadingCover(false);
      clearCoverTimer();
    }
  }, [activeVideoId, clearCoverTimer, ensureUnmuted, scheduleCoverHide]);

  const switchVideoInGesture = useCallback(
    (meta: MiniPlayerVideo) => {
      loadInGesture(meta);
      router.push(`/watch?v=${meta.videoId}`);
    },
    [loadInGesture, router]
  );

  useEffect(() => {
    if (countdown === null) return;
    const nextId = video?.nextVideoId;
    if (!autoplay || !nextId || mode !== "docked") {
      setCountdown(null);
      return;
    }

    if (countdown <= 0) {
      const nextTitle = video?.nextVideoTitle;
      setCountdown(null);
      switchVideoInGesture({
        videoId: nextId,
        title: nextTitle || "Loading video…",
        thumbnailUrl: `https://i.ytimg.com/vi/${nextId}/hqdefault.jpg`,
      });
      return;
    }

    const timer = window.setTimeout(() => {
      setCountdown((prev) => (prev === null ? null : prev - 1));
    }, 1000);

    return () => window.clearTimeout(timer);
  }, [
    countdown,
    autoplay,
    video?.nextVideoId,
    video?.nextVideoTitle,
    mode,
    switchVideoInGesture,
  ]);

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

  const toggleMute = useCallback(() => {
    const player = playerRef.current;
    if (!player) return;
    try {
      const shouldUnmute =
        autoMutedRef.current ||
        userMutedRef.current ||
        Boolean(player.isMuted?.());
      if (shouldUnmute) {
        autoMutedRef.current = false;
        userMutedRef.current = false;
        player.unMute();
        player.setVolume(100);
        setIsMuted(false);
        if (!isPlayingRef.current) {
          player.playVideo();
        }
      } else {
        userMutedRef.current = true;
        autoMutedRef.current = false;
        player.mute();
        setIsMuted(true);
      }
    } catch {
      // Ignore
    }
  }, []);

  const minimizeToCorner = useCallback(() => {
    if (!videoRef.current) return;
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
  }, [closeExternalPipWindow, disconnectObservers, router]);

  const toggleExternalPip = useCallback(async () => {
    const current = videoRef.current;
    if (!current) return;

    if (pipWindowRef.current && !pipWindowRef.current.closed) {
      closeExternalPipWindow();
      setMode(watchSlotRef.current ? "docked" : "mini");
      resumeMainFromExternalPip();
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

      const pipIframe = pipWin.document.createElement("iframe");
      pipIframe.src = buildEmbedUrl(current.videoId, startSec, false);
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

  function handleTogglePlayOrReplay() {
    const player = playerRef.current;
    if (!player) return;

    try {
      let state = isPlayingRef.current ? 1 : 2;
      try {
        state = player.getPlayerState();
      } catch {
        // Fallback to tracked state
      }

      if (state === 0 || isEnded) {
        ensureUnmuted(player);
        setIsEnded(false);
        setProgressPct(0);
        player.seekTo?.(0, true);
        player.playVideo();
        return;
      }

      if (state === 1 || state === 3) {
        isPlayingRef.current = false;
        setIsPlaying(false);
        player.pauseVideo();
        syncProgress();
      } else {
        ensureUnmuted(player);
        setIsEnded(false);
        player.playVideo();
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

  const isDockedVisible = Boolean(
    video &&
      mode === "docked" &&
      isWatchRoute &&
      (isMobileViewport || slotRect)
  );
  const isMiniVisible = Boolean(video && mode === "mini");
  const posterUrl =
    video?.thumbnailUrl ||
    (activeVideoId
      ? `https://i.ytimg.com/vi/${activeVideoId}/hqdefault.jpg`
      : "");

  const wrapperClassName = isMiniVisible
    ? `fixed z-[45] aspect-video w-[46vw] min-w-[180px] max-w-[232px] overflow-hidden rounded-xl bg-black shadow-[0_10px_28px_rgba(0,0,0,0.65)] ring-1 ring-white/10 sm:w-[272px] sm:max-w-none md:w-[320px] ${CORNER_CLASSES[corner]}`
    : isDockedVisible && isMobileViewport
      ? "fixed inset-x-0 top-[env(safe-area-inset-top)] z-30 aspect-video w-full overflow-hidden bg-black"
      : isDockedVisible
        ? "absolute z-30 overflow-hidden bg-black sm:rounded-xl"
        : "pointer-events-none fixed left-[-9999px] top-0 h-px w-px opacity-0";

  const wrapperStyle =
    isDockedVisible && !isMobileViewport && slotRect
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
        isMuted,
        supportsExternalPip,
        dockDragging: false,
        playVideoInGesture,
        registerWatchSlot,
        updateActiveMeta,
        unregisterWatchSlot,
        toggleAutoplay,
        toggleMute,
        minimizeToCorner,
        toggleExternalPip,
        closePlayer,
      }}
    >
      {children}

      {isDockedVisible && isMobileViewport && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-x-0 top-0 z-30 h-[env(safe-area-inset-top)] bg-black"
        />
      )}

      <div
        ref={frameWrapperRef}
        style={wrapperStyle}
        className={wrapperClassName}
      >
        <div ref={playerHostRef} className="h-full w-full" />

        {/* Brief loading cover only until playback starts or autoplay needs a tap */}
        {isDockedVisible && showLoadingCover && posterUrl && (
          <div className="pointer-events-none absolute inset-0 z-10">
            <img
              src={posterUrl}
              alt=""
              loading="eager"
              decoding="async"
              fetchPriority="high"
              referrerPolicy="no-referrer"
              aria-hidden="true"
              className="h-full w-full object-cover"
            />
            <div className="absolute inset-0 flex items-center justify-center bg-black/25">
              <span className="h-10 w-10 animate-spin rounded-full border-2 border-white/25 border-t-white" />
            </div>
          </div>
        )}

        {/* Autoplay countdown */}
        {isDockedVisible && countdown !== null && video?.nextVideoId && (
          <div className="absolute bottom-3 right-3 z-30 max-w-[230px] space-y-2 rounded-xl border border-zinc-700 bg-zinc-950/95 p-3 text-white shadow-xl backdrop-blur">
            <p className="text-[11px] font-medium uppercase tracking-wide text-zinc-400">
              Up next in {countdown}s
            </p>
            <p className="line-clamp-2 text-xs font-semibold">
              {video.nextVideoTitle || "Next video"}
            </p>
            <div className="flex items-center gap-2 pt-0.5">
              <button
                type="button"
                onClick={() => {
                  const id = video.nextVideoId;
                  const title = video.nextVideoTitle;
                  setCountdown(null);
                  if (id) {
                    switchVideoInGesture({
                      videoId: id,
                      title: title || "Loading video…",
                      thumbnailUrl: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
                    });
                  }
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

        {/* Mini-player controls */}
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

            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                handleTogglePlayOrReplay();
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

            {isMuted && (
              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  toggleMute();
                }}
                className="absolute bottom-2.5 left-2 z-20 rounded-full bg-black/70 px-2.5 py-1 text-[10px] font-medium text-white backdrop-blur-sm"
              >
                Unmute
              </button>
            )}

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
