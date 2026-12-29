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
const PLAYBACK_RATES = [1, 1.25, 1.5, 2, 0.75];

interface YTPlayerInstance {
  playVideo: () => void;
  pauseVideo: () => void;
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

const CORNER_CLASSES: Record<Corner, string> = {
  br: "bottom-[calc(4.25rem+env(safe-area-inset-bottom))] right-3 md:bottom-5 md:right-5",
  bl: "bottom-[calc(4.25rem+env(safe-area-inset-bottom))] left-3 md:bottom-5 md:left-5",
  tr: "top-[calc(4rem+env(safe-area-inset-top))] right-3 md:top-[4.5rem] md:right-5",
  tl: "top-[calc(4rem+env(safe-area-inset-top))] left-3 md:top-[4.5rem] md:left-5",
};

const DOCK_MINIMIZE_DISTANCE = 90;
const DOCK_MINIMIZE_FLICK_DISTANCE = 40;
const DOCK_MINIMIZE_FLICK_VELOCITY = 0.45;
const DOUBLE_TAP_WINDOW_MS = 230;
const CONTROLS_HIDE_DELAY_MS = 3000;

export function MiniPlayerProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [video, setVideo] = useState<MiniPlayerVideo | null>(null);
  const [mode, setMode] = useState<PlayerMode>("docked");
  const [corner, setCorner] = useState<Corner>("br");
  const [slotRect, setSlotRect] = useState<SlotRect | null>(null);
  const [autoplay, setAutoplay] = useState(true);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isEnded, setIsEnded] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [currentSec, setCurrentSec] = useState(0);
  const [durationSec, setDurationSec] = useState(0);
  const [progressPct, setProgressPct] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [controlsOpen, setControlsOpen] = useState(false);
  const [nativePassThrough, setNativePassThrough] = useState(false);
  const [needsDirectTap, setNeedsDirectTap] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [seekBadge, setSeekBadge] = useState<{
    side: "left" | "right";
    label: string;
  } | null>(null);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [supportsExternalPip, setSupportsExternalPip] = useState(false);
  const [dockDragging, setDockDragging] = useState(false);

  const frameWrapperRef = useRef<HTMLDivElement | null>(null);
  const playerHostRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<YTPlayerInstance | null>(null);
  const watchSlotRef = useRef<HTMLDivElement | null>(null);
  const scrubBarRef = useRef<HTMLDivElement | null>(null);
  const pipWindowRef = useRef<Window | null>(null);
  const pipStartSecRef = useRef(0);
  const pipOpenedAtRef = useRef(0);
  const lastNonWatchUrlRef = useRef("");
  const pendingUnregisterTimerRef = useRef<number | null>(null);
  const autoplayCheckTimerRef = useRef<number | null>(null);
  const autoHideTimerRef = useRef<number | null>(null);
  const tapTimerRef = useRef<number | null>(null);
  const seekBadgeTimerRef = useRef<number | null>(null);
  const snapBackTimerRef = useRef<number | null>(null);
  const resizeObserverRef = useRef<ResizeObserver | null>(null);
  const shouldPopMiniRef = useRef(false);
  const userMutedRef = useRef(false);
  const scrubbingRef = useRef(false);
  const scrubTargetSecRef = useRef(0);

  const videoRef = useRef<MiniPlayerVideo | null>(null);
  const modeRef = useRef<PlayerMode>("docked");
  const autoplayRef = useRef(true);
  const isPlayingRef = useRef(false);
  const durationRef = useRef(0);
  const controlsOpenRef = useRef(false);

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

    // Pre-warm YouTube IFrame API when browser is idle so first video starts faster
    const timer = window.setTimeout(() => {
      loadYouTubeIframeApi().catch(() => {
        // Non-fatal; will retry on video open
      });
    }, 1200);

    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("fullscreenchange", handleFsChange);
      document.removeEventListener("webkitfullscreenchange", handleFsChange);
    };
  }, []);

  const clearAutoHideTimer = useCallback(() => {
    if (autoHideTimerRef.current !== null) {
      window.clearTimeout(autoHideTimerRef.current);
      autoHideTimerRef.current = null;
    }
  }, []);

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
          setCurrentSec(current);
          setProgressPct(Math.min(100, Math.max(0, (current / duration) * 100)));
        }
      }
    } catch {
      // Ignore if player is still settling
    }
  }, []);

  const activeVideoId = video?.videoId || null;

  // Poll playback progress while mini-player is open or docked controls HUD is visible
  useEffect(() => {
    const shouldPoll =
      Boolean(activeVideoId) &&
      (mode === "mini" || (mode === "docked" && controlsOpen));
    if (!shouldPoll) return;
    syncProgress();
    if (!isPlaying || isEnded) return;
    const id = window.setInterval(syncProgress, 250);
    return () => window.clearInterval(id);
  }, [mode, activeVideoId, controlsOpen, isPlaying, isEnded, syncProgress]);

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

  const ensureUnmuted = useCallback((player?: YTPlayerInstance | null) => {
    const target = player || playerRef.current;
    if (!target || userMutedRef.current) return;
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

  const clearTransientTimers = useCallback(() => {
    clearAutoHideTimer();
    if (autoplayCheckTimerRef.current !== null) {
      window.clearTimeout(autoplayCheckTimerRef.current);
      autoplayCheckTimerRef.current = null;
    }
    if (tapTimerRef.current !== null) {
      window.clearTimeout(tapTimerRef.current);
      tapTimerRef.current = null;
    }
    if (seekBadgeTimerRef.current !== null) {
      window.clearTimeout(seekBadgeTimerRef.current);
      seekBadgeTimerRef.current = null;
    }
  }, [clearAutoHideTimer]);

  const closePlayer = useCallback(() => {
    closeExternalPipWindow();
    clearInlineDockStyles();
    clearTransientTimers();
    dockDragRef.current.active = false;
    setDockDragging(false);
    pipOpenedAtRef.current = 0;
    userMutedRef.current = false;
    disconnectObservers();
    watchSlotRef.current = null;
    setCountdown(null);
    setIsMuted(false);
    setIsPlaying(false);
    setIsEnded(false);
    setCurrentSec(0);
    setDurationSec(0);
    setProgressPct(0);
    setPlaybackRate(1);
    setControlsOpen(false);
    setNativePassThrough(false);
    setNeedsDirectTap(false);
    setSeekBadge(null);
    setSlotRect(null);
    setMode("docked");
    setVideo(null);
  }, [
    closeExternalPipWindow,
    clearInlineDockStyles,
    clearTransientTimers,
    disconnectObservers,
  ]);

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
        clearTransientTimers();
        pipOpenedAtRef.current = 0;
        userMutedRef.current = false;
        setCountdown(null);
        setIsMuted(false);
        setIsPlaying(false);
        setIsEnded(false);
        setCurrentSec(0);
        setDurationSec(0);
        setProgressPct(0);
        setPlaybackRate(1);
        setControlsOpen(false);
        setNativePassThrough(false);
        setNeedsDirectTap(false);
        setSeekBadge(null);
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
    [
      attachSlotObservers,
      clearInlineDockStyles,
      clearTransientTimers,
      closeExternalPipWindow,
    ]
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
        clearAutoHideTimer();
        setDockDragging(false);
        setControlsOpen(false);
        setNativePassThrough(false);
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

  // Mount / destroy the single persistent YouTube iframe only when videoId changes
  useEffect(() => {
    const host = playerHostRef.current;
    if (!host) return;

    if (!activeVideoId) {
      clearTransientTimers();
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
    userMutedRef.current = false;
    setIsMuted(false);
    setCountdown(null);
    setIsEnded(false);
    setCurrentSec(0);
    setDurationSec(0);
    setProgressPct(0);
    setPlaybackRate(1);
    setControlsOpen(false);
    setNativePassThrough(false);
    setNeedsDirectTap(false);

    const clearCheckTimer = () => {
      if (autoplayCheckTimerRef.current !== null) {
        window.clearTimeout(autoplayCheckTimerRef.current);
        autoplayCheckTimerRef.current = null;
      }
    };

    const params = new URLSearchParams({
      autoplay: "1",
      playsinline: "1",
      rel: "0",
      controls: "1",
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
                // Always start unmuted at full volume (never auto-mute on load)
                if (!userMutedRef.current) {
                  event.target.unMute();
                  event.target.setVolume(100);
                  setIsMuted(false);
                }

                const state = event.target.getPlayerState();
                if (state === 1) {
                  hasStarted = true;
                  setIsPlaying(true);
                  setIsEnded(false);
                  setNeedsDirectTap(false);
                  setNativePassThrough(false);
                  syncProgress();
                  return;
                }
                if (state !== 3) {
                  event.target.playVideo();
                }
              } catch {
                // Ignore if player is still settling
              }

              // If the browser blocks unmuted autoplay (e.g. cold open on iOS Safari),
              // never mute the video—just allow one direct tap into the iframe to play with sound.
              clearCheckTimer();
              autoplayCheckTimerRef.current = window.setTimeout(() => {
                if (cancelled || hasStarted || !playerRef.current) return;
                if (pipWindowRef.current && !pipWindowRef.current.closed) return;
                try {
                  const state = playerRef.current.getPlayerState();
                  if (state !== 1 && state !== 3) {
                    setNeedsDirectTap(true);
                    setNativePassThrough(true);
                  }
                } catch {
                  // Ignore if torn down
                }
              }, 1400);
            },
            onStateChange: (event) => {
              if (cancelled) return;

              if (event.data === 1) {
                hasStarted = true;
                setIsPlaying(true);
                setIsEnded(false);
                clearCheckTimer();
                setNeedsDirectTap(false);
                setNativePassThrough(false);

                try {
                  if (!userMutedRef.current && event.target.isMuted()) {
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
                if (controlsOpenRef.current) {
                  scheduleAutoHide();
                }
              } else if (event.data === 2) {
                setIsPlaying(false);
                clearAutoHideTimer();
                syncProgress();
              } else if (event.data === 0) {
                setIsPlaying(false);
                setIsEnded(true);
                setProgressPct(100);
                clearAutoHideTimer();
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
      clearTransientTimers();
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
    activeVideoId,
    clearAutoHideTimer,
    clearTransientTimers,
    scheduleAutoHide,
    syncProgress,
  ]);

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
    clearAutoHideTimer();
    dockDragRef.current.active = false;
    setDockDragging(false);
    setControlsOpen(false);
    setNativePassThrough(false);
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

  function handleToggleMute() {
    const player = playerRef.current;
    if (!player) return;
    try {
      if (isMuted || player.isMuted()) {
        userMutedRef.current = false;
        player.unMute();
        player.setVolume(100);
        setIsMuted(false);
      } else {
        userMutedRef.current = true;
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
      const state = player.getPlayerState();

      if (state === 0 || isEnded) {
        player.seekTo?.(0, true);
        ensureUnmuted(player);
        player.playVideo();
        setIsEnded(false);
        setCurrentSec(0);
        setProgressPct(0);
        setIsPlaying(true);
        if (controlsOpenRef.current) scheduleAutoHide();
        return;
      }

      if (state === 1 || state === 3) {
        player.pauseVideo();
        setIsPlaying(false);
        clearAutoHideTimer();
        syncProgress();
      } else {
        ensureUnmuted(player);
        player.playVideo();
        setIsEnded(false);
        setIsPlaying(true);
        if (controlsOpenRef.current) scheduleAutoHide();
      }
    } catch {
      // Ignore
    }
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

    // iPhone Safari fallback: hand control straight to YouTube's built-in fullscreen button
    setControlsOpen(false);
    setNativePassThrough(true);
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
        duration > 0 ? Math.min(duration - 0.5, current + deltaSec) : current + deltaSec
      );
      player.seekTo?.(target, true);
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

  // --- Drag down ANYWHERE on the docked video to turn into floating mini-player ---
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

        {/* Docked full-video gesture surface: drag down ANYWHERE to minimize */}
        {isDockedVisible && !nativePassThrough && (
          <div
            role="presentation"
            onPointerDown={onDockDragStart}
            onPointerMove={onDockDragMove}
            onPointerUp={(e) => finishDockDrag(e, false)}
            onPointerCancel={(e) => finishDockDrag(e, true)}
            className="absolute inset-0 z-10 cursor-grab touch-none select-none active:cursor-grabbing"
          />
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

        {/* When native YouTube controls are temporarily exposed */}
        {isDockedVisible && nativePassThrough && (
          <div className="pointer-events-none absolute inset-x-0 top-2 z-20 flex justify-center px-3">
            {needsDirectTap ? (
              <div className="rounded-full bg-black/75 px-3.5 py-1 text-[11px] font-medium text-white backdrop-blur-sm">
                Tap video to play with sound
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setNativePassThrough(false)}
                className="pointer-events-auto rounded-full bg-black/75 px-3.5 py-1 text-[11px] font-medium text-white backdrop-blur-sm transition hover:bg-black/90 active:scale-95"
              >
                Drag mode
              </button>
            )}
          </div>
        )}

        {/* Docked custom controls overlay (empty area lets drags pass straight through) */}
        {isDockedVisible && !nativePassThrough && controlsOpen && (
          <div className="pointer-events-none absolute inset-0 z-20 flex flex-col justify-between bg-black/35">
            {/* Top row */}
            <div className="flex items-center justify-end gap-2 px-3 pt-2.5">
              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  handleToggleMute();
                }}
                aria-label={isMuted ? "Unmute" : "Mute"}
                className="pointer-events-auto flex h-8 w-8 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur-[2px] transition hover:bg-black/80 active:scale-90"
              >
                {isMuted ? (
                  <svg
                    viewBox="0 0 24 24"
                    className="h-4 w-4"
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
                    className="h-4 w-4"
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
                  setControlsOpen(false);
                  clearAutoHideTimer();
                  setNativePassThrough(true);
                }}
                className="pointer-events-auto flex h-8 items-center rounded-full bg-black/60 px-2.5 text-[11px] font-medium text-white backdrop-blur-[2px] transition hover:bg-black/80 active:scale-95"
              >
                YT UI
              </button>
            </div>

            {/* Center Play / Pause / Replay */}
            <div className="flex items-center justify-center">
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
                className="pointer-events-auto flex h-12 w-12 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur-[2px] transition hover:bg-black/80 active:scale-90"
              >
                {isEnded ? (
                  <svg
                    viewBox="0 0 24 24"
                    className="h-6 w-6"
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
                    className="h-6 w-6"
                    fill="currentColor"
                    aria-hidden="true"
                  >
                    <rect x="6.5" y="5" width="4" height="14" rx="1" />
                    <rect x="13.5" y="5" width="4" height="14" rx="1" />
                  </svg>
                ) : (
                  <svg
                    viewBox="0 0 24 24"
                    className="h-6 w-6 translate-x-[1px]"
                    fill="currentColor"
                    aria-hidden="true"
                  >
                    <path d="M8 5.5v13l10.5-6.5L8 5.5z" />
                  </svg>
                )}
              </button>
            </div>

            {/* Bottom bar: time, speed, fullscreen, interactive scrub bar */}
            <div className="space-y-0.5 bg-gradient-to-t from-black/75 via-black/35 to-transparent px-3 pb-2 pt-4">
              <div className="flex items-center justify-between text-[11px] font-medium text-white tabular-nums">
                <span>
                  {formatTime(currentSec)}
                  <span className="text-zinc-300">
                    {" "}
                    / {formatTime(durationSec)}
                  </span>
                </span>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      handleCycleSpeed();
                    }}
                    className="pointer-events-auto rounded-md bg-black/50 px-2 py-0.5 text-[11px] font-semibold text-white transition hover:bg-black/75 active:scale-95"
                  >
                    {playbackRate}×
                  </button>

                  <button
                    type="button"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      handleToggleFullscreen();
                    }}
                    aria-label={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
                    className="pointer-events-auto flex h-7 w-7 items-center justify-center rounded-md bg-black/50 text-white transition hover:bg-black/75 active:scale-90"
                  >
                    <svg
                      viewBox="0 0 24 24"
                      className="h-4 w-4"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      {isFullscreen ? (
                        <>
                          <path d="M9 3v4a2 2 0 0 1-2 2H3" />
                          <path d="M15 3v4a2 2 0 0 0 2 2h4" />
                          <path d="M9 21v-4a2 2 0 0 0-2-2H3" />
                          <path d="M15 21v-4a2 2 0 0 1 2-2h4" />
                        </>
                      ) : (
                        <>
                          <path d="M3 9V5a2 2 0 0 1 2-2h4" />
                          <path d="M21 9V5a2 2 0 0 0-2-2h-4" />
                          <path d="M3 15v4a2 2 0 0 0 2 2h4" />
                          <path d="M21 15v4a2 2 0 0 1-2 2h-4" />
                        </>
                      )}
                    </svg>
                  </button>
                </div>
              </div>

              <div
                ref={scrubBarRef}
                onPointerDown={handleScrubPointerDown}
                onPointerMove={handleScrubPointerMove}
                onPointerUp={handleScrubPointerUp}
                onPointerCancel={handleScrubPointerUp}
                onClick={(e) => e.stopPropagation()}
                className="pointer-events-auto relative flex h-6 w-full cursor-pointer touch-none items-center"
              >
                <div className="h-[3px] w-full rounded-full bg-white/30">
                  <div
                    className="relative h-full rounded-full bg-[#ff0000]"
                    style={{ width: `${progressPct}%` }}
                  >
                    <span className="absolute right-0 top-1/2 h-3 w-3 -translate-y-1/2 translate-x-1/2 rounded-full bg-[#ff0000] shadow" />
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Autoplay countdown */}
        {isDockedVisible && countdown !== null && video?.nextVideoId && (
          <div className="absolute bottom-4 right-4 z-30 max-w-xs space-y-2 rounded-xl border border-zinc-700 bg-zinc-950/95 p-3.5 text-white shadow-xl backdrop-blur">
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
