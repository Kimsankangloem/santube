import type { YouTubeChannel, YouTubeVideo } from "./youtube";

const KEYS = {
  favorites: "santube_favorites",
  later: "santube_later",
  history: "santube_history",
  following: "santube_following",
} as const;

export type LibraryKey = "favorites" | "later" | "history";

function readList<T>(key: string): T[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeList<T>(key: string, items: T[]) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, JSON.stringify(items));
    window.dispatchEvent(new Event("santube-storage"));
  } catch {
    // Ignore storage quota errors
  }
}

export function getVideos(list: LibraryKey): YouTubeVideo[] {
  return readList<YouTubeVideo>(KEYS[list]);
}

export function isVideoSaved(list: LibraryKey, videoId: string): boolean {
  return getVideos(list).some((v) => v.id === videoId);
}

export function toggleVideo(list: LibraryKey, video: YouTubeVideo): boolean {
  const current = getVideos(list);
  const exists = current.some((v) => v.id === video.id);
  const next = exists
    ? current.filter((v) => v.id !== video.id)
    : [video, ...current].slice(0, 100);
  writeList(KEYS[list], next);
  return !exists;
}

export function addToHistory(video: YouTubeVideo) {
  const current = getVideos("history").filter((v) => v.id !== video.id);
  writeList(KEYS.history, [video, ...current].slice(0, 100));
}

export function clearVideoList(list: LibraryKey) {
  writeList(KEYS[list], []);
}

export function getFollowedChannels(): YouTubeChannel[] {
  return readList<YouTubeChannel>(KEYS.following);
}

export function isChannelFollowed(channelId: string): boolean {
  return getFollowedChannels().some((c) => c.id === channelId);
}

export function toggleFollowChannel(channel: YouTubeChannel): boolean {
  const current = getFollowedChannels();
  const exists = current.some((c) => c.id === channel.id);
  const next = exists
    ? current.filter((c) => c.id !== channel.id)
    : [channel, ...current].slice(0, 100);
  writeList(KEYS.following, next);
  return !exists;
}
