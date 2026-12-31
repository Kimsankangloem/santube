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
const AUDIO_SERVER_URL = (
  process.env.NEXT_PUBLIC_AUDIO_SERVER_URL || ""
).replace(/\/+$/, "");
const AUDIO_SERVER_CONFIGURED = Boolean(AUDIO_SERVER_URL);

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

type NavigatorWithAudioSession = Navigator & {
  audioSession?: { type: string };
};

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
  audioMode: boolean;
  audioServerConfigured: boolean;
  isMuted: boolean;
  supportsExternalPip: boolean;
  dockDragging: boolean;
  playVideoInGesture: (meta: MiniPlayerVideo) => void;
  registerWatchSlot: (el: HTMLDivElement, meta: MiniPlayerVideo) => void;
  updateActiveMeta: (meta: MiniPlayerVideo) => void;
  unregisterWatchSlot: (videoId: string) => void;
  toggleAutoplay: () => void;
  toggleAudioMode: () => void;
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
  return !title || title === "Loading video...";
}

function isFallbackThumb(url?: string): boolean {
  return Boolean(
    url && /^https:\/\/i\.ytimg\.com\/vi\/[^/]+\/hqdefault\.jpg$/.test(url)
  );
}

function enablePlaybackAudioSession() {
  if (typeof navigator === "undefined") return;
  try {
    const nav = navigator as NavigatorWithAudioSession;
    if (nav.audioSession) {
      nav.audioSession.type = "playback";
    }
  } catch {
    // Ignore on browsers without AudioSession API
  }
}

function clearMediaSession() {
  if (typeof navigator === "undefined" || !("mediaSession" in navigator)) {
    return;
  }
  try {
    navigator.mediaSession.metadata = null;
    navigator.mediaSession.playbackState = "none";
  } catch {
    // Ignore
  }
}

