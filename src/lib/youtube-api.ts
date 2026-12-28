import type { YouTubeChannel, YouTubeVideo } from "./youtube";

const YT_API_BASE = "https://www.googleapis.com/youtube/v3";

const CACHE_TTL_MS = 5 * 60 * 1000;

interface CacheEntry {
  expiresAt: number;
  data: unknown;
}

interface SearchResult {
  channel: YouTubeChannel | null;
  channelVideos: YouTubeVideo[];
  videos: YouTubeVideo[];
  nextPageToken: string | null;
}

interface ChannelResult {
  channel: YouTubeChannel;
  videos: YouTubeVideo[];
  streams: YouTubeVideo[];
}

interface WatchResult {
  video: YouTubeVideo | null;
  channel: YouTubeChannel | null;
  related: YouTubeVideo[];
  blockedReason: "age" | null;
}

const responseCache = new Map<string, CacheEntry>();

function getCached<T>(key: string): T | null {
  const entry = responseCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    responseCache.delete(key);
    return null;
  }
  return entry.data as T;
}

function setCached(key: string, data: unknown, ttlMs = CACHE_TTL_MS) {
  if (responseCache.size > 200) {
    const firstKey = responseCache.keys().next().value;
    if (firstKey) responseCache.delete(firstKey);
  }
  responseCache.set(key, { expiresAt: Date.now() + ttlMs, data });
}

export function getYouTubeApiKey(): string {
  return (process.env.YOUTUBE_API_KEY || "").trim();
}

export function hasYouTubeApiKey(): boolean {
  return getYouTubeApiKey().length > 10;
}

async function ytFetch<T>(
  endpoint: string,
  params: Record<string, string>,
  revalidateSec = 300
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

  const fetchOptions: RequestInit =
    revalidateSec > 0
      ? { next: { revalidate: revalidateSec } }
      : { cache: "no-store" };

  const res = await fetch(url.toString(), fetchOptions);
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

async function fetchChannelAvatarMap(channelIds: string[]) {
  const unique = Array.from(new Set(channelIds.filter(Boolean))).slice(0, 50);
  const map = new Map<string, string>();
  if (unique.length === 0) return map;

  try {
    const data = await ytFetch<any>(
      "channels",
      {
        part: "snippet",
        id: unique.join(","),
        maxResults: "50",
      },
      1800
    );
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
  onlyEmbeddable = false,
  knownAvatars?: Map<string, string>
): Promise<YouTubeVideo[]> {
  const unique = Array.from(
    new Set(ids.filter((id) => /^[a-zA-Z0-9_-]{11}$/.test(id)))
  ).slice(0, 50);
  if (unique.length === 0) return [];

  const data = await ytFetch<any>(
    "videos",
    {
      part: "snippet,contentDetails,statistics,status,liveStreamingDetails",
      id: unique.join(","),
      maxResults: "50",
    },
    300
  );

  const rawItems: any[] = Array.isArray(data.items) ? data.items : [];
  const avatarMap = new Map<string, string>();
  if (knownAvatars) {
    knownAvatars.forEach((url, id) => avatarMap.set(id, url));
  }

  const missingAvatarIds = rawItems
    .map((i) => i?.snippet?.channelId || "")
    .filter((id) => Boolean(id) && !avatarMap.has(id));

  if (missingAvatarIds.length > 0) {
    const fetched = await fetchChannelAvatarMap(missingAvatarIds);
    fetched.forEach((url, id) => avatarMap.set(id, url));
  }

  const byId = new Map<string, YouTubeVideo>();
  for (const item of rawItems) {
    const mapped = mapApiVideo(item, avatarMap);
    if (!mapped) continue;
    if (onlyEmbeddable && !mapped.embeddable) continue;
    byId.set(mapped.id, mapped);
  }

  return unique
    .map((id) => byId.get(id))
    .filter((v): v is YouTubeVideo => Boolean(v));
}

async function fetchPlaylistVideos(
  playlistId: string,
  maxResults = 16,
  knownAvatars?: Map<string, string>
): Promise<YouTubeVideo[]> {
  if (!playlistId) return [];
  const pl = await ytFetch<any>(
    "playlistItems",
    {
      part: "contentDetails",
      playlistId,
      maxResults: String(Math.min(50, maxResults)),
    },
    300
  );

  const ids: string[] = (pl.items || [])
    .map((i: any) => i?.contentDetails?.videoId || "")
    .filter(Boolean);

  return hydrateVideosByIds(ids, false, knownAvatars);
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
    return ytFetch<any>("videos", params, 180);
  });

  const settled = await Promise.allSettled(requests);
  const rawItems: any[] = [];
  for (const res of settled) {
    if (res.status === "fulfilled" && Array.isArray(res.value.items)) {
      rawItems.push(...res.value.items);
    }
  }

  if (rawItems.length === 0) {
    const fallback = await ytFetch<any>(
      "videos",
      {
        part: "snippet,contentDetails,statistics,status",
        chart: "mostPopular",
        regionCode: "US",
        maxResults: "50",
      },
      180
    );
    rawItems.push(...(fallback.items || []));
  }

  const seen = new Set<string>();
  const channelCounts = new Map<string, number>();
  const candidates: YouTubeVideo[] = [];

  for (const item of rawItems) {
    const mapped = mapApiVideo(item);
    if (!mapped || !mapped.embeddable || seen.has(mapped.id)) continue;

    const chKey = mapped.channelId || mapped.channelTitle;
    const count = channelCounts.get(chKey) || 0;
    if (count >= 2) continue;

    seen.add(mapped.id);
    channelCounts.set(chKey, count + 1);
    candidates.push(mapped);
  }

  const selected = shuffle(candidates).slice(0, 36);
  const avatarMap = await fetchChannelAvatarMap(
    selected.map((v) => v.channelId)
  );
  for (const v of selected) {
    const avatar = avatarMap.get(v.channelId);
    if (avatar) v.channelAvatar = avatar;
  }

  return selected;
}

