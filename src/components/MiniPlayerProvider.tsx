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
const PLAYBACK_RATES = [1, 1.25, 1.5, 2, 0.75];

interface YTPlayerInstance {
  playVideo: () => void;
  pauseVideo: () => void;
  loadVideoById?: (videoId: string, startSeconds?: number) => void;
  seekTo?: (seconds: number, allowSeekAhead?: boolean) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  getPlaybackRate?: () => number;
  setPlaybackRate?: (suggestedRate: number) => void;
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

interface FullscreenElement extends HTMLElement {
  webkitRequestFullscreen?: () => Promise<void> | void;
}

interface FullscreenDocument extends Document {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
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
type TapSide = "left" | "center" | "right";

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
  playVideoInGesture: (meta: MiniPlayerVideo) => void;
  registerWatchSlot: (el: HTMLDivElement, meta: MiniPlayerVideo) => void;
  updateActiveMeta: (meta: MiniPlayerVideo) => void;
  unregisterWatchSlot: (videoId: string) => void;
  toggleAutoplay: () => void;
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

function formatTime(rawSec: number): string {
  if (!Number.isFinite(rawSec) || rawSec <= 0) return "0:00";
  const total = Math.floor(rawSec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const sStr = s < 10 ? `0${s}` : String(s);
  if (h > 0) {
    const mStr = m < 10 ? `0${m}` : String(m);
    return `${h}:${mStr}:${sStr}`;
  }
  return `${m}:${sStr}`;
}

function buildEmbedUrl(
  videoId: string,
  nativeControls: boolean,
  startSec = 0
): string {
  const params = new URLSearchParams({
    autoplay: "1",
    playsinline: "1",
    rel: "0",
    controls: nativeControls ? "1" : "0",
    iv_load_policy: "3",
    enablejsapi: "1",
    origin: typeof window !== "undefined" ? window.location.origin : "",
  });
  if (!nativeControls) {
    params.set("fs", "0");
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

const DOCK_MINIMIZE_DISTANCE = 85;
const DOCK_MINIMIZE_FLICK_DISTANCE = 38;
const DOCK_MINIMIZE_FLICK_VELOCITY = 0.42;
const DOUBLE_TAP_WINDOW_MS = 230;
const CONTROLS_HIDE_DELAY_MS = 3000;
const PREWARM_TIMEOUT_MS = 8000;
const IFRAME_REVEAL_DELAY_MS = 200;
const MANUAL_PLAY_TIMEOUT_MS = 2500;

export function MiniPlayerProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const isWatchRoute = pathname === "/watch";

  const [video, setVideo] = useState<MiniPlayerVideo | null>(null);
  const [mode, setMode] = useState<PlayerMode>("docked");
  const [corner, setCorner] = useState<Corner>("br");
  const [slotRect, setSlotRect] = useState<SlotRect | null>(null);
  const [isMobileViewport, setIsMobileViewport] = useState(false);
  const [autoplay, setAutoplay] = useState(true);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isResuming, setIsResuming] = useState(false);
  const [playBlocked, setPlayBlocked] = useState(false);
  const [iframeReadyToShow, setIframeReadyToShow] = useState(false);
  const [hasStarted, setHasStarted] = useState(false);
  const [isEnded, setIsEnded] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [autoMuted, setAutoMuted] = useState(false);
  const [currentSec, setCurrentSec] = useState(0);
  const [durationSec, setDurationSec] = useState(0);
  const [progressPct, setProgressPct] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [controlsOpen, setControlsOpen] = useState(false);
  const [nativeControls, setNativeControls] = useState(false);
  const [needsDirectTap, setNeedsDirectTap] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [canGoPrev, setCanGoPrev] = useState(false);
  const [seekBadge, setSeekBadge] = useState<{
    side: "left" | "right";
    label: string;
  } | null>(null);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [supportsExternalPip, setSupportsExternalPip] = useState(false);
  const [dockDragging, setDockDragging] = useState(false);

  const frameWrapperRef = useRef<HTMLDivElement | null>(null);
  const playerHostRef = useRef<HTMLDivElement | null>(null);
  const iframeNodeRef = useRef<HTMLIFrameElement | null>(null);
  const playerRef = useRef<YTPlayerInstance | null>(null);
  const watchSlotRef = useRef<HTMLDivElement | null>(null);
  const scrubBarRef = useRef<HTMLDivElement | null>(null);
  const pipWindowRef = useRef<Window | null>(null);
  const pipStartSecRef = useRef(0);
  const pipOpenedAtRef = useRef(0);
  const lastNonWatchUrlRef = useRef("");
  const pendingUnregisterTimerRef = useRef<number | null>(null);
  const prewarmTimerRef = useRef<number | null>(null);
  const autoplayCheckTimerRef = useRef<number | null>(null);
  const autoPlayRetryTimerRef = useRef<number | null>(null);
  const manualPlayCheckTimerRef = useRef<number | null>(null);
  const revealTimerRef = useRef<number | null>(null);
  const autoHideTimerRef = useRef<number | null>(null);
  const tapTimerRef = useRef<number | null>(null);
  const seekBadgeTimerRef = useRef<number | null>(null);
  const snapBackTimerRef = useRef<number | null>(null);
  const resizeObserverRef = useRef<ResizeObserver | null>(null);
  const shouldPopMiniRef = useRef(false);
  const userMutedRef = useRef(false);
  const autoMutedRef = useRef(false);
  const mutedFallbackTriedRef = useRef(false);
  const scrubbingRef = useRef(false);
  const scrubTargetSecRef = useRef(0);
  const mountedVideoIdRef = useRef<string | null>(null);
  const playerReadyRef = useRef(false);
  const apiFailedRef = useRef(false);
  const hasStartedRef = useRef(false);
  const currentSecRef = useRef(0);
  const resumeSecRef = useRef(0);
  const prevHistoryRef = useRef<string[]>([]);
  const skipHistoryPushRef = useRef(false);

  const videoRef = useRef<MiniPlayerVideo | null>(null);
  const modeRef = useRef<PlayerMode>("docked");
  const autoplayRef = useRef(true);
  const isPlayingRef = useRef(false);
  const durationRef = useRef(0);
  const controlsOpenRef = useRef(false);
  const nativeControlsRef = useRef(false);

  const lastTapRef = useRef<{ time: number; side: TapSide }>({
    time: 0,
    side: "center",
  });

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
    durationRef.current = durationSec;
  }, [durationSec]);

  useEffect(() => {
    controlsOpenRef.current = controlsOpen;
  }, [controlsOpen]);

  useEffect(() => {
    nativeControlsRef.current = nativeControls;
  }, [nativeControls]);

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

    const handleFsChange = () => {
      const fsDoc = document as FullscreenDocument;
      setIsFullscreen(
        Boolean(fsDoc.fullscreenElement || fsDoc.webkitFullscreenElement)
      );
    };
    document.addEventListener("fullscreenchange", handleFsChange);
    document.addEventListener("webkitfullscreenchange", handleFsChange);