function updateMediaPositionState(audio: HTMLAudioElement | null) {
  if (
    !audio ||
    typeof navigator === "undefined" ||
    !("mediaSession" in navigator) ||
    !navigator.mediaSession.setPositionState
  ) {
    return;
  }
  if (Number.isFinite(audio.duration) && audio.duration > 0) {
    try {
      navigator.mediaSession.setPositionState({
        duration: audio.duration,
        playbackRate: audio.playbackRate || 1,
        position: Math.min(audio.duration, Math.max(0, audio.currentTime)),
      });
    } catch {
      // Ignore transient seek state errors
    }
  }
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
const HYBRID_AUDIO_TIMEOUT_MS = 12000;
const SYNC_INTERVAL_MS = 750;
const SYNC_DRIFT_SEC = 1.2;
const USER_SEEK_JUMP_SEC = 4.0;
const IFRAME_PAUSE_DEBOUNCE_MS = 250;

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
  const [isAudioBuffering, setIsAudioBuffering] = useState(false);
  const [audioNeedsTap, setAudioNeedsTap] = useState(false);
  const [audioFallbackMessage, setAudioFallbackMessage] = useState<
    string | null
  >(null);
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
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const watchSlotRef = useRef<HTMLDivElement | null>(null);
  const pipWindowRef = useRef<Window | null>(null);
  const pipStartSecRef = useRef(0);
  const pipOpenedAtRef = useRef(0);
  const lastNonWatchUrlRef = useRef("");
  const pendingUnregisterTimerRef = useRef<number | null>(null);
  const prewarmTimerRef = useRef<number | null>(null);
  const coverTimerRef = useRef<number | null>(null);
  const audioTimeoutRef = useRef<number | null>(null);
  const pendingIframePauseDebounceRef = useRef<number | null>(null);
  const resizeObserverRef = useRef<ResizeObserver | null>(null);
  const infoAbortRef = useRef<AbortController | null>(null);

  const shouldPopMiniRef = useRef(false);
  const userMutedRef = useRef(false);
  const autoMutedRef = useRef(false);
  const mountedVideoIdRef = useRef<string | null>(null);
  const audioVideoIdRef = useRef<string | null>(null);
  const audioAuthorRef = useRef("");
  const pendingAudioSeekRef = useRef<number | null>(null);
  const pendingAudioSeekRetryRef = useRef(false);
  const pendingIframeSeekRef = useRef(0);
  const playerReadyRef = useRef(false);
  const apiFailedRef = useRef(false);

  // Hybrid background-audio refs (master <audio> + muted synced <iframe>)
  const usingHybridRef = useRef(false);
  const hybridFallbackRef = useRef(false);
  const hasStartedPlayingRef = useRef(false);
  const audioNeedsTapRef = useRef(false);
  const ignoreIframePauseUntilRef = useRef(0);
  const lastProgrammaticSeekRef = useRef(0);
  const prevVideoTimeRef = useRef<number | null>(null);
  const lastVisibilityAtRef = useRef(0);

  const videoRef = useRef<MiniPlayerVideo | null>(null);
  const modeRef = useRef<PlayerMode>("docked");
  const autoplayRef = useRef(true);
  const isPlayingRef = useRef(false);

  const loadHybridAudioRef = useRef<
    (videoId: string, startSec: number, meta: MiniPlayerVideo) => void
  >(() => {});
  const fallbackToIframeRef = useRef<(reason: string) => void>(() => {});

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

    // Wake Render free instance early before the user taps a video
    if (AUDIO_SERVER_CONFIGURED) {
      fetch(`${AUDIO_SERVER_URL}/health`, { cache: "no-store" }).catch(
        () => {}
      );
    }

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

  const clearAudioTimeout = useCallback(() => {
    if (audioTimeoutRef.current !== null) {
      window.clearTimeout(audioTimeoutRef.current);
      audioTimeoutRef.current = null;
    }
  }, []);

  const clearIframePauseDebounce = useCallback(() => {
    if (pendingIframePauseDebounceRef.current !== null) {
      window.clearTimeout(pendingIframePauseDebounceRef.current);
      pendingIframePauseDebounceRef.current = null;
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

  const syncIframeToAudio = useCallback(
    (targetSec: number, shouldPlay: boolean) => {
      if (typeof document !== "undefined" && document.hidden) return;
      const player = playerRef.current;
      const current = videoRef.current;
      if (!playerReadyRef.current || !player || !current) return;

      try {
        player.mute();
        if (mountedVideoIdRef.current !== current.videoId) {
          mountedVideoIdRef.current = current.videoId;
          lastProgrammaticSeekRef.current = Date.now();
          prevVideoTimeRef.current = targetSec;
          ignoreIframePauseUntilRef.current = Date.now() + 1200;
          if (iframeNodeRef.current) {
            iframeNodeRef.current.title = current.title;
          }
          player.loadVideoById?.(current.videoId, targetSec);
          if (!shouldPlay) {
            player.pauseVideo();
          }
          return;
        }

        const videoTime =
          typeof player.getCurrentTime === "function"
            ? player.getCurrentTime()
            : 0;
        if (Math.abs(videoTime - targetSec) > 0.8) {
          lastProgrammaticSeekRef.current = Date.now();
          prevVideoTimeRef.current = targetSec;
          player.seekTo?.(targetSec, true);
        }

        if (shouldPlay) {
          player.playVideo();
        } else {
          ignoreIframePauseUntilRef.current = Date.now() + 800;
          player.pauseVideo();
        }
      } catch {
        // Ignore if player is still settling
      }
    },
    []
  );

  const seekHybridBoth = useCallback(
    (seconds: number) => {
      const audio = audioRef.current;
      if (!audio || !Number.isFinite(seconds)) return;
      pendingAudioSeekRef.current = null;
      const dur = Number.isFinite(audio.duration) ? audio.duration : 0;
      const clamped =
        dur > 0 ? Math.min(dur, Math.max(0, seconds)) : Math.max(0, seconds);
      try {
        audio.currentTime = clamped;
      } catch {
        // Ignore
      }
      if (dur > 0) {
        setProgressPct(Math.min(100, Math.max(0, (clamped / dur) * 100)));
      }
      updateMediaPositionState(audio);

      if (
        !document.hidden &&
        playerReadyRef.current &&
        playerRef.current &&
        mountedVideoIdRef.current === videoRef.current?.videoId
      ) {
        try {
          lastProgrammaticSeekRef.current = Date.now();
          prevVideoTimeRef.current = clamped;
          playerRef.current.seekTo?.(clamped, true);
        } catch {
          // Ignore
        }
      }
    },
    []
  );

  const wireMediaSession = useCallback(
    (meta: MiniPlayerVideo, artistOverride?: string) => {
      if (typeof navigator === "undefined" || !("mediaSession" in navigator)) {
        return;
      }
      const thumb =
        meta.thumbnailUrl ||
        `https://i.ytimg.com/vi/${meta.videoId}/hqdefault.jpg`;
      try {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: meta.title || meta.videoId,
          artist: artistOverride ?? (audioAuthorRef.current || "SanTube"),
          artwork: thumb
            ? [{ src: thumb, sizes: "480x360", type: "image/jpeg" }]
            : [],
        });

        navigator.mediaSession.setActionHandler("play", () => {
          const audio = audioRef.current;
          if (!audio || !usingHybridRef.current) return;
          enablePlaybackAudioSession();
          audio.play().catch(() => {});
          if (!document.hidden && playerReadyRef.current && playerRef.current) {
            try {
              playerRef.current.mute();
              playerRef.current.playVideo();
            } catch {
              // Ignore
            }
          }
        });

        navigator.mediaSession.setActionHandler("pause", () => {
          const audio = audioRef.current;
          if (!audio || !usingHybridRef.current) return;
          audio.pause();
          if (!document.hidden && playerReadyRef.current && playerRef.current) {
            try {
              ignoreIframePauseUntilRef.current = Date.now() + 800;
              playerRef.current.pauseVideo();
            } catch {
              // Ignore
            }
          }
        });

        navigator.mediaSession.setActionHandler("seekbackward", (d) => {
          const audio = audioRef.current;
          if (!audio || !usingHybridRef.current) return;
          seekHybridBoth(audio.currentTime - (d.seekOffset || 10));
        });

        navigator.mediaSession.setActionHandler("seekforward", (d) => {
          const audio = audioRef.current;
          if (!audio || !usingHybridRef.current) return;
          const dur = Number.isFinite(audio.duration)
            ? audio.duration
            : audio.currentTime + 10;
          seekHybridBoth(Math.min(dur, audio.currentTime + (d.seekOffset || 10)));
        });

        navigator.mediaSession.setActionHandler("seekto", (d) => {
          const audio = audioRef.current;
          if (!audio || !usingHybridRef.current) return;
          if (typeof d.seekTime === "number") {
            seekHybridBoth(d.seekTime);
          }
        });

        navigator.mediaSession.setActionHandler("nexttrack", () => {
          const next = videoRef.current?.nextVideoId;
          if (!next || !usingHybridRef.current) return;
          const nextMeta: MiniPlayerVideo = {
            videoId: next,
            title: videoRef.current?.nextVideoTitle || "Loading video...",
            thumbnailUrl: `https://i.ytimg.com/vi/${next}/hqdefault.jpg`,
          };
          videoRef.current = nextMeta;
          setVideo(nextMeta);
          loadHybridAudioRef.current(next, 0, nextMeta);
          if (!document.hidden) {
            syncIframeToAudio(0, true);
          }
        });
      } catch {
        // Ignore if a handler isn't supported
      }
    },
    [seekHybridBoth, syncIframeToAudio]
  );

  const stopAudioElement = useCallback(() => {
    clearAudioTimeout();
    if (infoAbortRef.current) {
      infoAbortRef.current.abort();
      infoAbortRef.current = null;
    }
    pendingAudioSeekRef.current = null;
    pendingAudioSeekRetryRef.current = false;
    audioVideoIdRef.current = null;
    audioAuthorRef.current = "";
    hasStartedPlayingRef.current = false;
    audioNeedsTapRef.current = false;
    const audio = audioRef.current;
    if (audio) {
      try {
        audio.pause();
        audio.removeAttribute("src");
        audio.load();
      } catch {
        // Ignore
      }
    }
    setIsAudioBuffering(false);
    setAudioNeedsTap(false);
    clearMediaSession();
  }, [clearAudioTimeout]);

  const syncProgress = useCallback(() => {
    if (usingHybridRef.current) {
      const audio = audioRef.current;
      if (!audio) return;
      const cur = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
      const dur = Number.isFinite(audio.duration) ? audio.duration : 0;
      if (dur > 0) {
        setProgressPct(Math.min(100, Math.max(0, (cur / dur) * 100)));
      }
      return;
    }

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

  const fallbackToIframe = useCallback(
    (reason: string) => {
      if (!usingHybridRef.current) return;
      const current = videoRef.current;
      const resumeSec = Math.floor(audioRef.current?.currentTime || 0);

      usingHybridRef.current = false;
      hybridFallbackRef.current = true;
      clearIframePauseDebounce();
      stopAudioElement();
      setAudioFallbackMessage(reason);

      if (!current) return;

      const player = playerRef.current;
      if (playerReadyRef.current && player) {
        try {
          if (mountedVideoIdRef.current !== current.videoId) {
            mountedVideoIdRef.current = current.videoId;
            player.loadVideoById?.(current.videoId, resumeSec);
          } else if (resumeSec > 0) {
            player.seekTo?.(resumeSec, true);
          }

          if (userMutedRef.current) {
            player.mute();
            setIsMuted(true);
          } else {
            autoMutedRef.current = false;
            player.unMute();
            player.setVolume(100);
            const stillMuted = Boolean(player.isMuted?.());
            autoMutedRef.current = stillMuted;
            setIsMuted(stillMuted);
            window.setTimeout(() => {
              if (usingHybridRef.current || !playerRef.current) return;
              try {
                const mutedNow = Boolean(playerRef.current.isMuted?.());
                if (!userMutedRef.current) {
                  autoMutedRef.current = mutedNow;
                  setIsMuted(mutedNow);
                }
              } catch {
                // Ignore
              }
            }, 200);
          }

          player.playVideo();
          clearCoverTimer();
          setShowLoadingCover(false);
          return;
        } catch {
          // Fall through to src swap below
        }
      }

      if (apiFailedRef.current && iframeNodeRef.current) {
        mountedVideoIdRef.current = current.videoId;
        iframeNodeRef.current.src = buildEmbedUrl(
          current.videoId,
          resumeSec,
          userMutedRef.current
        );
        clearCoverTimer();
        setShowLoadingCover(false);
      }
    },
    [clearCoverTimer, clearIframePauseDebounce, stopAudioElement]
  );

  useEffect(() => {
    fallbackToIframeRef.current = fallbackToIframe;
  }, [fallbackToIframe]);

  const armHybridTimeout = useCallback(() => {
    clearAudioTimeout();
    audioTimeoutRef.current = window.setTimeout(() => {
      audioTimeoutRef.current = null;
      if (
        usingHybridRef.current &&
        !hasStartedPlayingRef.current &&
        !audioNeedsTapRef.current
      ) {
        fallbackToIframeRef.current("Background audio timed out");
      }
    }, HYBRID_AUDIO_TIMEOUT_MS);
  }, [clearAudioTimeout]);

  const loadHybridAudio = useCallback(
    (videoId: string, startSec: number, meta: MiniPlayerVideo) => {
      if (!AUDIO_SERVER_CONFIGURED) {
        usingHybridRef.current = false;
        return;
      }

      const audio = audioRef.current;
      if (!audio) return;

      if (infoAbortRef.current) {
        infoAbortRef.current.abort();
        infoAbortRef.current = null;
      }

      usingHybridRef.current = true;
      hybridFallbackRef.current = false;
      audioNeedsTapRef.current = false;
      setAudioNeedsTap(false);
      setAudioFallbackMessage(null);
      setIsMuted(userMutedRef.current);
      audio.muted = userMutedRef.current;

      const safeStart = startSec > 0 ? startSec : 0;

      // Same track already attached — resume and optionally seek
      if (audioVideoIdRef.current === videoId && audio.getAttribute("src")) {
        if (safeStart > 0) {
          if (audio.readyState >= 1) {
            try {
              audio.currentTime = safeStart;
            } catch {
              pendingAudioSeekRef.current = safeStart;
            }
          } else {
            pendingAudioSeekRef.current = safeStart;
          }
        }
        setIsEnded(false);
        enablePlaybackAudioSession();
        wireMediaSession(meta);
        if (!hasStartedPlayingRef.current) {
          setIsAudioBuffering(true);
          armHybridTimeout();
        }
        audio.play().catch((err: unknown) => {
          const name =
            err && typeof err === "object" && "name" in err
              ? String((err as { name?: unknown }).name)
              : "";
          if (name === "AbortError") return;
          if (name === "NotAllowedError") {
            clearAudioTimeout();
            audioNeedsTapRef.current = true;
            setAudioNeedsTap(true);
            setIsAudioBuffering(false);
            setIsPlaying(false);
            isPlayingRef.current = false;
            return;
          }
          fallbackToIframeRef.current("Background audio unavailable");
        });
        return;
      }

      audioVideoIdRef.current = videoId;
      audioAuthorRef.current = "";
      hasStartedPlayingRef.current = false;
      prevVideoTimeRef.current = null;
      setIsEnded(false);
      setIsPlaying(false);
      isPlayingRef.current = false;
      setProgressPct(0);
      setIsAudioBuffering(true);
      pendingAudioSeekRef.current = safeStart > 0 ? safeStart : null;
      pendingAudioSeekRetryRef.current = false;

      enablePlaybackAudioSession();
      wireMediaSession(meta, "SanTube");
      armHybridTimeout();

      audio.src = `${AUDIO_SERVER_URL}/audio/${encodeURIComponent(videoId)}`;
      audio.play().catch((err: unknown) => {
        const name =
          err && typeof err === "object" && "name" in err
            ? String((err as { name?: unknown }).name)
            : "";
        if (name === "AbortError") return;
        if (name === "NotAllowedError") {
          clearAudioTimeout();
          audioNeedsTapRef.current = true;
          setAudioNeedsTap(true);
          setIsAudioBuffering(false);
          setIsPlaying(false);
          isPlayingRef.current = false;
          setShowLoadingCover(false);
          clearCoverTimer();
          return;
        }
        fallbackToIframeRef.current("Background audio unavailable");
      });

      const controller = new AbortController();
      infoAbortRef.current = controller;
      fetch(`${AUDIO_SERVER_URL}/info/${encodeURIComponent(videoId)}`, {
        signal: controller.signal,
      })
        .then((r) => (r.ok ? r.json() : null))
        .then(
          (
            info: {
              title?: string;
              author?: string;
              thumbnail?: string;
            } | null
          ) => {
            if (!info || controller.signal.aborted) return;
            if (
              !usingHybridRef.current ||
              videoRef.current?.videoId !== videoId
            ) {
              return;
            }
            const author = typeof info.author === "string" ? info.author : "";
            if (author) {
              audioAuthorRef.current = author;
            }
            const currentMeta = videoRef.current || meta;
            const mergedMeta: MiniPlayerVideo = {
              ...currentMeta,
              title:
                isPlaceholderTitle(currentMeta.title) && info.title
                  ? info.title
                  : currentMeta.title,
              thumbnailUrl: currentMeta.thumbnailUrl || info.thumbnail,
            };
            wireMediaSession(mergedMeta, author || "SanTube");
          }
        )
        .catch(() => {
          // Non-fatal; playback already uses /audio/:videoId
        });
    },
    [armHybridTimeout, clearAudioTimeout, clearCoverTimer, wireMediaSession]
  );

  useEffect(() => {
    loadHybridAudioRef.current = loadHybridAudio;
  }, [loadHybridAudio]);

  // Persistent <audio> event wiring (master clock for background playback)
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    const applyPendingSeek = () => {
      if (pendingAudioSeekRef.current === null) return false;
      const target = pendingAudioSeekRef.current;
      try {
        const clamped = Number.isFinite(audio.duration)
          ? Math.min(target, Math.max(0, audio.duration - 0.5))
          : target;
        audio.currentTime = clamped;
        if (
          audio.currentTime < 1 &&
          target > 2 &&
          !pendingAudioSeekRetryRef.current
        ) {
          pendingAudioSeekRetryRef.current = true;
          return false;
        }
        pendingAudioSeekRef.current = null;
        pendingAudioSeekRetryRef.current = false;
        return true;
      } catch {
        return false;
      }
    };

    const onLoadedMetadata = () => {
      if (!audio.getAttribute("src") || !usingHybridRef.current) return;
      applyPendingSeek();
      updateMediaPositionState(audio);
    };

    const onCanPlay = () => {
      if (!audio.getAttribute("src") || !usingHybridRef.current) return;
      clearAudioTimeout();
      setIsAudioBuffering(false);
      if (pendingAudioSeekRef.current !== null && pendingAudioSeekRetryRef.current) {
        applyPendingSeek();
      }
    };

    const onWaiting = () => {
      if (!audio.getAttribute("src") || !usingHybridRef.current) return;
      setIsAudioBuffering(true);
      if (!document.hidden && playerReadyRef.current && playerRef.current) {
        try {
          ignoreIframePauseUntilRef.current = Date.now() + 800;
          playerRef.current.pauseVideo();
        } catch {
          // Ignore
        }
      }
    };

    const onPlaying = () => {
      if (!audio.getAttribute("src") || !usingHybridRef.current) return;
      clearAudioTimeout();
      hasStartedPlayingRef.current = true;
      audioNeedsTapRef.current = false;
      isPlayingRef.current = true;
      setAudioNeedsTap(false);
      setAudioFallbackMessage(null);
      setIsPlaying(true);
      setIsEnded(false);
      setIsAudioBuffering(false);
      setShowLoadingCover(false);
      clearCoverTimer();

      if ("mediaSession" in navigator) {
        try {
          navigator.mediaSession.playbackState = "playing";
        } catch {
          // Ignore
        }
      }
      updateMediaPositionState(audio);
      syncIframeToAudio(audio.currentTime || 0, true);
    };

    const onPause = () => {
      if (!audio.getAttribute("src") || !usingHybridRef.current) return;
      if (audio.ended) return;
      isPlayingRef.current = false;
      setIsPlaying(false);
      setIsAudioBuffering(false);
      if ("mediaSession" in navigator) {
        try {
          navigator.mediaSession.playbackState = "paused";
        } catch {
          // Ignore
        }
      }
      if (!document.hidden && playerReadyRef.current && playerRef.current) {
        try {
          ignoreIframePauseUntilRef.current = Date.now() + 800;
          playerRef.current.pauseVideo();
        } catch {
          // Ignore
        }
      }
    };

    const onTimeUpdate = () => {
      if (!audio.getAttribute("src") || !usingHybridRef.current) return;
      const cur = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
      const dur = Number.isFinite(audio.duration) ? audio.duration : 0;
      if (dur > 0) {
        setProgressPct(Math.min(100, Math.max(0, (cur / dur) * 100)));
      }
      updateMediaPositionState(audio);
    };

    const onEnded = () => {
      if (!audio.getAttribute("src") || !usingHybridRef.current) return;
      isPlayingRef.current = false;
      setIsPlaying(false);
      setIsEnded(true);
      setIsAudioBuffering(false);
      setProgressPct(100);
      if ("mediaSession" in navigator) {
        try {
          navigator.mediaSession.playbackState = "paused";
        } catch {
          // Ignore
        }
      }

      const nextId = videoRef.current?.nextVideoId;
      if (autoplayRef.current && nextId) {
        if (document.hidden || modeRef.current !== "docked") {
          const nextMeta: MiniPlayerVideo = {
            videoId: nextId,
            title: videoRef.current?.nextVideoTitle || "Loading video...",
            thumbnailUrl: `https://i.ytimg.com/vi/${nextId}/hqdefault.jpg`,
          };
          videoRef.current = nextMeta;
          setVideo(nextMeta);
          loadHybridAudioRef.current(nextId, 0, nextMeta);
          if (!document.hidden) {
            syncIframeToAudio(0, true);
          }
        } else {
          setCountdown(3);
        }
      }
    };

    const onError = () => {
      if (
        !audio.getAttribute("src") ||
        !audioVideoIdRef.current ||
        !usingHybridRef.current
      ) {
        return;
      }
      fallbackToIframeRef.current("Background audio unavailable");
    };

    audio.addEventListener("loadedmetadata", onLoadedMetadata);
    audio.addEventListener("canplay", onCanPlay);
    audio.addEventListener("waiting", onWaiting);
    audio.addEventListener("playing", onPlaying);
    audio.addEventListener("pause", onPause);
    audio.addEventListener("timeupdate", onTimeUpdate);
    audio.addEventListener("ended", onEnded);
    audio.addEventListener("error", onError);

    return () => {
      audio.removeEventListener("loadedmetadata", onLoadedMetadata);
      audio.removeEventListener("canplay", onCanPlay);
      audio.removeEventListener("waiting", onWaiting);
      audio.removeEventListener("playing", onPlaying);
      audio.removeEventListener("pause", onPause);
      audio.removeEventListener("timeupdate", onTimeUpdate);
      audio.removeEventListener("ended", onEnded);
      audio.removeEventListener("error", onError);
    };
  }, [clearAudioTimeout, clearCoverTimer, syncIframeToAudio]);

  // Keep muted <iframe> locked to master <audio> clock and catch up after lock screen
  useEffect(() => {
    const syncTimer = window.setInterval(() => {
      if (!usingHybridRef.current || document.hidden) return;
      const audio = audioRef.current;
      const player = playerRef.current;
      const current = videoRef.current;
      if (!audio || !playerReadyRef.current || !player || !current) return;
      if (audio.paused || audio.ended || audio.seeking || audio.readyState < 1) {
        return;
      }
      if (mountedVideoIdRef.current !== current.videoId) return;

      try {
        player.mute();
        const pState = player.getPlayerState();
        if (pState !== 1 && pState !== 2 && pState !== 3) return;

        const videoTime = player.getCurrentTime?.() ?? 0;
        const audioTime = audio.currentTime;
        const prevVideoTime = prevVideoTimeRef.current;
        prevVideoTimeRef.current = videoTime;

        const inSeekCooldown =
          Date.now() - lastProgrammaticSeekRef.current < 2000 ||
          Date.now() - lastVisibilityAtRef.current < 2500;
        if (inSeekCooldown) return;

        const drift = Math.abs(videoTime - audioTime);
        if (prevVideoTime !== null) {
          const iframeJump = Math.abs(videoTime - prevVideoTime);
          // User dragged YouTube's timeline bar on screen
          if (iframeJump > USER_SEEK_JUMP_SEC && drift > 3 && videoTime > 0.25) {
            const dur = Number.isFinite(audio.duration) ? audio.duration : 0;
            const target =
              dur > 0 ? Math.min(dur, Math.max(0, videoTime)) : videoTime;
            audio.currentTime = target;
            updateMediaPositionState(audio);
            return;
          }
        }

        // Video drifted/lagged behind ongoing audio — snap video -> audio
        if ((pState === 1 || pState === 3) && drift > SYNC_DRIFT_SEC) {
          lastProgrammaticSeekRef.current = Date.now();
          prevVideoTimeRef.current = audioTime;
          player.seekTo?.(audioTime, true);
        }
      } catch {
        // Ignore transient player API errors
      }
    }, SYNC_INTERVAL_MS);

    const handleVisibility = () => {
      if (document.hidden) {
        clearIframePauseDebounce();
        return;
      }

      lastVisibilityAtRef.current = Date.now();
      prevVideoTimeRef.current = null;
      if (!usingHybridRef.current) return;

      const audio = audioRef.current;
      const current = videoRef.current;
      if (!audio || !current) return;

      if (!audio.paused && !audio.ended) {
        syncIframeToAudio(audio.currentTime || 0, true);
      } else if (playerReadyRef.current && playerRef.current) {
        syncIframeToAudio(audio.currentTime || 0, false);
      }
    };

    const handlePageHide = () => {
      clearIframePauseDebounce();
    };

    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("pagehide", handlePageHide);
    return () => {
      window.clearInterval(syncTimer);
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("pagehide", handlePageHide);
    };
  }, [clearIframePauseDebounce, syncIframeToAudio]);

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

  const ensureUnmutedIframe = useCallback((player?: YTPlayerInstance | null) => {
    const target = player || playerRef.current;
    if (
      !target ||
      usingHybridRef.current ||
      userMutedRef.current ||
      autoMutedRef.current
    ) {
      return;
    }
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

    const current = videoRef.current;
    if (AUDIO_SERVER_CONFIGURED && current && !hybridFallbackRef.current) {
      loadHybridAudio(current.videoId, resumeSec, current);
      syncIframeToAudio(resumeSec, true);
      return;
    }

    if (playerRef.current) {
      try {
        if (resumeSec > 0 && typeof playerRef.current.seekTo === "function") {
          playerRef.current.seekTo(resumeSec, true);
        }
        ensureUnmutedIframe(playerRef.current);
        playerRef.current.playVideo();
      } catch {
        // Ignore if player is still settling
      }
    }
  }, [ensureUnmutedIframe, loadHybridAudio, syncIframeToAudio]);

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
    clearIframePauseDebounce();
    usingHybridRef.current = false;
    hybridFallbackRef.current = false;
    prevVideoTimeRef.current = null;
    stopAudioElement();
    try {
      ignoreIframePauseUntilRef.current = Date.now() + 800;
      playerRef.current?.pauseVideo?.();
    } catch {
      // Ignore if still settling
    }
    pipOpenedAtRef.current = 0;
    videoRef.current = null;
    isPlayingRef.current = false;
    disconnectObservers();
    watchSlotRef.current = null;
    setAudioFallbackMessage(null);
    setCountdown(null);
    setIsPlaying(false);
    setIsEnded(false);
    setShowLoadingCover(true);
    setProgressPct(0);
    setSlotRect(null);
    setMode("docked");
    setVideo(null);
  }, [
    clearCoverTimer,
    clearIframePauseDebounce,
    clearPrewarmTimer,
    closeExternalPipWindow,
    disconnectObservers,
    stopAudioElement,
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
        if (AUDIO_SERVER_CONFIGURED && !hybridFallbackRef.current) {
          const audio = audioRef.current;
          if (!audio || !audio.getAttribute("src") || audio.paused || audio.ended) {
            loadHybridAudio(meta.videoId, 0, current);
          }
          return;
        }
        if (playerReadyRef.current && playerRef.current) {
          try {
            const state = playerRef.current.getPlayerState();
            if (state !== 1 && state !== 3 && state !== 0) {
              ensureUnmutedIframe(playerRef.current);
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
      hybridFallbackRef.current = false;
      prevVideoTimeRef.current = null;
      setVideo(nextMeta);
      setIsPlaying(false);
      setIsEnded(false);
      setProgressPct(0);
      setCountdown(null);
      setAudioFallbackMessage(null);

      if (window.location.pathname !== "/watch") {
        prewarmTimerRef.current = window.setTimeout(() => {
          prewarmTimerRef.current = null;
          if (
            !watchSlotRef.current &&
            modeRef.current === "docked" &&
            window.location.pathname !== "/watch"
          ) {
            closePlayer();
          }
        }, PREWARM_TIMEOUT_MS);
      }

      // Start master <audio> synchronously inside the user tap gesture
      if (AUDIO_SERVER_CONFIGURED) {
        loadHybridAudio(meta.videoId, 0, nextMeta);
      } else {
        usingHybridRef.current = false;
      }

      setHasMountedPlayer(true);
      setShowLoadingCover(true);
      scheduleCoverHide(COVER_SAFETY_MS);

      if (iframeNodeRef.current) {
        iframeNodeRef.current.title = nextMeta.title;
      }

      const player = playerRef.current;
      if (playerReadyRef.current && player) {
        try {
          if (AUDIO_SERVER_CONFIGURED) {
            player.mute();
          } else if (userMutedRef.current || autoMutedRef.current) {
            player.mute();
            setIsMuted(true);
          } else {
            player.unMute();
            player.setVolume(100);
            setIsMuted(false);
          }
          lastProgrammaticSeekRef.current = Date.now();
          ignoreIframePauseUntilRef.current = Date.now() + 1000;
          mountedVideoIdRef.current = meta.videoId;
          player.loadVideoById?.(meta.videoId, 0);
          if (AUDIO_SERVER_CONFIGURED) {
            // Pause briefly until <audio> starts so picture stays locked to sound
            player.pauseVideo();
          } else {
            player.playVideo();
          }
          return;
        } catch {
          // Fall through to effect / iframe src swap
        }
      }

      if (mountedVideoIdRef.current) {
        mountedVideoIdRef.current = meta.videoId;
      }
      if (apiFailedRef.current && iframeNodeRef.current) {
        iframeNodeRef.current.src = buildEmbedUrl(
          meta.videoId,
          0,
          AUDIO_SERVER_CONFIGURED || autoMutedRef.current || userMutedRef.current
        );
      }
    },
    [
      clearPrewarmTimer,
      closeExternalPipWindow,
      closePlayer,
      ensureUnmutedIframe,
      loadHybridAudio,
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
        (AUDIO_SERVER_CONFIGURED
          ? audioVideoIdRef.current === meta.videoId
          : mountedVideoIdRef.current === meta.videoId);

      if (!isSameVideo && !alreadySwitchedInGesture) {
        if (pipWindowRef.current && !pipWindowRef.current.closed) {
          closeExternalPipWindow();
          pipOpenedAtRef.current = 0;
        }
        videoRef.current = meta;
        hybridFallbackRef.current = false;
        prevVideoTimeRef.current = null;
        setCountdown(null);
        setIsPlaying(false);
        setIsEnded(false);
        setProgressPct(0);
        setAudioFallbackMessage(null);
        setVideo(meta);
        setMode("docked");

        if (AUDIO_SERVER_CONFIGURED) {
          loadHybridAudio(meta.videoId, 0, meta);
        } else {
          usingHybridRef.current = false;
        }

        setHasMountedPlayer(true);
        setShowLoadingCover(true);
        scheduleCoverHide(COVER_SAFETY_MS);

        const player = playerRef.current;
        if (playerReadyRef.current && player) {
          try {
            if (iframeNodeRef.current) {
              iframeNodeRef.current.title = meta.title;
            }
            if (AUDIO_SERVER_CONFIGURED) {
              player.mute();
            } else if (userMutedRef.current || autoMutedRef.current) {
              player.mute();
              setIsMuted(true);
            } else {
              player.unMute();
              player.setVolume(100);
              setIsMuted(false);
            }
            lastProgrammaticSeekRef.current = Date.now();
            ignoreIframePauseUntilRef.current = Date.now() + 1000;
            mountedVideoIdRef.current = meta.videoId;
            player.loadVideoById?.(meta.videoId, 0);
            if (AUDIO_SERVER_CONFIGURED) {
              player.pauseVideo();
            } else {
              player.playVideo();
            }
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
      loadHybridAudio,
      scheduleCoverHide,
    ]
  );

  const updateActiveMeta = useCallback(
    (meta: MiniPlayerVideo) => {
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
        if (usingHybridRef.current && audioVideoIdRef.current === meta.videoId) {
          wireMediaSession(nextMeta);
        }
        return nextMeta;
      });
    },
    [wireMediaSession]
  );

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
    [closePlayer, disconnectObservers]
  );

  // Mount ONE persistent warm iframe with YouTube's single native UI (controls=1)
  useEffect(() => {
    const host = playerHostRef.current;
    if (!host || !hasMountedPlayer) return;
    const startVideoId = videoRef.current?.videoId;
    if (!startVideoId) return;

    const initialSeek = pendingIframeSeekRef.current;
    pendingIframeSeekRef.current = 0;

    // Always start muted when hybrid background audio drives the sound
    const startMuted = usingHybridRef.current || isTouchMobile();
    if (!usingHybridRef.current) {
      autoMutedRef.current = startMuted;
      setIsMuted(startMuted);
    }

    let cancelled = false;
    playerReadyRef.current = false;
    apiFailedRef.current = false;
    mountedVideoIdRef.current = startVideoId;
    setShowLoadingCover(true);
    scheduleCoverHide(COVER_SAFETY_MS);

    const iframe = document.createElement("iframe");
    iframe.id = "santube-persistent-player";
    iframe.src = buildEmbedUrl(startVideoId, initialSeek, startMuted);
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
                  ignoreIframePauseUntilRef.current = Date.now() + 800;
                  event.target.pauseVideo();
                } catch {
                  // Ignore
                }
                return;
              }

              // Hybrid mode: keep iframe strictly muted and locked to <audio>
              if (usingHybridRef.current) {
                try {
                  event.target.mute();
                  const audio = audioRef.current;
                  const targetSec = audio?.currentTime || 0;
                  if (desiredId !== startVideoId) {
                    mountedVideoIdRef.current = desiredId;
                    lastProgrammaticSeekRef.current = Date.now();
                    event.target.loadVideoById?.(desiredId, targetSec);
                  } else if (targetSec > 0.8) {
                    lastProgrammaticSeekRef.current = Date.now();
                    event.target.seekTo?.(targetSec, true);
                  }

                  if (
                    hasStartedPlayingRef.current &&
                    audio &&
                    !audio.paused &&
                    !audio.ended
                  ) {
                    event.target.playVideo();
                    setShowLoadingCover(false);
                    clearCoverTimer();
                  } else {
                    ignoreIframePauseUntilRef.current = Date.now() + 800;
                    event.target.pauseVideo();
                    scheduleCoverHide(COVER_BLOCKED_MS);
                  }
                } catch {
                  scheduleCoverHide(COVER_BLOCKED_MS);
                }
                return;
              }

              // Fallback / iframe-only mode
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
                  scheduleCoverHide(COVER_BLOCKED_MS);
                }
              } catch {
                scheduleCoverHide(COVER_BLOCKED_MS);
              }
            },
            onStateChange: (event) => {
              if (cancelled || !videoRef.current) return;

              // Hybrid mode: <audio> is master; ignore lock-screen iframe pauses
              if (usingHybridRef.current) {
                const audio = audioRef.current;
                if (event.data === 1) {
                  clearIframePauseDebounce();
                  setShowLoadingCover(false);
                  clearCoverTimer();
                  try {
                    event.target.mute();
                  } catch {
                    // Ignore
                  }
                  if (audio && audio.paused && !audio.ended && !document.hidden) {
                    if (!hasStartedPlayingRef.current && audioNeedsTapRef.current) {
                      enablePlaybackAudioSession();
                      audioNeedsTapRef.current = false;
                      setAudioNeedsTap(false);
                      audio.play().catch(() => {});
                    } else if (hasStartedPlayingRef.current) {
                      enablePlaybackAudioSession();
                      audio.play().catch(() => {});
                    } else {
                      // Still waiting for initial <audio> buffer
                      try {
                        ignoreIframePauseUntilRef.current = Date.now() + 800;
                        event.target.pauseVideo();
                      } catch {
                        // Ignore
                      }
                    }
                  }
                } else if (event.data === 2) {
                  if (
                    Date.now() < ignoreIframePauseUntilRef.current ||
                    document.hidden ||
                    document.visibilityState !== "visible" ||
                    Date.now() - lastVisibilityAtRef.current < 1000
                  ) {
                    return;
                  }
                  // Debounce so a lock-screen transition never pauses <audio>
                  clearIframePauseDebounce();
                  pendingIframePauseDebounceRef.current = window.setTimeout(
                    () => {
                      pendingIframePauseDebounceRef.current = null;
                      if (
                        !usingHybridRef.current ||
                        document.hidden ||
                        document.visibilityState !== "visible" ||
                        Date.now() - lastVisibilityAtRef.current < 1000
                      ) {
                        return;
                      }
                      const curAudio = audioRef.current;
                      if (curAudio && !curAudio.paused && !curAudio.ended) {
                        curAudio.pause();
                      }
                    },
                    IFRAME_PAUSE_DEBOUNCE_MS
                  );
                }
                return;
              }

              // Fallback / iframe-only mode
              if (event.data === 1) {
                isPlayingRef.current = true;
                setIsPlaying(true);
                setIsEnded(false);
                setShowLoadingCover(false);
                clearCoverTimer();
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
      clearIframePauseDebounce();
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
    hasMountedPlayer,
    clearCoverTimer,
    clearIframePauseDebounce,
    scheduleCoverHide,
    syncProgress,
  ]);

  // Fallback warm switch when video changes outside a VideoCard tap
  useEffect(() => {
    if (!activeVideoId) return;

    if (
      AUDIO_SERVER_CONFIGURED &&
      !hybridFallbackRef.current &&
      audioVideoIdRef.current !== activeVideoId &&
      videoRef.current
    ) {
      loadHybridAudio(activeVideoId, 0, videoRef.current);
    }

    if (
      !mountedVideoIdRef.current ||
      mountedVideoIdRef.current === activeVideoId
    ) {
      return;
    }

    mountedVideoIdRef.current = activeVideoId;
    prevVideoTimeRef.current = null;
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
          lastProgrammaticSeekRef.current = Date.now();
          ignoreIframePauseUntilRef.current = Date.now() + 1000;
          if (usingHybridRef.current) {
            player.mute();
            player.loadVideoById(activeVideoId, 0);
            player.pauseVideo();
          } else {
            player.loadVideoById(activeVideoId, 0);
            ensureUnmutedIframe(player);
            player.playVideo();
          }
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
        usingHybridRef.current || autoMutedRef.current || userMutedRef.current
      );
      setShowLoadingCover(false);
      clearCoverTimer();
    }
  }, [
    activeVideoId,
    clearCoverTimer,
    ensureUnmutedIframe,
    loadHybridAudio,
    scheduleCoverHide,
  ]);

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
        title: nextTitle || "Loading video...",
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

  // Kept as a no-op so existing WatchPlayer.tsx consumers still compile cleanly
  const toggleAudioMode = useCallback(() => {}, []);

  const toggleMute = useCallback(() => {
    if (usingHybridRef.current && audioRef.current) {
      const nextMuted = !userMutedRef.current;
      userMutedRef.current = nextMuted;
      audioRef.current.muted = nextMuted;
      setIsMuted(nextMuted);
      return;
    }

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
      pipOpenedAtRef.current = 0;
    }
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
      if (usingHybridRef.current && audioRef.current) {
        startSec = Math.floor(audioRef.current.currentTime || 0);
        audioRef.current.pause();
      } else {
        try {
          startSec = Math.floor(playerRef.current?.getCurrentTime?.() || 0);
        } catch {
          startSec = 0;
        }
      }
      try {
        ignoreIframePauseUntilRef.current = Date.now() + 800;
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
    if (usingHybridRef.current) {
      const audio = audioRef.current;
      const current = videoRef.current;
      if (!audio || !current) return;

      if (!audio.getAttribute("src")) {
        loadHybridAudio(current.videoId, 0, current);
        return;
      }

      if (audio.ended || isEnded) {
        pendingAudioSeekRef.current = null;
        audio.currentTime = 0;
        setIsEnded(false);
        setProgressPct(0);
        audioNeedsTapRef.current = false;
        setAudioNeedsTap(false);
        enablePlaybackAudioSession();
        if (!hasStartedPlayingRef.current) armHybridTimeout();
        audio.play().catch(() => {});
        syncIframeToAudio(0, true);
        return;
      }

      if (!audio.paused) {
        isPlayingRef.current = false;
        setIsPlaying(false);
        audio.pause();
        syncProgress();
      } else {
        setIsEnded(false);
        audioNeedsTapRef.current = false;
        setAudioNeedsTap(false);
        enablePlaybackAudioSession();
        if (!hasStartedPlayingRef.current) {
          setIsAudioBuffering(true);
          armHybridTimeout();
        }
        audio.play().catch((err: unknown) => {
          const name =
            err && typeof err === "object" && "name" in err
              ? String((err as { name?: unknown }).name)
              : "";
          if (name === "AbortError") return;
          fallbackToIframe("Background audio unavailable");
        });
      }
      return;
    }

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
        ensureUnmutedIframe(player);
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
        ensureUnmutedIframe(player);
        setIsEnded(false);
        player.playVideo();
      }
    } catch {
      // Ignore
    }
  }

  function handleRetryHybridAudio() {
    const current = videoRef.current;
    if (!current || !AUDIO_SERVER_CONFIGURED) return;
    let resumeSec = 0;
    try {
      resumeSec = Math.floor(playerRef.current?.getCurrentTime?.() || 0);
    } catch {
      resumeSec = 0;
    }
    try {
      playerRef.current?.mute?.();
      ignoreIframePauseUntilRef.current = Date.now() + 800;
      playerRef.current?.pauseVideo?.();
    } catch {
      // Ignore
    }
    hybridFallbackRef.current = false;
    setAudioFallbackMessage(null);
    loadHybridAudio(current.videoId, resumeSec, current);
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
        audioMode: false,
        audioServerConfigured: AUDIO_SERVER_CONFIGURED,
        isMuted,
        supportsExternalPip,
        dockDragging: false,
        playVideoInGesture,
        registerWatchSlot,
        updateActiveMeta,
        unregisterWatchSlot,
        toggleAutoplay,
        toggleAudioMode,
        toggleMute,
        minimizeToCorner,
        toggleExternalPip,
        closePlayer,
      }}
    >
      {children}

      {/* Single persistent <audio> element used as the master clock for background play */}
      <audio ref={audioRef} playsInline preload="auto" className="hidden" />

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

        {/* Brief loading cover while video/audio initializes */}
        {isDockedVisible && showLoadingCover && !audioNeedsTap && posterUrl && (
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

        {/* Direct-link autoplay unlock overlay so the first tap unlocks <audio> */}
        {isDockedVisible && audioNeedsTap && video && (
          <button
            type="button"
            onClick={handleTogglePlayOrReplay}
            aria-label="Play with background audio"
            className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 bg-black/45 text-white backdrop-blur-[1px] transition hover:bg-black/55"
          >
            {posterUrl && (
              <img
                src={posterUrl}
                alt=""
                referrerPolicy="no-referrer"
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 -z-10 h-full w-full object-cover opacity-55"
              />
            )}
            <span className="flex h-14 w-14 items-center justify-center rounded-full bg-white text-black shadow-lg">
              <svg
                viewBox="0 0 24 24"
                className="h-6 w-6 translate-x-[1px]"
                fill="currentColor"
                aria-hidden="true"
              >
                <path d="M8 5.5v13l10.5-6.5L8 5.5z" />
              </svg>
            </span>
            <span className="rounded-full bg-black/65 px-3 py-1 text-xs font-medium">
              Tap to play
            </span>
          </button>
        )}

        {/* Subtle status pill while proxy audio connects/buffers */}
        {isDockedVisible &&
          isAudioBuffering &&
          !audioNeedsTap &&
          !audioFallbackMessage && (
            <div className="pointer-events-none absolute right-3 top-3 z-20 flex items-center gap-1.5 rounded-full bg-black/65 px-2.5 py-1 text-[11px] font-medium text-white backdrop-blur-sm">
              <span className="h-2.5 w-2.5 animate-spin rounded-full border-[1.5px] border-white/30 border-t-white" />
              <span>Starting audio…</span>
            </div>
          )}

        {/* Subtle fallback pill if Render is down/blocked (video plays via iframe) */}
        {isDockedVisible && audioFallbackMessage && (
          <div className="absolute left-3 top-3 z-20 flex items-center gap-2 rounded-full bg-black/75 px-3 py-1 text-[11px] text-white backdrop-blur-sm">
            <span className="text-zinc-200">{audioFallbackMessage}</span>
            {AUDIO_SERVER_CONFIGURED && (
              <button
                type="button"
                onClick={handleRetryHybridAudio}
                className="font-semibold text-white underline decoration-white/60 underline-offset-2"
              >
                Retry
              </button>
            )}
            <button
              type="button"
              onClick={() => setAudioFallbackMessage(null)}
              aria-label="Dismiss notice"
              className="text-zinc-400 hover:text-white"
            >
              ×
            </button>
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
                      title: title || "Loading video...",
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
