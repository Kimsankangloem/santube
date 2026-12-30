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
const AUDIO_MODE_STORAGE_KEY = "santube_audio_mode";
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

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${m}:${String(s).padStart(2, "0")}`;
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
  const [audioMode, setAudioMode] = useState(false);
  const [audioAuthor, setAudioAuthor] = useState("");
  const [audioError, setAudioError] = useState<string | null>(null);
  const [audioTime, setAudioTime] = useState(0);
  const [audioDuration, setAudioDuration] = useState(0);
  const [isAudioBuffering, setIsAudioBuffering] = useState(false);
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
  const resizeObserverRef = useRef<ResizeObserver | null>(null);
  const infoAbortRef = useRef<AbortController | null>(null);

  const shouldPopMiniRef = useRef(false);
  const userMutedRef = useRef(false);
  const autoMutedRef = useRef(false);
  const mountedVideoIdRef = useRef<string | null>(null);
  const audioVideoIdRef = useRef<string | null>(null);
  const audioAuthorRef = useRef("");
  const audioHydratedRef = useRef(false);
  const pendingAudioSeekRef = useRef<number | null>(null);
  const pendingAudioSeekRetryRef = useRef(false);
  const pendingIframeSeekRef = useRef(0);
  const playerReadyRef = useRef(false);
  const apiFailedRef = useRef(false);

  const videoRef = useRef<MiniPlayerVideo | null>(null);
  const modeRef = useRef<PlayerMode>("docked");
  const autoplayRef = useRef(true);
  const audioModeRef = useRef(false);
  const isPlayingRef = useRef(false);

  const loadAudioStreamRef = useRef<
    (videoId: string, startSec: number, meta: MiniPlayerVideo) => void
  >(() => {});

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
    audioModeRef.current = audioMode;
  }, [audioMode]);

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
      const savedAudio = window.localStorage.getItem(AUDIO_MODE_STORAGE_KEY);
      if (savedAudio === "1" || savedAudio === "true") {
        audioModeRef.current = true;
        setAudioMode(true);
      }
    } catch {
      // Ignore storage errors
    }
    audioHydratedRef.current = true;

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

  const getEffectiveAudioMode = useCallback((): boolean => {
    if (audioModeRef.current) return true;
    if (!audioHydratedRef.current && typeof window !== "undefined") {
      try {
        const saved = window.localStorage.getItem(AUDIO_MODE_STORAGE_KEY);
        if (saved === "1" || saved === "true") {
          audioModeRef.current = true;
          audioHydratedRef.current = true;
          setAudioMode(true);
          return true;
        }
      } catch {
        // Ignore storage errors
      }
      audioHydratedRef.current = true;
    }
    return audioModeRef.current;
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
          if (!audio || !audioModeRef.current) return;
          enablePlaybackAudioSession();
          audio.play().catch(() => {});
        });

        navigator.mediaSession.setActionHandler("pause", () => {
          const audio = audioRef.current;
          if (!audio || !audioModeRef.current) return;
          audio.pause();
        });

        navigator.mediaSession.setActionHandler("seekbackward", (d) => {
          const audio = audioRef.current;
          if (!audio || !audioModeRef.current) return;
          pendingAudioSeekRef.current = null;
          audio.currentTime = Math.max(
            0,
            audio.currentTime - (d.seekOffset || 10)
          );
          updateMediaPositionState(audio);
        });

        navigator.mediaSession.setActionHandler("seekforward", (d) => {
          const audio = audioRef.current;
          if (!audio || !audioModeRef.current) return;
          pendingAudioSeekRef.current = null;
          const dur = Number.isFinite(audio.duration)
            ? audio.duration
            : audio.currentTime + 10;
          audio.currentTime = Math.min(
            dur,
            audio.currentTime + (d.seekOffset || 10)
          );
          updateMediaPositionState(audio);
        });

        navigator.mediaSession.setActionHandler("seekto", (d) => {
          const audio = audioRef.current;
          if (!audio || !audioModeRef.current) return;
          if (typeof d.seekTime === "number") {
            pendingAudioSeekRef.current = null;
            audio.currentTime = d.seekTime;
            updateMediaPositionState(audio);
          }
        });

        navigator.mediaSession.setActionHandler("nexttrack", () => {
          const next = videoRef.current?.nextVideoId;
          if (!next || !audioModeRef.current) return;
          const nextMeta: MiniPlayerVideo = {
            videoId: next,
            title: videoRef.current?.nextVideoTitle || "Loading video...",
            thumbnailUrl: `https://i.ytimg.com/vi/${next}/hqdefault.jpg`,
          };
          videoRef.current = nextMeta;
          setVideo(nextMeta);
          loadAudioStreamRef.current(next, 0, nextMeta);
        });
      } catch {
        // Ignore if a handler isn't supported
      }
    },
    []
  );

  const stopAudioElement = useCallback(() => {
    if (infoAbortRef.current) {
      infoAbortRef.current.abort();
      infoAbortRef.current = null;
    }
    pendingAudioSeekRef.current = null;
    pendingAudioSeekRetryRef.current = false;
    audioVideoIdRef.current = null;
    audioAuthorRef.current = "";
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
    setAudioAuthor("");
    setAudioError(null);
    setAudioTime(0);
    setAudioDuration(0);
    setIsAudioBuffering(false);
    clearMediaSession();
  }, []);

  const loadAudioStream = useCallback(
    (videoId: string, startSec: number, meta: MiniPlayerVideo) => {
      try {
        playerRef.current?.pauseVideo?.();
      } catch {
        // Ignore
      }
      clearCoverTimer();
      setShowLoadingCover(false);
      setIsMuted(false);

      if (!AUDIO_SERVER_CONFIGURED) {
        setAudioError(
          "Set NEXT_PUBLIC_AUDIO_SERVER_URL in .env.local and restart Next.js."
        );
        setIsAudioBuffering(false);
        setIsPlaying(false);
        isPlayingRef.current = false;
        return;
      }

      const audio = audioRef.current;
      if (!audio) return;

      if (infoAbortRef.current) {
        infoAbortRef.current.abort();
        infoAbortRef.current = null;
      }

      const safeStart = startSec > 0 ? startSec : 0;

      // Same track already attached — just resume (and seek if requested)
      if (audioVideoIdRef.current === videoId && audio.getAttribute("src")) {
        if (safeStart > 0) {
          if (audio.readyState >= 1) {
            try {
              audio.currentTime = safeStart;
              setAudioTime(safeStart);
            } catch {
              pendingAudioSeekRef.current = safeStart;
            }
          } else {
            pendingAudioSeekRef.current = safeStart;
          }
        }
        setAudioError(null);
        setIsEnded(false);
        enablePlaybackAudioSession();
        wireMediaSession(meta);
        audio.play().catch((err: unknown) => {
          const name =
            err && typeof err === "object" && "name" in err
              ? String((err as { name?: unknown }).name)
              : "";
          if (name === "AbortError") return;
          setIsAudioBuffering(false);
          setIsPlaying(false);
          isPlayingRef.current = false;
          if (name !== "NotAllowedError") {
            setAudioError("Could not start audio stream.");
          }
        });
        return;
      }

      audioVideoIdRef.current = videoId;
      audioAuthorRef.current = "";
      setAudioAuthor("");
      setAudioError(null);
      setAudioTime(safeStart);
      setAudioDuration(0);
      setProgressPct(0);
      setIsEnded(false);
      setIsPlaying(false);
      isPlayingRef.current = false;
      setIsAudioBuffering(true);
      pendingAudioSeekRef.current = safeStart > 0 ? safeStart : null;
      pendingAudioSeekRetryRef.current = false;

      enablePlaybackAudioSession();
      wireMediaSession(meta, "SanTube");

      audio.src = `${AUDIO_SERVER_URL}/audio/${encodeURIComponent(videoId)}`;
      audio.load();
      audio.play().catch((err: unknown) => {
        const name =
          err && typeof err === "object" && "name" in err
            ? String((err as { name?: unknown }).name)
            : "";
        if (name === "AbortError") return;
        setIsAudioBuffering(false);
        setIsPlaying(false);
        isPlayingRef.current = false;
        if (name !== "NotAllowedError") {
          setAudioError("Could not start audio stream.");
        }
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
              duration?: number;
            } | null
          ) => {
            if (!info || controller.signal.aborted) return;
            if (
              !audioModeRef.current ||
              videoRef.current?.videoId !== videoId
            ) {
              return;
            }
            const author = typeof info.author === "string" ? info.author : "";
            if (author) {
              audioAuthorRef.current = author;
              setAudioAuthor(author);
            }
            if (
              typeof info.duration === "number" &&
              info.duration > 0 &&
              !Number.isFinite(audio.duration)
            ) {
              setAudioDuration(info.duration);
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
    [clearCoverTimer, wireMediaSession]
  );

  useEffect(() => {
    loadAudioStreamRef.current = loadAudioStream;
  }, [loadAudioStream]);

  // Persistent <audio> event wiring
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
        setAudioTime(audio.currentTime);
        if (audio.currentTime < 1 && target > 2 && !pendingAudioSeekRetryRef.current) {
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
      if (!audio.getAttribute("src") || !audioModeRef.current) return;
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        setAudioDuration(audio.duration);
      }
      applyPendingSeek();
      updateMediaPositionState(audio);
    };

    const onCanPlay = () => {
      if (!audio.getAttribute("src") || !audioModeRef.current) return;
      setIsAudioBuffering(false);
      if (pendingAudioSeekRef.current !== null && pendingAudioSeekRetryRef.current) {
        applyPendingSeek();
      }
    };

    const onWaiting = () => {
      if (!audio.getAttribute("src") || !audioModeRef.current) return;
      setIsAudioBuffering(true);
    };

    const onPlaying = () => {
      if (!audio.getAttribute("src") || !audioModeRef.current) return;
      isPlayingRef.current = true;
      setIsPlaying(true);
      setIsEnded(false);
      setIsAudioBuffering(false);
      setAudioError(null);
      if ("mediaSession" in navigator) {
        try {
          navigator.mediaSession.playbackState = "playing";
        } catch {
          // Ignore
        }
      }
      updateMediaPositionState(audio);
    };

    const onPause = () => {
      if (!audio.getAttribute("src") || !audioModeRef.current) return;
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
    };

    const onTimeUpdate = () => {
      if (!audio.getAttribute("src") || !audioModeRef.current) return;
      const cur = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
      const dur = Number.isFinite(audio.duration) ? audio.duration : 0;
      setAudioTime(cur);
      if (dur > 0) {
        setAudioDuration(dur);
        setProgressPct(Math.min(100, Math.max(0, (cur / dur) * 100)));
      }
      updateMediaPositionState(audio);
    };

    const onEnded = () => {
      if (!audio.getAttribute("src") || !audioModeRef.current) return;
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
          loadAudioStreamRef.current(nextId, 0, nextMeta);
        } else {
          setCountdown(3);
        }
      }
    };

    const onError = () => {
      if (!audio.getAttribute("src") || !audioVideoIdRef.current) return;
      if (!audioModeRef.current) return;
      isPlayingRef.current = false;
      setIsPlaying(false);
      setIsAudioBuffering(false);
      setAudioError("Audio playback failed (check server logs or video ID).");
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
  }, []);

  const syncProgress = useCallback(() => {
    if (audioModeRef.current) {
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

    if (audioModeRef.current && videoRef.current) {
      loadAudioStream(videoRef.current.videoId, resumeSec, videoRef.current);
      return;
    }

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
  }, [ensureUnmuted, loadAudioStream]);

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
    stopAudioElement();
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
    stopAudioElement,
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

      const useAudio = getEffectiveAudioMode();
      const current = videoRef.current;

      if (current?.videoId === meta.videoId) {
        if (useAudio) {
          const audio = audioRef.current;
          if (!audio || !audio.getAttribute("src") || audio.paused || audio.ended) {
            loadAudioStream(meta.videoId, 0, current);
          }
          return;
        }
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
      setVideo(nextMeta);
      setIsPlaying(false);
      setIsEnded(false);
      setProgressPct(0);
      setCountdown(null);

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

      if (useAudio) {
        loadAudioStream(meta.videoId, 0, nextMeta);
        return;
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
          // Fall through to Effect / iframe src swap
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
      getEffectiveAudioMode,
      loadAudioStream,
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

      const useAudio = getEffectiveAudioMode();
      const current = videoRef.current;
      const isSameVideo = current?.videoId === meta.videoId;
      const alreadySwitchedInGesture =
        Boolean(current) &&
        !isSameVideo &&
        (useAudio
          ? audioVideoIdRef.current === meta.videoId
          : mountedVideoIdRef.current === meta.videoId);

      if (!isSameVideo && !alreadySwitchedInGesture) {
        if (pipWindowRef.current && !pipWindowRef.current.closed) {
          closeExternalPipWindow();
          pipOpenedAtRef.current = 0;
        }
        videoRef.current = meta;
        setCountdown(null);
        setIsPlaying(false);
        setIsEnded(false);
        setProgressPct(0);
        setVideo(meta);
        setMode("docked");

        if (useAudio) {
          loadAudioStream(meta.videoId, 0, meta);
          return;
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
      getEffectiveAudioMode,
      loadAudioStream,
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
        if (audioModeRef.current && audioVideoIdRef.current === meta.videoId) {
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
    [disconnectObservers, closePlayer]
  );

  // Mount ONE persistent warm iframe with YouTube's single native UI (controls=1)
  useEffect(() => {
    const host = playerHostRef.current;
    if (!host || !hasMountedPlayer) return;
    const startVideoId = videoRef.current?.videoId;
    if (!startVideoId) return;

    const initialSeek = pendingIframeSeekRef.current;
    pendingIframeSeekRef.current = 0;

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
              if (!desiredId || audioModeRef.current) {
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
              if (cancelled || !videoRef.current || audioModeRef.current) return;
              if (event.data === 1) {
                isPlayingRef.current = true;
                setIsPlaying(true);
                setIsEnded(false);
                setShowLoadingCover(false);
                clearCoverTimer();
                // Do NOT call unMute() here — unmuting outside a tap makes iOS pause again.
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

    if (audioModeRef.current) {
      if (audioVideoIdRef.current === activeVideoId) return;
      const meta = videoRef.current;
      if (meta) {
        loadAudioStream(activeVideoId, 0, meta);
      }
      return;
    }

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
  }, [
    activeVideoId,
    clearCoverTimer,
    ensureUnmuted,
    loadAudioStream,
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

  const toggleAudioMode = useCallback(() => {
    const next = !audioModeRef.current;
    audioHydratedRef.current = true;
    audioModeRef.current = next;
    setAudioMode(next);
    setCountdown(null);
    try {
      window.localStorage.setItem(AUDIO_MODE_STORAGE_KEY, next ? "1" : "0");
    } catch {
      // Ignore storage errors
    }

    const current = videoRef.current;
    if (!current) return;

    if (next) {
      let resumeSec = 0;
      if (pipWindowRef.current && !pipWindowRef.current.closed) {
        const elapsedSec =
          pipOpenedAtRef.current > 0
            ? Math.floor((Date.now() - pipOpenedAtRef.current) / 1000)
            : 0;
        resumeSec = pipStartSecRef.current + Math.max(0, elapsedSec);
        closeExternalPipWindow();
        pipOpenedAtRef.current = 0;
        setMode(watchSlotRef.current ? "docked" : "mini");
      } else {
        try {
          resumeSec = Math.floor(playerRef.current?.getCurrentTime?.() || 0);
        } catch {
          resumeSec = 0;
        }
      }
      try {
        playerRef.current?.pauseVideo?.();
      } catch {
        // Ignore
      }
      loadAudioStream(current.videoId, resumeSec, current);
    } else {
      const resumeSec = Math.floor(audioRef.current?.currentTime || 0);
      stopAudioElement();
      isPlayingRef.current = false;
      setIsPlaying(false);
      setIsEnded(false);
      setProgressPct(0);

      if (!hasMountedPlayer) {
        pendingIframeSeekRef.current = resumeSec;
        setHasMountedPlayer(true);
        return;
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
          if (mountedVideoIdRef.current === current.videoId) {
            if (resumeSec > 0) player.seekTo?.(resumeSec, true);
          } else {
            mountedVideoIdRef.current = current.videoId;
            player.loadVideoById?.(current.videoId, resumeSec);
          }
          player.playVideo();
          return;
        } catch {
          // Fall through
        }
      }

      if (apiFailedRef.current && iframeNodeRef.current) {
        mountedVideoIdRef.current = current.videoId;
        iframeNodeRef.current.src = buildEmbedUrl(
          current.videoId,
          resumeSec,
          autoMutedRef.current || userMutedRef.current
        );
      }
    }
  }, [
    closeExternalPipWindow,
    hasMountedPlayer,
    loadAudioStream,
    stopAudioElement,
  ]);

  const toggleMute = useCallback(() => {
    if (audioModeRef.current) return;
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
    if (!current || audioModeRef.current) return;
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
    if (audioModeRef.current) {
      const audio = audioRef.current;
      const current = videoRef.current;
      if (!audio || !current) return;
      if (!audio.getAttribute("src")) {
        loadAudioStream(current.videoId, 0, current);
        return;
      }
      if (audio.ended || isEnded) {
        pendingAudioSeekRef.current = null;
        audio.currentTime = 0;
        setAudioTime(0);
        setIsEnded(false);
        setProgressPct(0);
        enablePlaybackAudioSession();
        audio.play().catch(() => {});
        return;
      }
      if (!audio.paused) {
        isPlayingRef.current = false;
        setIsPlaying(false);
        audio.pause();
        syncProgress();
      } else {
        setIsEnded(false);
        setAudioError(null);
        enablePlaybackAudioSession();
        audio.play().catch(() => {
          setAudioError("Tap Play again or check your audio server.");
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

  function handleSeekAudio(seconds: number) {
    const audio = audioRef.current;
    if (!audio || !Number.isFinite(seconds)) return;
    pendingAudioSeekRef.current = null;
    const dur = Number.isFinite(audio.duration) ? audio.duration : audioDuration;
    const clamped =
      dur > 0 ? Math.min(dur, Math.max(0, seconds)) : Math.max(0, seconds);
    try {
      audio.currentTime = clamped;
    } catch {
      // Ignore
    }
    setAudioTime(clamped);
    if (dur > 0) {
      setProgressPct(Math.min(100, Math.max(0, (clamped / dur) * 100)));
    }
    updateMediaPositionState(audio);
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
        audioMode,
        audioServerConfigured: AUDIO_SERVER_CONFIGURED,
        isMuted: audioMode ? false : isMuted,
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

      {/* Single persistent <audio> element for background playback */}
      <audio ref={audioRef} playsInline preload="metadata" className="hidden" />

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
        <div
          ref={playerHostRef}
          className={audioMode ? "hidden" : "h-full w-full"}
        />

        {/* Docked background audio UI */}
        {isDockedVisible && audioMode && video && (
          <div className="relative z-20 flex h-full w-full flex-col justify-between overflow-hidden bg-zinc-950 p-3 text-white sm:p-5">
            {posterUrl && (
              <img
                src={posterUrl}
                alt=""
                aria-hidden="true"
                referrerPolicy="no-referrer"
                className="pointer-events-none absolute inset-0 h-full w-full scale-110 object-cover opacity-30 blur-2xl"
              />
            )}
            <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/85 via-black/45 to-black/60" />

            {/* Top artwork & meta */}
            <div className="relative z-10 flex items-center gap-3">
              {posterUrl && (
                <img
                  src={posterUrl}
                  alt=""
                  referrerPolicy="no-referrer"
                  className="h-12 w-16 shrink-0 rounded-lg object-cover ring-1 ring-white/15 sm:h-16 sm:w-24"
                />
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-white sm:text-base">
                  {video.title}
                </p>
                <p className="truncate text-xs text-zinc-300">
                  {audioAuthor || "Background audio"}
                </p>
              </div>
            </div>

            {/* Center controls */}
            <div className="relative z-10 flex flex-col items-center gap-1.5">
              <div className="flex items-center gap-5">
                <button
                  type="button"
                  onClick={() => handleSeekAudio(audioTime - 10)}
                  aria-label="Back 10 seconds"
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white backdrop-blur transition hover:bg-white/20 active:scale-90"
                >
                  <span className="text-[11px] font-semibold">-10</span>
                </button>
                <button
                  type="button"
                  onClick={handleTogglePlayOrReplay}
                  aria-label={
                    isEnded
                      ? "Replay audio"
                      : isPlaying
                        ? "Pause audio"
                        : "Play audio"
                  }
                  className="flex h-12 w-12 items-center justify-center rounded-full bg-white text-black shadow-lg transition hover:bg-zinc-200 active:scale-95 sm:h-14 sm:w-14"
                >
                  {isAudioBuffering ? (
                    <span className="h-5 w-5 animate-spin rounded-full border-2 border-black/25 border-t-black" />
                  ) : isEnded ? (
                    <svg
                      viewBox="0 0 24 24"
                      className="h-5 w-5"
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
                      className="h-5 w-5"
                      fill="currentColor"
                      aria-hidden="true"
                    >
                      <rect x="6.5" y="5" width="4" height="14" rx="1" />
                      <rect x="13.5" y="5" width="4" height="14" rx="1" />
                    </svg>
                  ) : (
                    <svg
                      viewBox="0 0 24 24"
                      className="h-5 w-5 translate-x-[1px]"
                      fill="currentColor"
                      aria-hidden="true"
                    >
                      <path d="M8 5.5v13l10.5-6.5L8 5.5z" />
                    </svg>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => handleSeekAudio(audioTime + 10)}
                  aria-label="Forward 10 seconds"
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white backdrop-blur transition hover:bg-white/20 active:scale-90"
                >
                  <span className="text-[11px] font-semibold">+10</span>
                </button>
              </div>
              {audioError && (
                <p className="max-w-full truncate text-xs text-red-300">
                  {audioError}
                </p>
              )}
            </div>

            {/* Bottom scrubber */}
            <div className="relative z-10 flex items-center gap-2.5">
              <span className="w-10 text-right text-[11px] tabular-nums text-zinc-300">
                {formatTime(audioTime)}
              </span>
              <input
                type="range"
                min={0}
                max={audioDuration > 0 ? audioDuration : 1}
                step={0.1}
                value={audioDuration > 0 ? Math.min(audioTime, audioDuration) : 0}
                onChange={(e) => handleSeekAudio(Number(e.target.value))}
                disabled={audioDuration <= 0}
                aria-label="Seek audio"
                className="h-1 flex-1 cursor-pointer accent-[#ff0000] disabled:opacity-40"
              />
              <span className="w-10 text-[11px] tabular-nums text-zinc-300">
                {formatTime(audioDuration)}
              </span>
            </div>
          </div>
        )}

        {/* Brief loading cover only until video playback starts or autoplay needs a tap */}
        {isDockedVisible && !audioMode && showLoadingCover && posterUrl && (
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
            {audioMode && posterUrl && (
              <div className="pointer-events-none absolute inset-0 z-0">
                <img
                  src={posterUrl}
                  alt=""
                  referrerPolicy="no-referrer"
                  aria-hidden="true"
                  className="h-full w-full object-cover"
                />
                <div className="absolute inset-0 bg-black/30" />
              </div>
            )}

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

            {audioMode && (
              <span className="pointer-events-none absolute bottom-2.5 left-2 z-20 rounded-full bg-black/70 px-2 py-0.5 text-[10px] font-medium text-white backdrop-blur-sm">
                Audio
              </span>
            )}

            {!audioMode && isMuted && (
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