    const timer = window.setTimeout(() => {
      loadYouTubeIframeApi().catch(() => {
        // Non-fatal; retries on video open
      });
    }, 600);

    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("fullscreenchange", handleFsChange);
      document.removeEventListener("webkitfullscreenchange", handleFsChange);
    };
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

  const clearAutoHideTimer = useCallback(() => {
    if (autoHideTimerRef.current !== null) {
      window.clearTimeout(autoHideTimerRef.current);
      autoHideTimerRef.current = null;
    }
  }, []);

  const clearRevealTimer = useCallback(() => {
    if (revealTimerRef.current !== null) {
      window.clearTimeout(revealTimerRef.current);
      revealTimerRef.current = null;
    }
  }, []);

  const clearManualPlayTimer = useCallback(() => {
    if (manualPlayCheckTimerRef.current !== null) {
      window.clearTimeout(manualPlayCheckTimerRef.current);
      manualPlayCheckTimerRef.current = null;
    }
  }, []);

  const hideIframeCover = useCallback(() => {
    clearRevealTimer();
    setIframeReadyToShow(false);
  }, [clearRevealTimer]);

  const scheduleIframeReveal = useCallback(() => {
    clearRevealTimer();
    revealTimerRef.current = window.setTimeout(() => {
      revealTimerRef.current = null;
      if (!isPlayingRef.current) return;
      try {
        const state = playerRef.current?.getPlayerState();
        if (state === 2 || state === 0 || state === 5 || state === -1) {
          return;
        }
      } catch {
        // Ignore if settling
      }
      setIframeReadyToShow(true);
    }, IFRAME_REVEAL_DELAY_MS);
  }, [clearRevealTimer]);

  const scheduleAutoHide = useCallback(() => {
    clearAutoHideTimer();
    if (!isPlayingRef.current || scrubbingRef.current) return;
    autoHideTimerRef.current = window.setTimeout(() => {
      autoHideTimerRef.current = null;
      if (isPlayingRef.current && !scrubbingRef.current) {
        setControlsOpen(false);
      }
    }, CONTROLS_HIDE_DELAY_MS);
  }, [clearAutoHideTimer]);

  const clearAutoplayTimers = useCallback(() => {
    if (autoplayCheckTimerRef.current !== null) {
      window.clearTimeout(autoplayCheckTimerRef.current);
      autoplayCheckTimerRef.current = null;
    }
    if (autoPlayRetryTimerRef.current !== null) {
      window.clearTimeout(autoPlayRetryTimerRef.current);
      autoPlayRetryTimerRef.current = null;
    }
  }, []);

  const startAutoplayCheck = useCallback(() => {
    clearAutoplayTimers();

    autoplayCheckTimerRef.current = window.setTimeout(() => {
      autoplayCheckTimerRef.current = null;
      const player = playerRef.current;
      if (hasStartedRef.current || !player) return;
      if (pipWindowRef.current && !pipWindowRef.current.closed) return;

      try {
        const state = player.getPlayerState();
        if (state === 1 || state === 3) return;

        // Try muted autoplay first so mobile starts smoothly without ever
        // exposing YouTube's built-in paused screen.
        if (!mutedFallbackTriedRef.current && !userMutedRef.current) {
          mutedFallbackTriedRef.current = true;
          autoMutedRef.current = true;
          setAutoMuted(true);
          setIsMuted(true);
          player.mute();
          player.playVideo();

          autoPlayRetryTimerRef.current = window.setTimeout(() => {
            autoPlayRetryTimerRef.current = null;
            if (hasStartedRef.current || !playerRef.current) return;
            if (pipWindowRef.current && !pipWindowRef.current.closed) return;
            try {
              const retryState = playerRef.current.getPlayerState();
              if (retryState === -1 || retryState === 2 || retryState === 5) {
                // Keep the cover opaque and show SanTube's single Play button.
                setPlayBlocked(true);
              }
            } catch {
              // Ignore if settling
            }
          }, 2200);
          return;
        }

        if (state === -1 || state === 2 || state === 5) {
          setPlayBlocked(true);
        }
      } catch {
        // Ignore if settling
      }
    }, 1200);
  }, [clearAutoplayTimers]);

  const startManualPlayCheck = useCallback(() => {
    clearManualPlayTimer();
    manualPlayCheckTimerRef.current = window.setTimeout(() => {
      manualPlayCheckTimerRef.current = null;
      if (isPlayingRef.current || !playerRef.current) return;
      if (pipWindowRef.current && !pipWindowRef.current.closed) return;
      try {
        const state = playerRef.current.getPlayerState();
        // Only fall back to tapping inside the iframe if a manual tap on our
        // own Play button still left the video genuinely stopped.
        if (state === -1 || state === 2 || state === 5) {
          setIsResuming(false);
          setNeedsDirectTap(true);
        }
      } catch {
        // Ignore if settling
      }
    }, MANUAL_PLAY_TIMEOUT_MS);
  }, [clearManualPlayTimer]);

  const syncProgress = useCallback(() => {
    if (scrubbingRef.current) return;
    const player = playerRef.current;
    if (!player) return;
    try {
      const duration =
        typeof player.getDuration === "function" ? player.getDuration() : 0;
      const current =
        typeof player.getCurrentTime === "function"
          ? player.getCurrentTime()
          : 0;
      if (duration > 0 && Number.isFinite(duration)) {
        setDurationSec(duration);
        if (Number.isFinite(current) && current >= 0) {
          currentSecRef.current = current;
          setCurrentSec(current);
          setProgressPct(Math.min(100, Math.max(0, (current / duration) * 100)));
        }
      }
    } catch {
      // Ignore if player is still settling
    }
  }, []);

  const activeVideoId = video?.videoId || null;
  const hasVideo = Boolean(activeVideoId);

  useEffect(() => {
    if (!activeVideoId) return;
    syncProgress();
    if (!isPlaying || isEnded) return;
    const intervalMs = mode === "mini" || controlsOpen ? 250 : 500;
    const id = window.setInterval(syncProgress, intervalMs);
    return () => window.clearInterval(id);
  }, [mode, activeVideoId, controlsOpen, isPlaying, isEnded, syncProgress]);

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

  const unmuteFromUserGesture = useCallback(() => {
    userMutedRef.current = false;
    autoMutedRef.current = false;
    setAutoMuted(false);
    const player = playerRef.current;
    if (!player) return;
    try {
      player.unMute();
      player.setVolume(100);
      setIsMuted(false);
      if (!isPlayingRef.current) {
        setIsResuming(true);
        player.playVideo();
        startManualPlayCheck();
      }
    } catch {
      // Ignore
    }
  }, [startManualPlayCheck]);

