export interface YouTubeVideo {
  id: string;
  title: string;
  description: string;
  channelId: string;
  channelTitle: string;
  channelAvatar?: string;
  publishedAt: string;
  thumbnailUrl: string;
  durationSec: number;
  isLive: boolean;
  viewCount: number;
  likeCount: number;
  embeddable: boolean;
}

export interface YouTubeChannel {
  id: string;
  title: string;
  handle: string;
  avatarUrl: string;
  subscriberCount: number;
  videoCount: number;
  description: string;
}

export const CATEGORIES = [
  { id: "0", label: "All" },
  { id: "10", label: "Music" },
  { id: "20", label: "Gaming" },
  { id: "28", label: "Tech" },
  { id: "24", label: "Entertainment" },
  { id: "27", label: "Education" },
  { id: "17", label: "Sports" },
  { id: "22", label: "People & Blogs" },
] as const;

export function isValidVideoId(id: string): boolean {
  return /^[a-zA-Z0-9_-]{11}$/.test(id);
}

export function extractYouTubeVideoId(input: string): string | null {
  const trimmed = input.trim();
  if (isValidVideoId(trimmed)) return trimmed;

  try {
    const url = new URL(trimmed);
    const host = url.hostname.replace(/^www\./, "").replace(/^m\./, "");
    if (host === "youtu.be") {
      const id = url.pathname.split("/").filter(Boolean)[0] || "";
      return isValidVideoId(id) ? id : null;
    }
    if (host === "youtube.com" || host === "youtube-nocookie.com") {
      const v = url.searchParams.get("v");
      if (v && isValidVideoId(v)) return v;
      const parts = url.pathname.split("/").filter(Boolean);
      if (
        parts.length >= 2 &&
        (parts[0] === "shorts" || parts[0] === "embed" || parts[0] === "live")
      ) {
        return isValidVideoId(parts[1]) ? parts[1] : null;
      }
    }
  } catch {
    return null;
  }

  return null;
}

export function formatDuration(seconds: number): string {
  if (!seconds || seconds <= 0) return "";
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  const padSecs = secs.toString().padStart(2, "0");
  if (hrs > 0) {
    return `${hrs}:${mins.toString().padStart(2, "0")}:${padSecs}`;
  }
  return `${mins}:${padSecs}`;
}

export function formatCount(value: number): string {
  return new Intl.NumberFormat("en", { notation: "compact" }).format(
    value || 0
  );
}

export function formatRelativeTime(isoOrText: string): string {
  if (!isoOrText) return "";
  const parsed = Date.parse(isoOrText);
  if (Number.isNaN(parsed)) return isoOrText;

  const diffSec = Math.max(1, Math.floor((Date.now() - parsed) / 1000));
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ["year", 31536000],
    ["month", 2592000],
    ["week", 604800],
    ["day", 86400],
    ["hour", 3600],
    ["minute", 60],
  ];
  const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  for (const [unit, secs] of units) {
    if (diffSec >= secs) {
      return rtf.format(-Math.floor(diffSec / secs), unit);
    }
  }
  return "Just now";
}

export function formatDateLabel(isoOrText: string): string {
  if (!isoOrText) return "";
  const parsed = Date.parse(isoOrText);
  if (Number.isNaN(parsed)) return isoOrText;
  return new Date(parsed).toLocaleDateString("en", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export function buildEmbedUrl(
  videoId: string,
  mode: "nocookie" | "standard" = "standard",
  autoplay = true
): string {
  const host =
    mode === "standard"
      ? "https://www.youtube.com"
      : "https://www.youtube-nocookie.com";
  const params = new URLSearchParams({
    rel: "0",
    playsinline: "1",
    enablejsapi: "1",
  });
  if (autoplay) {
    params.set("autoplay", "1");
  }
  return `${host}/embed/${videoId}?${params.toString()}`;
}
