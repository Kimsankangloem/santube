import type { YouTubeChannel, YouTubeVideo } from "./youtube";

const YT_API_BASE = "https://www.googleapis.com/youtube/v3";

// Small in-memory cache to protect your daily search.list quota on repeated queries
const CACHE_TTL_MS = 5 * 60 * 1000;
const responseCache = new Map<string, { expiresAt: number; data: unknown }>();

function getCached<T>(key: string): T | null {
  const entry = responseCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    responseCache.delete(key);
    return null;
  }
  return entry.data as T;
}

function setCached(key: string, data: unknown) {
  if (responseCache.size > 150) {
    const firstKey = responseCache.keys().next().value;
    if (firstKey) responseCache.delete(firstKey);
  }
  responseCache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, data });
}

export function getYouTubeApiKey(): string {
  return (process.env.YOUTUBE_API_KEY || "").trim();
}

export function hasYouTubeApiKey(): boolean {
  return getYouTubeApiKey().length > 10;
}

async function ytFetch<T>(
  endpoint: string,
  params: Record<string, string>
): Promise<T> {
  const key = getYouTubeApiKey();
  if (!key) {
    throw new Error("YOUTUBE_API_KEY is not configured.");
  }

  const url = new URL(`${YT_API_BASE}/${endpoint}`);
  for (const [k, v] of Object.entries(params)) {
    if (v !== "") url.searchParams.set(k, v);
  }
  url.searchParams.set("key", key);

  const res = await fetch(url.toString(), { cache: "no-store" });
  const data = await res.json().catch(() => ({}));

  if (!res.ok) {
    const reason =
      data?.error?.errors?.[0]?.reason ||
      data?.error?.message ||
      `HTTP ${res.status}`;
    const err = new Error(`YouTube Data API error: ${reason}`);
    (err as any).status = res.status;
    (err as any).reason = reason;
    throw err;
  }

  return data as T;
}

export function parseIsoDuration(iso?: string): number {
  if (!iso || typeof iso !== "string") return 0;
  const match = iso.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i);
  if (!match) return 0;
  const h = Number(match[1] || 0);
  const m = Number(match[2] || 0);
  const s = Number(match[3] || 0);
  return h * 3600 + m * 60 + s;
}

function pickThumbnail(thumbs?: Record<string, { url?: string }>): string {
  if (!thumbs) return "";
  return (
    thumbs.maxres?.url ||
    thumbs.standard?.url ||
    thumbs.high?.url ||
    thumbs.medium?.url ||
    thumbs.default?.url ||
    ""
  );
}