  const resumeMainFromExternalPip = useCallback(() => {
    const elapsedSec =
      pipOpenedAtRef.current > 0
        ? Math.floor((Date.now() - pipOpenedAtRef.current) / 1000)
        : 0;
    const resumeSec = pipStartSecRef.current + Math.max(0, elapsedSec);
    pipOpenedAtRef.current = 0;

    if (playerRef.current) {
      try {
        hideIframeCover();
        setIsResuming(true);
        if (resumeSec > 0 && typeof playerRef.current.seekTo === "function") {
          playerRef.current.seekTo(resumeSec, true);
        }
        ensureUnmuted(playerRef.current);
        playerRef.current.playVideo();
      } catch {
        // Ignore if player is still settling
      }
    }
  }, [ensureUnmuted, hideIframeCover]);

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

  const clearTransientTimers = useCallback(() => {
    clearAutoHideTimer();
    clearAutoplayTimers();
    clearManualPlayTimer();
    clearRevealTimer();
    if (tapTimerRef.current !== null) {
      window.clearTimeout(tapTimerRef.current);
      tapTimerRef.current = null;
    }
    if (seekBadgeTimerRef.current !== null) {
      window.clearTimeout(seekBadgeTimerRef.current);
      seekBadgeTimerRef.current = null;
    }
  }, [
    clearAutoHideTimer,
    clearAutoplayTimers,
    clearManualPlayTimer,
    clearRevealTimer,
  ]);

  const closePlayer = useCallback(() => {
    closeExternalPipWindow();
    clearInlineDockStyles();
    clearTransientTimers();
    clearPrewarmTimer();
    hideIframeCover();
    dockDragRef.current.active = false;
    setDockDragging(false);
    pipOpenedAtRef.current = 0;
    userMutedRef.current = false;
    autoMutedRef.current = false;
    mutedFallbackTriedRef.current = false;
    hasStartedRef.current = false;
    currentSecRef.current = 0;
    resumeSecRef.current = 0;
    prevHistoryRef.current = [];
    skipHistoryPushRef.current = false;
    videoRef.current = null;
    disconnectObservers();
    watchSlotRef.current = null;
    setCountdown(null);
    setIsMuted(false);
    setAutoMuted(false);
    setIsPlaying(false);
    setIsResuming(false);
    setPlayBlocked(false);
    setHasStarted(false);
    setIsEnded(false);
    setCurrentSec(0);
    setDurationSec(0);
    setProgressPct(0);
    setPlaybackRate(1);
    setControlsOpen(false);
    setNativeControls(false);
    setNeedsDirectTap(false);
    setCanGoPrev(false);
    setSeekBadge(null);
    setSlotRect(null);
    setMode("docked");
    setVideo(null);
  }, [
    closeExternalPipWindow,
    clearInlineDockStyles,
    clearTransientTimers,
    clearPrewarmTimer,
    hideIframeCover,
    disconnectObservers,
  ]);