export async function fetchApiSearch(
  query: string,
  order: "relevance" | "date" | "viewCount",
  pageToken = ""
): Promise<SearchResult> {
  const cacheKey = `search:${query.toLowerCase()}:${order}:${pageToken}`;
  const cached = getCached<SearchResult>(cacheKey);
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

  const searchData = await ytFetch<any>("search", searchParams, 300);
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

  const output: SearchResult = {
    channel,
    channelVideos,
    videos: hydratedVideos,
    nextPageToken,
  };
  setCached(cacheKey, output);
  return output;
}

export async function fetchApiChannel(channelId: string): Promise<ChannelResult> {
  const cacheKey = `channel:${channelId}`;
  const cached = getCached<ChannelResult>(cacheKey);
  if (cached) return cached;

  const chData = await ytFetch<any>(
    "channels",
    {
      part: "snippet,statistics,contentDetails",
      id: channelId,
    },
    600
  );

  const parsed = mapApiChannel(chData.items?.[0]);
  if (!parsed) {
    throw new Error("Channel not found.");
  }

  const knownAvatars = new Map<string, string>();
  if (parsed.channel.id && parsed.channel.avatarUrl) {
    knownAvatars.set(parsed.channel.id, parsed.channel.avatarUrl);
  }

  const uploads = await fetchPlaylistVideos(
    parsed.uploadsPlaylistId,
    24,
    knownAvatars
  );
  const streams = uploads.filter((v) => v.isLive);
  const videos = uploads.filter((v) => !v.isLive);

  const result: ChannelResult = {
    channel: parsed.channel,
    videos: videos.length > 0 ? videos : uploads,
    streams,
  };
  setCached(cacheKey, result);
  return result;
}

export async function fetchApiWatch(videoId: string): Promise<WatchResult> {
  const cacheKey = `watch:${videoId}`;
  const cached = getCached<WatchResult>(cacheKey);
  if (cached) return cached;

  const data = await ytFetch<any>(
    "videos",
    {
      part: "snippet,contentDetails,statistics,status,liveStreamingDetails",
      id: videoId,
    },
    300
  );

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
  const knownAvatars = new Map<string, string>();

  if (channelId) {
    try {
      const chData = await ytFetch<any>(
        "channels",
        {
          part: "snippet,statistics,contentDetails",
          id: channelId,
        },
        600
      );
      const parsed = mapApiChannel(chData.items?.[0]);
      if (parsed) {
        channel = parsed.channel;
        if (channel.id && channel.avatarUrl) {
          knownAvatars.set(channel.id, channel.avatarUrl);
        }
        const uploads = await fetchPlaylistVideos(
          parsed.uploadsPlaylistId,
          16,
          knownAvatars
        );
        related = uploads.filter((v) => v.id !== videoId).slice(0, 15);
      }
    } catch {
      // Optional channel + related sidebar
    }
  }

  const video = mapApiVideo(item, knownAvatars);
  const result: WatchResult = {
    video,
    channel,
    related,
    blockedReason: null,
  };
  setCached(cacheKey, result);
  return result;
}