function mapApiVideo(
  item: any,
  avatarMap?: Map<string, string>
): YouTubeVideo | null {
  if (!item?.id) return null;
  const id = typeof item.id === "string" ? item.id : item.id?.videoId || "";
  if (!/^[a-zA-Z0-9_-]{11}$/.test(id)) return null;

  const snippet = item.snippet || {};
  const contentDetails = item.contentDetails || {};
  const stats = item.statistics || {};
  const status = item.status || {};

  // Filter out age-restricted videos
  if (contentDetails?.contentRating?.ytRating === "ytAgeRestricted") {
    return null;
  }

  const channelId = snippet.channelId || "";
  const isLive =
    snippet.liveBroadcastContent === "live" ||
    Boolean(
      item.liveStreamingDetails?.actualStartTime &&
        !item.liveStreamingDetails?.actualEndTime
    );

  return {
    id,
    title: snippet.title || "Untitled",
    description: snippet.description || "",
    channelId,
    channelTitle: snippet.channelTitle || "YouTube",
    channelAvatar: avatarMap?.get(channelId) || "",
    publishedAt: snippet.publishedAt || "",
    thumbnailUrl:
      pickThumbnail(snippet.thumbnails) ||
      `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
    durationSec: parseIsoDuration(contentDetails.duration),
    isLive,
    viewCount: Number(stats.viewCount || 0),
    likeCount: Number(stats.likeCount || 0),
    embeddable: status.embeddable !== false,
  };
}

function mapApiChannel(item: any): {
  channel: YouTubeChannel;
  uploadsPlaylistId: string;
} | null {
  if (!item?.id) return null;
  const snippet = item.snippet || {};
  const stats = item.statistics || {};
  const uploadsPlaylistId =
    item.contentDetails?.relatedPlaylists?.uploads || "";

  return {
    channel: {
      id: item.id,
      title: snippet.title || "Channel",
      handle: snippet.customUrl || "",
      avatarUrl: pickThumbnail(snippet.thumbnails),
      subscriberCount: Number(stats.subscriberCount || 0),
      videoCount: Number(stats.videoCount || 0),
      description: snippet.description || "",
    },
    uploadsPlaylistId,
  };
}

async function fetchChannelAvatarMap(
  channelIds: string[]
): Promise> {
  const unique = Array.from(new Set(channelIds.filter(Boolean))).slice(0, 50);
  const map = new Map<string, string>();
  if (unique.length === 0) return map;

  try {
    const data = await ytFetch<any>("channels", {
      part: "snippet",
      id: unique.join(","),
      maxResults: "50",
    });
    for (const item of data.items || []) {
      const url = pickThumbnail(item.snippet?.thumbnails);
      if (item.id && url) map.set(item.id, url);
    }
  } catch {
    // Avatars are optional polish
  }
  return map;
}

async function hydrateVideosByIds(
  ids: string[],
  onlyEmbeddable = false
): Promise<YouTubeVideo[]> {
  const unique = Array.from(
    new Set(ids.filter((id) => /^[a-zA-Z0-9_-]{11}$/.test(id)))
  ).slice(0, 50);
  if (unique.length === 0) return [];

  const data = await ytFetch<any>("videos", {
    part: "snippet,contentDetails,statistics,status,liveStreamingDetails",
    id: unique.join(","),
    maxResults: "50",
  });

  const rawItems: any[] = Array.isArray(data.items) ? data.items : [];
  const avatarMap = await fetchChannelAvatarMap(
    rawItems.map((i) => i?.snippet?.channelId || "")
  );

  const byId = new Map<string, YouTubeVideo>();
  for (const item of rawItems) {
    const mapped = mapApiVideo(item, avatarMap);
    if (!mapped) continue;
    if (onlyEmbeddable && !mapped.embeddable) continue;
    byId.set(mapped.id, mapped);
  }

  // Preserve original order
  return unique
    .map((id) => byId.get(id))
    .filter((v): v is YouTubeVideo => Boolean(v));
}

async function fetchPlaylistVideos(
  playlistId: string,
  maxResults = 16
): Promise<YouTubeVideo[]> {
  if (!playlistId) return [];
  const pl = await ytFetch<any>("playlistItems", {
    part: "contentDetails",
    playlistId,
    maxResults: String(Math.min(50, maxResults)),
  });

  const ids: string[] = (pl.items || [])
    .map((i: any) => i?.contentDetails?.videoId || "")
    .filter(Boolean);

  return hydrateVideosByIds(ids, false);
}

const HOME_REGIONS = [
  "US",
  "GB",
  "CA",
  "AU",
  "SG",
  "JP",
  "KR",
  "DE",
  "IN",
  "FR",
  "BR",
  "MX",
  "PH",
  "TH",
  "VN",
  "ID",
  "MY",
  "ES",
  "IT",
  "TW",
  "HK",
];

function shuffle<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/**
 * Home feed via videos.list (chart=mostPopular).
 * Uses ONLY 1-2 units from the 10,000/day general pool and ZERO search.list quota!
 */
export async function fetchApiHome(category: string): Promise<YouTubeVideo[]> {
  const regions = shuffle(HOME_REGIONS).slice(0, 2);
  const requests = regions.map((regionCode) => {
    const params: Record<string, string> = {
      part: "snippet,contentDetails,statistics,status",
      chart: "mostPopular",
      regionCode,
      maxResults: "50",
    };
    if (category && category !== "0") {
      params.videoCategoryId = category;
    }
    return ytFetch<any>("videos", params);
  });

  const settled = await Promise.allSettled(requests);
  const rawItems: any[] = [];
  for (const res of settled) {
    if (res.status === "fulfilled" && Array.isArray(res.value.items)) {
      rawItems.push(...res.value.items);
    }
  }

  if (rawItems.length === 0) {
    // Some categories aren't available in every region; fall back to US all-categories
    const fallback = await ytFetch<any>("videos", {
      part: "snippet,contentDetails,statistics,status",
      chart: "mostPopular",
      regionCode: "US",
      maxResults: "50",
    });
    rawItems.push(...(fallback.items || []));
  }

  const avatarMap = await fetchChannelAvatarMap(
    rawItems.map((i) => i?.snippet?.channelId || "")
  );

  const seen = new Set<string>();
  const channelCounts = new Map<string, number>();
  const videos: YouTubeVideo[] = [];

  for (const item of rawItems) {
    const mapped = mapApiVideo(item, avatarMap);
    if (!mapped || !mapped.embeddable || seen.has(mapped.id)) continue;

    const chKey = mapped.channelId || mapped.channelTitle;
    const count = channelCounts.get(chKey) || 0;
    if (count >= 2) continue;

    seen.add(mapped.id);
    channelCounts.set(chKey, count + 1);
    videos.push(mapped);
  }

  return shuffle(videos).slice(0, 36);
}

/**
 * Paginated Search via official YouTube Data API v3.
 * Fetches up to 50 videos per page (up to ~500 total via nextPageToken).
 */
export async function fetchApiSearch(
  query: string,
  order: "relevance" | "date" | "viewCount",
  pageToken = ""
): Promise<{
  channel: YouTubeChannel | null;
  channelVideos: YouTubeVideo[];
  videos: YouTubeVideo[];
  nextPageToken: string | null;
}> {
  const cacheKey = `search:${query.toLowerCase()}:${order}:${pageToken}`;
  const cached = getCached<{
    channel: YouTubeChannel | null;
    channelVideos: YouTubeVideo[];
    videos: YouTubeVideo[];
    nextPageToken: string | null;
  }>(cacheKey);
  if (cached) return cached;

  const isFirstPage = !pageToken;
  const searchParams: Record<string, string> = {
    part: "snippet",
    q: query,
    type: isFirstPage ? "video,channel" : "video",
    order,
    safeSearch: "strict",
    maxResults: "50",
  };
  if (pageToken) {
    searchParams.pageToken = pageToken;
  }

  const searchData = await ytFetch<any>("search", searchParams);
  const items: any[] = Array.isArray(searchData.items) ? searchData.items : [];
  const firstChannelItem = isFirstPage
    ? items.find((i) => i?.id?.kind === "youtube#channel" && i?.id?.channelId)
    : null;
  const videoIds: string[] = items
    .filter((i) => i?.id?.kind === "youtube#video" && i?.id?.videoId)
    .map((i) => i.id.videoId);

  let channel: YouTubeChannel | null = null;
  let channelVideos: YouTubeVideo[] = [];

  const [channelResult, hydratedVideos] = await Promise.all([
    firstChannelItem?.id?.channelId
      ? fetchApiChannel(firstChannelItem.id.channelId).catch(() => null)
      : Promise.resolve(null),
    hydrateVideosByIds(videoIds, true),
  ]);

  if (channelResult) {
    channel = channelResult.channel;
    channelVideos = channelResult.videos.slice(0, 12);
  }

  const nextPageToken: string | null =
    typeof searchData.nextPageToken === "string" &&
    searchData.nextPageToken.length > 0
      ? searchData.nextPageToken
      : null;

  const output = {
    channel,
    channelVideos,
    videos: hydratedVideos,
    nextPageToken,
  };
  setCached(cacheKey, output);
  return output;
}

/**
 * Channel page via channels.list + playlistItems.list + videos.list.
 * Uses ZERO search.list calls!
 */
export async function fetchApiChannel(channelId: string): Promise<{
  channel: YouTubeChannel;
  videos: YouTubeVideo[];
  streams: YouTubeVideo[];
}> {
  const cacheKey = `channel:${channelId}`;
  const cached = getCached<{
    channel: YouTubeChannel;
    videos: YouTubeVideo[];
    streams: YouTubeVideo[];
  }>(cacheKey);
  if (cached) return cached;

  const chData = await ytFetch<any>("channels", {
    part: "snippet,statistics,contentDetails",
    id: channelId,
  });

  const parsed = mapApiChannel(chData.items?.[0]);
  if (!parsed) {
    throw new Error("Channel not found.");
  }

  const uploads = await fetchPlaylistVideos(parsed.uploadsPlaylistId, 24);
  const streams = uploads.filter((v) => v.isLive);
  const videos = uploads.filter((v) => !v.isLive);

  const result = {
    channel: parsed.channel,
    videos: videos.length > 0 ? videos : uploads,
    streams,
  };
  setCached(cacheKey, result);
  return result;
}

/**
 * Watch page details via videos.list + channels.list + creator's uploads playlist.
 * Uses ZERO search.list calls!
 */
export async function fetchApiWatch(videoId: string): Promise<{
  video: YouTubeVideo | null;
  channel: YouTubeChannel | null;
  related: YouTubeVideo[];
  blockedReason: "age" | null;
}> {
  const data = await ytFetch<any>("videos", {
    part: "snippet,contentDetails,statistics,status,liveStreamingDetails",
    id: videoId,
  });

  const item = data.items?.[0];
  if (!item) {
    return { video: null, channel: null, related: [], blockedReason: null };
  }

  if (item.contentDetails?.contentRating?.ytRating === "ytAgeRestricted") {
    return { video: null, channel: null, related: [], blockedReason: "age" };
  }

  const channelId = item.snippet?.channelId || "";
  let channel: YouTubeChannel | null = null;
  let related: YouTubeVideo[] = [];

  if (channelId) {
    try {
      const chData = await ytFetch<any>("channels", {
        part: "snippet,statistics,contentDetails",
        id: channelId,
      });
      const parsed = mapApiChannel(chData.items?.[0]);
      if (parsed) {
        channel = parsed.channel;
        const uploads = await fetchPlaylistVideos(parsed.uploadsPlaylistId, 21);
        related = uploads.filter((v) => v.id !== videoId).slice(0, 20);
      }
    } catch {
      // Optional channel + related sidebar
    }
  }

  const avatarMap = new Map<string, string>();
  if (channel?.id && channel.avatarUrl) {
    avatarMap.set(channel.id, channel.avatarUrl);
  }

  const video = mapApiVideo(item, avatarMap);
  return { video, channel, related, blockedReason: null };
}