  const loadInGesture = useCallback(
    (meta: MiniPlayerVideo, pushPrevToHistory: boolean) => {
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
        if (autoMutedRef.current) {
          unmuteFromUserGesture();
        } else if (playerReadyRef.current && playerRef.current) {
          try {
            const state = playerRef.current.getPlayerState();
            if (state !== 1 && state !== 3 && state !== 0) {
              ensureUnmuted(playerRef.current);
              setIsResuming(true);
              setPlayBlocked(false);
              playerRef.current.playVideo();
              startManualPlayCheck();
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
        modeRef.current = "docked";
        setMode("docked");
      }

      const previousId = mountedVideoIdRef.current || current?.videoId || null;
      if (pushPrevToHistory && previousId && previousId !== meta.videoId) {
        const nextStack = [...prevHistoryRef.current, previousId].slice(-25);
        prevHistoryRef.current = nextStack;
        setCanGoPrev(nextStack.length > 0);
      }

      clearTransientTimers();
      clearPrewarmTimer();
      hideIframeCover();
      skipHistoryPushRef.current = true;
      userMutedRef.current = false;
      autoMutedRef.current = false;
      mutedFallbackTriedRef.current = false;
      hasStartedRef.current = false;
      currentSecRef.current = 0;
      resumeSecRef.current = 0;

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
      setVideo(nextMeta);
      setAutoMuted(false);
      setHasStarted(false);
      setIsPlaying(false);
      setIsResuming(false);
      setPlayBlocked(false);
      setIsEnded(false);
      setCurrentSec(0);
      setDurationSec(0);
      setProgressPct(0);
      setPlaybackRate(1);
      setCountdown(null);
      setControlsOpen(false);
      setNeedsDirectTap(false);
      setSeekBadge(null);

      if (window.location.pathname !== "/watch" && modeRef.current === "docked") {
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
          player.unMute();
          player.setVolume(100);
          setIsMuted(false);
          player.loadVideoById?.(meta.videoId, 0);
          mountedVideoIdRef.current = meta.videoId;
          player.playVideo();
          startAutoplayCheck();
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
          nativeControlsRef.current,
          0
        );
      }
    },
    [
      clearPrewarmTimer,
      clearTransientTimers,
      closeExternalPipWindow,
      closePlayer,
      ensureUnmuted,
      hideIframeCover,
      startAutoplayCheck,
      startManualPlayCheck,
      unmuteFromUserGesture,
    ]
  );

  const playVideoInGesture = useCallback(
    (meta: MiniPlayerVideo) => {
      loadInGesture(meta, true);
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
      clearInlineDockStyles();
      setDockDragging(false);
      watchSlotRef.current = el;
      attachSlotObservers(el);

      const current = videoRef.current;
      const isSameVideo = current?.videoId === meta.videoId;
      const alreadySwitchedInGesture =
        !isSameVideo && mountedVideoIdRef.current === meta.videoId;

      if (!isSameVideo && !alreadySwitchedInGesture) {
        if (pipWindowRef.current && !pipWindowRef.current.closed) {
          closeExternalPipWindow();
        }
        clearTransientTimers();
        hideIframeCover();
        pipOpenedAtRef.current = 0;
        userMutedRef.current = false;
        autoMutedRef.current = false;
        mutedFallbackTriedRef.current = false;
        hasStartedRef.current = false;
        currentSecRef.current = 0;
        resumeSecRef.current = 0;
        videoRef.current = meta;
        setCountdown(null);
        setIsMuted(false);
        setAutoMuted(false);
        setIsPlaying(false);
        setIsResuming(false);
        setPlayBlocked(false);
        setHasStarted(false);
        setIsEnded(false);
        setCurrentSec(0);
        setDurationSec(0);
        setProgressPct(0);
        setPlaybackRate(1);
        setControlsOpen(false);
        setNativeControls(false);
        setNeedsDirectTap(false);
        setSeekBadge(null);
        setVideo(meta);
        setMode("docked");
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

      if (
        alreadySwitchedInGesture &&
        !hasStartedRef.current &&
        playerReadyRef.current &&
        autoplayCheckTimerRef.current === null &&
        autoPlayRetryTimerRef.current === null
      ) {
        startAutoplayCheck();
      }

      if (pipWindowRef.current && !pipWindowRef.current.closed) {
        setMode("external");
      } else {
        setMode("docked");
      }
    },
    [
      attachSlotObservers,
      clearInlineDockStyles,
      clearPrewarmTimer,
      clearTransientTimers,
      closeExternalPipWindow,
      hideIframeCover,
      startAutoplayCheck,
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

        clearInlineDockStyles();
        clearAutoHideTimer();
        setDockDragging(false);
        setControlsOpen(false);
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
    [clearInlineDockStyles, clearAutoHideTimer, disconnectObservers, closePlayer]
  );

  // Create ONE persistent warm iframe & YT.Player instance
  useEffect(() => {
    const host = playerHostRef.current;
    if (!host) return;

    if (!hasVideo) {
      clearTransientTimers();
      clearPrewarmTimer();
      hideIframeCover();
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
      return;
    }

    const startVideoId = videoRef.current?.videoId;
    if (!startVideoId) return;

    let cancelled = false;
    const startSec = resumeSecRef.current;
    resumeSecRef.current = 0;

    playerReadyRef.current = false;
    apiFailedRef.current = false;
    hasStartedRef.current = false;
    mutedFallbackTriedRef.current = false;
    autoMutedRef.current = false;
    hideIframeCover();
    setAutoMuted(false);
    setHasStarted(false);
    setIsResuming(false);
    setPlayBlocked(false);
    setNeedsDirectTap(false);
    mountedVideoIdRef.current = startVideoId;

    const iframe = document.createElement("iframe");
    iframe.id = "santube-persistent-player";
    iframe.src = buildEmbedUrl(startVideoId, nativeControls, startSec);
    iframe.title = videoRef.current?.title || "SanTube player";
    iframe.allow =
      "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share";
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

              try {
                const desiredId = mountedVideoIdRef.current;
                if (desiredId && desiredId !== startVideoId) {
                  event.target.loadVideoById?.(desiredId, 0);
                }

                if (!userMutedRef.current && !autoMutedRef.current) {
                  event.target.unMute();
                  event.target.setVolume(100);
                  setIsMuted(false);
                }

                const state = event.target.getPlayerState();
                if (state === 1) {
                  hasStartedRef.current = true;
                  setHasStarted(true);
                  setIsPlaying(true);
                  setIsResuming(false);
                  setPlayBlocked(false);
                  setIsEnded(false);
                  setNeedsDirectTap(false);
                  syncProgress();
                  scheduleIframeReveal();
                  return;
                }
                if (state !== 3) {
                  event.target.playVideo();
                }
              } catch {
                // Ignore if player is still settling
              }

              startAutoplayCheck();
            },
            onStateChange: (event) => {
              if (cancelled) return;

              if (event.data === 1) {
                hasStartedRef.current = true;
                isPlayingRef.current = true;
                setHasStarted(true);
                setIsPlaying(true);
                setIsResuming(false);
                setPlayBlocked(false);
                setIsEnded(false);
                setNeedsDirectTap(false);
                clearAutoplayTimers();
                clearManualPlayTimer();

                try {
                  if (
                    !userMutedRef.current &&
                    !autoMutedRef.current &&
                    event.target.isMuted()
                  ) {
                    event.target.unMute();
                    event.target.setVolume(100);
                    setIsMuted(false);
                  } else {
                    setIsMuted(Boolean(event.target.isMuted()));
                  }
                } catch {
                  // Ignore
                }

                syncProgress();
                scheduleIframeReveal();
                if (controlsOpenRef.current && !nativeControlsRef.current) {
                  scheduleAutoHide();
                }
              } else if (event.data === 2) {
                hideIframeCover();
                isPlayingRef.current = false;
                setIsPlaying(false);
                setIsResuming(false);
                clearAutoHideTimer();
                syncProgress();
                if (
                  hasStartedRef.current &&
                  modeRef.current === "docked" &&
                  !nativeControlsRef.current
                ) {
                  setControlsOpen(true);
                }
              } else if (event.data === 0) {
                hideIframeCover();
                isPlayingRef.current = false;
                setIsPlaying(false);
                setIsResuming(false);
                setIsEnded(true);
                setProgressPct(100);
                clearAutoHideTimer();
                if (
                  modeRef.current === "docked" &&
                  !nativeControlsRef.current
                ) {
                  setControlsOpen(true);
                }
              } else if (event.data === 3) {
                clearManualPlayTimer();
              } else if (event.data === 5 || event.data === -1) {
                hideIframeCover();
                isPlayingRef.current = false;
                setIsPlaying(false);
                setIsEnded(false);
                if (event.data === 5) {
                  setProgressPct(0);
                }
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
        setNeedsDirectTap(true);
      });

    return () => {
      cancelled = true;
      clearTransientTimers();
      hideIframeCover();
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
  }, [
    hasVideo,
    nativeControls,
    clearAutoHideTimer,
    clearAutoplayTimers,
    clearManualPlayTimer,
    clearPrewarmTimer,
    clearTransientTimers,
    hideIframeCover,
    scheduleAutoHide,
    scheduleIframeReveal,
    startAutoplayCheck,
    syncProgress,
  ]);

  // Fallback warm switch when video changes outside a VideoCard / player tap
  useEffect(() => {
    if (!activeVideoId) return;
    if (!mountedVideoIdRef.current || mountedVideoIdRef.current === activeVideoId) {
      return;
    }

    const previousId = mountedVideoIdRef.current;
    if (skipHistoryPushRef.current) {
      skipHistoryPushRef.current = false;
    } else if (previousId && previousId !== activeVideoId) {
      const nextStack = [...prevHistoryRef.current, previousId].slice(-25);
      prevHistoryRef.current = nextStack;
      setCanGoPrev(nextStack.length > 0);
    }

    mountedVideoIdRef.current = activeVideoId;
    hasStartedRef.current = false;
    currentSecRef.current = 0;
    mutedFallbackTriedRef.current = false;
    autoMutedRef.current = false;
    hideIframeCover();
    setAutoMuted(false);
    setHasStarted(false);
    setIsPlaying(false);
    setIsResuming(false);
    setPlayBlocked(false);
    setIsEnded(false);
    setCurrentSec(0);
    setDurationSec(0);
    setProgressPct(0);
    setCountdown(null);
    setControlsOpen(false);
    setNeedsDirectTap(false);
    setSeekBadge(null);

    const player = playerRef.current;
    if (playerReadyRef.current && player) {
      try {
        if (typeof player.loadVideoById === "function") {
          player.loadVideoById(activeVideoId, 0);
          ensureUnmuted(player);
          player.playVideo();
          startAutoplayCheck();
          return;
        }
      } catch {
        // Fall through to src swap below
      }
    }

    if (apiFailedRef.current && iframeNodeRef.current) {
      iframeNodeRef.current.src = buildEmbedUrl(
        activeVideoId,
        nativeControlsRef.current,
        0
      );
      setNeedsDirectTap(true);
    }
  }, [activeVideoId, ensureUnmuted, hideIframeCover, startAutoplayCheck]);

  const switchVideoInGesture = useCallback(
    (meta: MiniPlayerVideo, pushPrevToHistory: boolean) => {
      loadInGesture(meta, pushPrevToHistory);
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
      switchVideoInGesture(
        {
          videoId: nextId,
          title: nextTitle || "Loading video…",
          thumbnailUrl: `https://i.ytimg.com/vi/${nextId}/hqdefault.jpg`,
        },
        true
      );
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
    if (controlsOpenRef.current) scheduleAutoHide();
  }, [scheduleAutoHide]);

  const minimizeToCorner = useCallback(() => {
    if (!videoRef.current) return;
    clearInlineDockStyles();
    clearAutoHideTimer();
    dockDragRef.current.active = false;
    setDockDragging(false);
    setControlsOpen(false);
    setNativeControls(false);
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
    clearAutoHideTimer,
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
        hideIframeCover();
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
      pipIframe.src = buildEmbedUrl(current.videoId, true, startSec);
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
    hideIframeCover,
    minimizeToCorner,
    resumeMainFromExternalPip,
  ]);

  function handleOpenNativeControls() {
    try {
      const t = playerRef.current?.getCurrentTime?.() || currentSecRef.current;
      resumeSecRef.current = Math.max(0, Math.floor(t));
    } catch {
      resumeSecRef.current = Math.max(0, Math.floor(currentSecRef.current));
    }
    setControlsOpen(false);
    clearAutoHideTimer();
    setNativeControls(true);
  }

  function handleExitNativeControls() {
    try {
      const t = playerRef.current?.getCurrentTime?.() || currentSecRef.current;
      resumeSecRef.current = Math.max(0, Math.floor(t));
    } catch {
      resumeSecRef.current = Math.max(0, Math.floor(currentSecRef.current));
    }
    hideIframeCover();
    setNativeControls(false);
  }

  function handleToggleMute() {
    const player = playerRef.current;
    if (!player) return;
    try {
      if (isMuted || autoMutedRef.current || player.isMuted()) {
        userMutedRef.current = false;
        autoMutedRef.current = false;
        setAutoMuted(false);
        player.unMute();
        player.setVolume(100);
        setIsMuted(false);
      } else {
        userMutedRef.current = true;
        autoMutedRef.current = false;
        setAutoMuted(false);
        player.mute();
        setIsMuted(true);
      }
    } catch {
      // Ignore
    }
    if (controlsOpenRef.current) scheduleAutoHide();
  }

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
        hideIframeCover();
        setIsResuming(true);
        setPlayBlocked(false);
        if (!userMutedRef.current && autoMutedRef.current) {
          autoMutedRef.current = false;
          setAutoMuted(false);
          player.unMute();
          player.setVolume(100);
          setIsMuted(false);
        } else {
          ensureUnmuted(player);
        }
        setIsEnded(false);
        currentSecRef.current = 0;
        setCurrentSec(0);
        setProgressPct(0);
        player.seekTo?.(0, true);
        player.playVideo();
        startManualPlayCheck();
        if (controlsOpenRef.current) scheduleAutoHide();
        return;
      }

      if (state === 1 || state === 3) {
        // Snap cover back BEFORE pausing so YouTube's paused overlay never paints.
        hideIframeCover();
        clearManualPlayTimer();
        isPlayingRef.current = false;
        setIsPlaying(false);
        setIsResuming(false);
        player.pauseVideo();
        clearAutoHideTimer();
        syncProgress();
      } else {
        // Keep cover opaque until onStateChange(1) + reveal delay clears YouTube's overlay.
        hideIframeCover();
        setIsResuming(true);
        setPlayBlocked(false);
        setIsEnded(false);
        if (!userMutedRef.current && autoMutedRef.current) {
          autoMutedRef.current = false;
          setAutoMuted(false);
          player.unMute();
          player.setVolume(100);
          setIsMuted(false);
        } else {
          ensureUnmuted(player);
        }
        player.playVideo();
        startManualPlayCheck();
        if (controlsOpenRef.current) scheduleAutoHide();
      }
    } catch {
      // Ignore
    }
  }

  function handlePrevVideo() {
    if (currentSecRef.current > 3 || prevHistoryRef.current.length === 0) {
      try {
        playerRef.current?.seekTo?.(0, true);
        currentSecRef.current = 0;
        setCurrentSec(0);
        setProgressPct(0);
        setIsEnded(false);
      } catch {
        // Ignore
      }
      if (controlsOpenRef.current) scheduleAutoHide();
      return;
    }

    const nextStack = [...prevHistoryRef.current];
    const prevId = nextStack.pop();
    prevHistoryRef.current = nextStack;
    setCanGoPrev(nextStack.length > 0);
    if (prevId) {
      switchVideoInGesture(
        {
          videoId: prevId,
          title: "Loading video…",
          thumbnailUrl: `https://i.ytimg.com/vi/${prevId}/hqdefault.jpg`,
        },
        false
      );
    }
  }

  function handleNextVideo() {
    const nextId = videoRef.current?.nextVideoId;
    if (!nextId) return;
    switchVideoInGesture(
      {
        videoId: nextId,
        title: videoRef.current?.nextVideoTitle || "Loading video…",
        thumbnailUrl: `https://i.ytimg.com/vi/${nextId}/hqdefault.jpg`,
      },
      true
    );
  }

  function handleCycleSpeed() {
    const player = playerRef.current;
    const idx = PLAYBACK_RATES.indexOf(playbackRate);
    const nextRate = PLAYBACK_RATES[(idx + 1) % PLAYBACK_RATES.length];
    setPlaybackRate(nextRate);
    try {
      player?.setPlaybackRate?.(nextRate);
    } catch {
      // Ignore
    }
    scheduleAutoHide();
  }

  async function handleToggleFullscreen() {
    const fsDoc = document as FullscreenDocument;
    if (fsDoc.fullscreenElement || fsDoc.webkitFullscreenElement) {
      try {
        if (fsDoc.exitFullscreen) {
          await fsDoc.exitFullscreen();
        } else if (fsDoc.webkitExitFullscreen) {
          fsDoc.webkitExitFullscreen();
        }
      } catch {
        // Ignore
      }
      return;
    }

    const wrapper = frameWrapperRef.current as FullscreenElement | null;
    if (wrapper?.requestFullscreen) {
      try {
        await wrapper.requestFullscreen();
        return;
      } catch {
        // Fall through to native controls
      }
    } else if (wrapper?.webkitRequestFullscreen) {
      try {
        wrapper.webkitRequestFullscreen();
        return;
      } catch {
        // Fall through to native controls
      }
    }

    handleOpenNativeControls();
  }

  function seekByDelta(deltaSec: number) {
    const player = playerRef.current;
    if (!player) return;
    try {
      const duration =
        durationRef.current ||
        (typeof player.getDuration === "function" ? player.getDuration() : 0);
      const current =
        typeof player.getCurrentTime === "function"
          ? player.getCurrentTime()
          : 0;
      const target = Math.max(
        0,
        duration > 0
          ? Math.min(duration - 0.5, current + deltaSec)
          : current + deltaSec
      );
      player.seekTo?.(target, true);
      currentSecRef.current = target;
      setCurrentSec(target);
      if (duration > 0) {
        setProgressPct(Math.min(100, Math.max(0, (target / duration) * 100)));
      }
      setIsEnded(false);

      if (seekBadgeTimerRef.current !== null) {
        window.clearTimeout(seekBadgeTimerRef.current);
      }
      setSeekBadge({
        side: deltaSec < 0 ? "left" : "right",
        label: deltaSec < 0 ? "-10s" : "+10s",
      });
      seekBadgeTimerRef.current = window.setTimeout(() => {
        seekBadgeTimerRef.current = null;
        setSeekBadge(null);
      }, 650);
    } catch {
      // Ignore
    }
  }

  function updateScrubPosition(clientX: number) {
    const bar = scrubBarRef.current;
    const duration = durationRef.current;
    if (!bar || duration <= 0) return;
    const rect = bar.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    const targetSec = ratio * duration;
    scrubTargetSecRef.current = targetSec;
    currentSecRef.current = targetSec;
    setCurrentSec(targetSec);
    setProgressPct(ratio * 100);
  }

  function handleScrubPointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    e.stopPropagation();
    scrubbingRef.current = true;
    clearAutoHideTimer();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
    updateScrubPosition(e.clientX);
  }

  function handleScrubPointerMove(e: ReactPointerEvent<HTMLDivElement>) {
    if (!scrubbingRef.current) return;
    e.stopPropagation();
    updateScrubPosition(e.clientX);
  }

  function handleScrubPointerUp(e: ReactPointerEvent<HTMLDivElement>) {
    if (!scrubbingRef.current) return;
    e.stopPropagation();
    scrubbingRef.current = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
    try {
      playerRef.current?.seekTo?.(scrubTargetSecRef.current, true);
      setIsEnded(false);
    } catch {
      // Ignore
    }
    scheduleAutoHide();
  }

  function handleDockTap(clientX: number) {
    if (autoMutedRef.current) {
      unmuteFromUserGesture();
      return;
    }

    const rect = frameWrapperRef.current?.getBoundingClientRect();
    const relX =
      rect && rect.width > 0 ? (clientX - rect.left) / rect.width : 0.5;
    const side: TapSide =
      relX < 0.33 ? "left" : relX > 0.67 ? "right" : "center";

    const now = performance.now();
    const prev = lastTapRef.current;

    if (
      side !== "center" &&
      prev.side === side &&
      now - prev.time < DOUBLE_TAP_WINDOW_MS
    ) {
      if (tapTimerRef.current !== null) {
        window.clearTimeout(tapTimerRef.current);
        tapTimerRef.current = null;
      }
      lastTapRef.current = { time: 0, side: "center" };
      seekByDelta(side === "left" ? -10 : 10);
      return;
    }

    lastTapRef.current = { time: now, side };

    const toggleHud = () => {
      setControlsOpen((open) => {
        const next = !open;
        if (next) {
          syncProgress();
          scheduleAutoHide();
        } else {
          clearAutoHideTimer();
        }
        return next;
      });
    };

    if (side === "center") {
      toggleHud();
      return;
    }

    if (tapTimerRef.current !== null) {
      window.clearTimeout(tapTimerRef.current);
    }
    tapTimerRef.current = window.setTimeout(() => {
      tapTimerRef.current = null;
      toggleHud();
    }, DOUBLE_TAP_WINDOW_MS);
  }

  const onDockDragStart = useCallback((e: ReactPointerEvent<HTMLElement>) => {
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
  }, []);

  const onDockDragMove = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => {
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

      if (!drag.moved && dy > 8 && dy >= Math.abs(rawDx) * 0.7) {
        drag.moved = true;
        setDockDragging(true);
        setControlsOpen(false);
        clearAutoHideTimer();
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
    },
    [clearAutoHideTimer]
  );

  function finishDockDrag(
    e: ReactPointerEvent<HTMLElement>,
    cancelled: boolean
  ) {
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
        "transform 200ms cubic-bezier(0.2, 0.9, 0.25, 1), border-radius 200ms ease, box-shadow 200ms ease";
      el.style.transform = "translate3d(0, 0, 0) scale(1)";
      el.style.borderRadius = "";
      el.style.boxShadow = "";
      snapBackTimerRef.current = window.setTimeout(() => {
        snapBackTimerRef.current = null;
        clearInlineDockStyles();
        setDockDragging(false);
      }, 210);
    } else {
      clearInlineDockStyles();
      setDockDragging(false);
      if (!cancelled && !moved) {
        handleDockTap(e.clientX);
      }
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
  const showPassThrough = nativeControls || needsDirectTap;
  const posterUrl =
    video?.thumbnailUrl ||
    (activeVideoId
      ? `https://i.ytimg.com/vi/${activeVideoId}/hqdefault.jpg`
      : "");

  // Stay fully opaque until YouTube has confirmed playback AND cleared its overlay.
  const showCoverPoster = Boolean(
    (isDockedVisible || isMiniVisible) &&
      posterUrl &&
      !showPassThrough &&
      !iframeReadyToShow
  );

  const wrapperClassName = isMiniVisible
    ? `fixed z-[45] aspect-video w-[46vw] min-w-[180px] max-w-[232px] overflow-hidden rounded-xl bg-black shadow-[0_10px_28px_rgba(0,0,0,0.65)] ring-1 ring-white/10 sm:w-[272px] sm:max-w-none md:w-[320px] ${CORNER_CLASSES[corner]}`
    : isDockedVisible && isMobileViewport
      ? `fixed inset-x-0 top-[env(safe-area-inset-top)] aspect-video w-full overflow-hidden bg-black ${
          dockDragging ? "z-[45]" : "z-30"
        }`
      : isDockedVisible
        ? `absolute overflow-hidden bg-black sm:rounded-xl ${
            dockDragging ? "z-[45]" : "z-30"
          }`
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
        supportsExternalPip,
        dockDragging,
        playVideoInGesture,
        registerWatchSlot,
        updateActiveMeta,
        unregisterWatchSlot,
        toggleAutoplay,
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

        {/* Opaque cover while loading, resuming, paused, or ended */}
        {(isDockedVisible || isMiniVisible) && posterUrl && !showPassThrough && (
          <img
            src={posterUrl}
            alt=""
            loading="eager"
            decoding="async"
            fetchPriority="high"
            referrerPolicy="no-referrer"
            aria-hidden="true"
            className={`pointer-events-none absolute inset-0 z-[5] h-full w-full object-cover ${
              showCoverPoster
                ? "opacity-100 transition-none"
                : "opacity-0 transition-opacity duration-150"
            }`}
          />
        )}

        {/* Loading/resuming spinner when HUD is closed */}
        {isDockedVisible &&
          !showPassThrough &&
          !controlsOpen &&
          ((!hasStarted && !playBlocked) || isResuming) && (
            <div className="pointer-events-none absolute inset-0 z-[12] flex items-center justify-center bg-black/25">
              <span className="h-10 w-10 animate-spin rounded-full border-2 border-white/25 border-t-white" />
            </div>
          )}

        {/* Single clickable Play button when autoplay was blocked */}
        {isDockedVisible &&
          !showPassThrough &&
          !controlsOpen &&
          playBlocked &&
          !isResuming && (
            <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-black/35">
              <button
                type="button"
                aria-label="Play video"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  handleTogglePlayOrReplay();
                }}
                className="pointer-events-auto flex h-16 w-16 items-center justify-center rounded-full bg-black/65 text-white backdrop-blur-[2px] transition hover:bg-black/85 active:scale-90"
              >
                <svg
                  viewBox="0 0 24 24"
                  className="h-8 w-8 translate-x-[1.5px]"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <path d="M8 5.5v13l10.5-6.5L8 5.5z" />
                </svg>
              </button>
            </div>
          )}

        {/* Single quiet play badge if paused and HUD is hidden */}
        {isDockedVisible &&
          !showPassThrough &&
          !controlsOpen &&
          hasStarted &&
          !isPlaying &&
          !isResuming &&
          !playBlocked &&
          !isEnded && (
            <div className="pointer-events-none absolute inset-0 z-[12] flex items-center justify-center bg-black/35">
              <div className="flex h-14 w-14 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur-[2px]">
                <svg
                  viewBox="0 0 24 24"
                  className="h-7 w-7 translate-x-[1.5px]"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <path d="M8 5.5v13l10.5-6.5L8 5.5z" />
                </svg>
              </div>
            </div>
          )}

        {/* Gesture surface for drag-to-minimize, double-tap seek, and tap-to-unmute */}
        {isDockedVisible && !showPassThrough && (
          <div
            role="presentation"
            onPointerDown={onDockDragStart}
            onPointerMove={onDockDragMove}
            onPointerUp={(e) => finishDockDrag(e, false)}
            onPointerCancel={(e) => finishDockDrag(e, true)}
            className="absolute inset-0 z-10 cursor-grab touch-none select-none active:cursor-grabbing"
          />
        )}

        {/* One-tap unmute pill when mobile forced muted autoplay */}
        {isDockedVisible && autoMuted && !showPassThrough && !controlsOpen && (
          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              unmuteFromUserGesture();
            }}
            className="absolute bottom-3 left-2.5 z-20 flex items-center gap-1.5 rounded-full bg-black/75 px-3 py-1.5 text-xs font-medium text-white backdrop-blur-sm transition hover:bg-black/90 active:scale-95"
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
            <span>Tap for sound</span>
          </button>
        )}

        {/* Double-tap seek ripple badge */}
        {isDockedVisible && seekBadge && (
          <div
            className={`pointer-events-none absolute top-1/2 z-20 flex h-14 w-14 -translate-y-1/2 items-center justify-center rounded-full bg-black/65 text-xs font-semibold text-white backdrop-blur-sm ${
              seekBadge.side === "left" ? "left-6" : "right-6"
            }`}
          >
            {seekBadge.label}
          </div>
        )}

        {/* Fallback cue only if user explicitly opened Settings or manual Play failed */}
        {isDockedVisible && showPassThrough && (
          <div className="pointer-events-none absolute inset-x-0 top-2 z-20 flex justify-center px-3">
            {needsDirectTap && !nativeControls ? (
              <div className="rounded-full bg-black/75 px-3.5 py-1 text-[11px] font-medium text-white backdrop-blur-sm">
                Tap video to play with sound
              </div>
            ) : (
              <button
                type="button"
                onClick={handleExitNativeControls}
                className="pointer-events-auto rounded-full bg-black/75 px-3.5 py-1 text-[11px] font-medium text-white backdrop-blur-sm transition hover:bg-black/90 active:scale-95"
              >
                Done
              </button>
            )}
          </div>
        )}

        {/* Docked controls overlay — single clean button set */}
        {isDockedVisible && !showPassThrough && controlsOpen && (
          <div
            className={`pointer-events-none absolute inset-0 z-20 flex flex-col justify-between ${
              showCoverPoster
                ? "bg-black/45"
                : "bg-gradient-to-b from-black/55 via-black/15 to-black/60"
            }`}
          >
            <div className="flex items-center justify-between px-2.5 pt-2">
              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  minimizeToCorner();
                }}
                aria-label="Minimize to mini-player"
                className="pointer-events-auto flex h-9 w-9 items-center justify-center rounded-full text-white transition hover:bg-black/45 active:scale-90"
              >
                <svg
                  viewBox="0 0 24 24"
                  className="h-5 w-5"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="m6 9 6 6 6-6" />
                </svg>
              </button>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  role="switch"
                  aria-checked={autoplay}
                  aria-label={autoplay ? "Autoplay on" : "Autoplay off"}
                  title={autoplay ? "Autoplay: On" : "Autoplay: Off"}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleAutoplay();
                  }}
                  className="pointer-events-auto flex h-7 items-center gap-1.5 rounded-full bg-black/45 px-2 text-[11px] font-medium text-white backdrop-blur-sm transition hover:bg-black/65 active:scale-95"
                >
                  <span>Auto</span>
                  <span
                    className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors ${
                      autoplay ? "bg-[#ff0000]" : "bg-white/30"
                    }`}
                  >
                    <span
                      className={`inline-block h-3 w-3 rounded-full bg-white shadow transition-transform ${
                        autoplay ? "translate-x-3.5" : "translate-x-0.5"
                      }`}
                    />
                  </span>
                </button>

                {supportsExternalPip && (
                  <button
                    type="button"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleExternalPip();
                    }}
                    aria-label="Pop-out Picture-in-Picture"
                    className="pointer-events-auto flex h-8 w-8 items-center justify-center rounded-full text-white transition hover:bg-black/45 active:scale-90"
                  >
                    <svg
                      viewBox="0 0 24 24"
                      className="h-[18px] w-[18px]"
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
                )}

                <button
                  type="button"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    handleToggleMute();
                  }}
                  aria-label={isMuted ? "Unmute" : "Mute"}
                  className="pointer-events-auto flex h-8 w-8 items-center justify-center rounded-full text-white transition hover:bg-black/45 active:scale-90"
                >
                  {isMuted ? (
                    <svg
                      viewBox="0 0 24 24"
                      className="h-[18px] w-[18px]"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M11 5L6 9H2v6h4l5 4V5z" />
                      <path d="M23 9l-6 6M17 9l6 6" />
                    </svg>
                  ) : (
                    <svg
                      viewBox="0 0 24 24"
                      className="h-[18px] w-[18px]"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M11 5L6 9H2v6h4l5 4V5z" />
                      <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                      <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
                    </svg>
                  )}
                </button>

                <button
                  type="button"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    handleCycleSpeed();
                  }}
                  aria-label="Playback speed"
                  className="pointer-events-auto rounded-md bg-black/40 px-1.5 py-0.5 text-[11px] font-semibold text-white transition hover:bg-black/65 active:scale-95"
                >
                  {playbackRate}×
                </button>

                <button
                  type="button"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    handleOpenNativeControls();
                  }}
                  aria-label="Open YouTube settings and captions"
                  title="Captions & quality"
                  className="pointer-events-auto flex h-8 w-8 items-center justify-center rounded-full text-white transition hover:bg-black/45 active:scale-90"
                >
                  <svg
                    viewBox="0 0 24 24"
                    className="h-[18px] w-[18px]"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.9"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <circle cx="12" cy="12" r="3" />
                    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.09a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.09a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
                  </svg>
                </button>
              </div>
            </div>

            {/* Center cluster: Previous | Play/Pause/Replay/Spinner | Next */}
            <div className="flex items-center justify-center gap-7 sm:gap-10">
              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  handlePrevVideo();
                }}
                aria-label="Previous or restart video"
                className={`pointer-events-auto flex h-10 w-10 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-[2px] transition hover:bg-black/70 active:scale-90 ${
                  canGoPrev || currentSec > 3 ? "opacity-100" : "opacity-45"
                }`}
              >
                <svg
                  viewBox="0 0 24 24"
                  className="h-5 w-5"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <rect x="5" y="5.5" width="2.4" height="13" rx="0.8" />
                  <path d="M18.5 5.8v12.4L8.8 12l9.7-6.2Z" />
                </svg>
              </button>

              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  handleTogglePlayOrReplay();
                }}
                aria-label={
                  isResuming
                    ? "Loading video"
                    : isEnded
                      ? "Replay video"
                      : isPlaying
                        ? "Pause video"
                        : "Play video"
                }
                className="pointer-events-auto flex h-14 w-14 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur-[2px] transition hover:bg-black/75 active:scale-90"
              >
                {isResuming ? (
                  <span className="h-6 w-6 animate-spin rounded-full border-2 border-white/30 border-t-white" />
                ) : isEnded ? (
                  <svg
                    viewBox="0 0 24 24"
                    className="h-7 w-7"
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
                    className="h-7 w-7"
                    fill="currentColor"
                    aria-hidden="true"
                  >
                    <rect x="6.5" y="5" width="4" height="14" rx="1" />
                    <rect x="13.5" y="5" width="4" height="14" rx="1" />
                  </svg>
                ) : (
                  <svg
                    viewBox="0 0 24 24"
                    className="h-7 w-7 translate-x-[1.5px]"
                    fill="currentColor"
                    aria-hidden="true"
                  >
                    <path d="M8 5.5v13l10.5-6.5L8 5.5z" />
                  </svg>
                )}
              </button>

              <button
                type="button"
                disabled={!video?.nextVideoId}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  handleNextVideo();
                }}
                aria-label="Next video"
                className={`pointer-events-auto flex h-10 w-10 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-[2px] transition hover:bg-black/70 active:scale-90 ${
                  video?.nextVideoId ? "opacity-100" : "opacity-35"
                }`}
              >
                <svg
                  viewBox="0 0 24 24"
                  className="h-5 w-5"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <path d="M5.5 5.8v12.4L15.2 12 5.5 5.8Z" />
                  <rect x="16.6" y="5.5" width="2.4" height="13" rx="0.8" />
                </svg>
              </button>
            </div>

            <div className="flex items-center justify-between px-2.5 pb-2.5">
              <span className="rounded-full bg-black/55 px-2.5 py-0.5 text-[11px] font-medium tabular-nums text-white backdrop-blur-[2px]">
                {formatTime(currentSec)}
                <span className="text-zinc-300">
                  {" "}
                  / {formatTime(durationSec)}
                </span>
              </span>

              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  handleToggleFullscreen();
                }}
                aria-label={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
                className="pointer-events-auto flex h-8 w-8 items-center justify-center rounded-full text-white transition hover:bg-black/45 active:scale-90"
              >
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
                  {isFullscreen ? (
                    <>
                      <path d="M9 4v5H4" />
                      <path d="M15 20v-5h5" />
                    </>
                  ) : (
                    <>
                      <path d="M15 4h5v5" />
                      <path d="M9 20H4v-5" />
                      <path d="M20 4 14 10" />
                      <path d="M4 20 10 14" />
                    </>
                  )}
                </svg>
              </button>
            </div>
          </div>
        )}

        {/* Flush bottom red progress bar */}
        {isDockedVisible && !showPassThrough && (
          <div
            ref={scrubBarRef}
            onPointerDown={controlsOpen ? handleScrubPointerDown : undefined}
            onPointerMove={controlsOpen ? handleScrubPointerMove : undefined}
            onPointerUp={controlsOpen ? handleScrubPointerUp : undefined}
            onPointerCancel={controlsOpen ? handleScrubPointerUp : undefined}
            onClick={controlsOpen ? (e) => e.stopPropagation() : undefined}
            className={`absolute inset-x-0 bottom-0 z-30 flex items-end ${
              controlsOpen
                ? "pointer-events-auto h-6 cursor-pointer touch-none"
                : "pointer-events-none h-[3px]"
            }`}
          >
            <div className="h-[3px] w-full bg-white/25">
              <div
                className="relative h-full bg-[#ff0000] transition-[width] duration-150 ease-linear"
                style={{ width: `${progressPct}%` }}
              >
                {controlsOpen && (
                  <span className="absolute right-0 top-1/2 h-3 w-3 -translate-y-1/2 translate-x-1/2 rounded-full bg-[#ff0000] shadow" />
                )}
              </div>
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
                    switchVideoInGesture(
                      {
                        videoId: id,
                        title: title || "Loading video…",
                        thumbnailUrl: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
                      },
                      true
                    );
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
                isResuming
                  ? "Loading video"
                  : isEnded
                    ? "Replay video"
                    : isPlaying
                      ? "Pause video"
                      : "Play video"
              }
              className="absolute left-2 top-2 z-20 flex h-9 w-9 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur-[2px] transition hover:bg-black/80 active:scale-90"
            >
              {isResuming ? (
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" />
              ) : isEnded ? (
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
                  handleToggleMute();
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
