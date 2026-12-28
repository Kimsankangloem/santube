import { Innertube } from "youtubei.js";
import type { YouTubeChannel, YouTubeVideo } from "./youtube";

const globalForYT = globalThis as unknown as {
  __santubeYT?: Promise<Innertube>;
};

export function getYouTubeClient(): Promise<Innertube> {
  if (!globalForYT.__santubeYT) {
    globalForYT.__santubeYT = Innertube.create({
      generate_session_locally: true,
      retrieve_player: false,
    }).catch((err) => {
      globalForYT.__santubeYT = undefined;
      throw err;
    });
  }
  return globalForYT.__santubeYT;
}

export function fixUrl(url?: string): string {
  if (!url) return "";
  if (url.startsWith("//")) return `https:${url}`;
  return url;
}

export function pickBestThumb(
  thumbs?: Array<{ url?: string; width?: number }>
): string {
  if (!Array.isArray(thumbs) || thumbs.length === 0) return "";
  const sorted = [...thumbs].sort((a, b) => (b.width || 0) - (a.width || 0));
  return fixUrl(sorted[0]?.url);
}

export function textOf(val: any): string {
  if (!val) return "";
  if (typeof val === "string") return val;
  if (typeof val.toString === "function") {
    const out = val.toString();
    return out === "[object Object]" ? "" : out;
  }
  return "";
}

export function parseCompactNumber(input: any): number {
  if (typeof input === "number" && Number.isFinite(input)) return input;
  const raw = textOf(input).replace(/,/g, "").trim();
  const match = raw.match(/([\d.]+)\s*([KMB])?/i);
  if (!match) return 0;
  const num = parseFloat(match[1]);
  const suffix = (match[2] || "").toUpperCase();
  if (suffix === "K") return Math.round(num * 1_000);
  if (suffix === "M") return Math.round(num * 1_000_000);
  if (suffix === "B") return Math.round(num * 1_000_000_000);
  return Math.round(num);
}

export function parseDurationText(input: string): number {
  const raw = input.trim();
  if (!/^\d{1,2}(:\d{2}){1,2}$/.test(raw)) return 0;
  const parts = raw.split(":").map(Number);
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return parts[0] * 60 + parts[1];
}

export function mapNodeToVideo(
  node: any,
  fallbackChannel?: { id?: string; title?: string; avatar?: string }
): YouTubeVideo | null {
  if (!node) return null;
  if (node.type === "Channel" || node.type === "Playlist" || node.type === "Mix") {
    return null;
  }

  const id: string = node.id || node.video_id || node.content_id || "";
  if (!/^[a-zA-Z0-9_-]{11}$/.test(id)) return null;

  const title =
    textOf(node.title) || textOf(node.metadata?.title) || "Untitled";

  const author = node.author || {};
  const metaRows: any[] = node.metadata?.metadata?.metadata_rows || [];
  const metaParts0: any[] = metaRows[0]?.metadata_parts || [];
  const metaParts1: any[] = metaRows[1]?.metadata_parts || [];

  const channelId =
    author.id ||
    fallbackChannel?.id ||
    "";
  const channelTitle =
    textOf(author.name) ||
    textOf(metaParts0[0]?.text) ||
    fallbackChannel?.title ||
    "YouTube";
  const channelAvatar =
    pickBestThumb(author.thumbnails) ||
    pickBestThumb(node.metadata?.image?.avatar?.image) ||
    fallbackChannel?.avatar ||
    "";

  const thumbnailUrl =
    pickBestThumb(node.thumbnails) ||
    pickBestThumb(node.content_image?.image) ||
    `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;

  let durationSec = Number(node.duration?.seconds || 0);
  if (!durationSec && typeof node.duration?.text === "string") {
    durationSec = parseDurationText(node.duration.text);
  }
  const isLive =
    Boolean(node.is_live) ||
    /live/i.test(textOf(node.duration?.text || ""));

  const viewText =
    textOf(node.short_view_count) ||
    textOf(node.view_count) ||
    textOf(node.views) ||
    textOf(metaParts1[0]?.text) ||
    "";
  const viewCount = parseCompactNumber(viewText);

  const publishedAt =
    textOf(node.published) ||
    textOf(metaParts1[1]?.text) ||
    "";

  return {
    id,
    title,
    description: textOf(node.description_snippet) || "",
    channelId,
    channelTitle,
    channelAvatar,
    publishedAt,
    thumbnailUrl,
    durationSec,
    isLive,
    viewCount,
    likeCount: 0,
    embeddable: true,
  };
}

export function mapNodeToChannel(node: any): YouTubeChannel | null {
  if (!node) return null;
  const id: string = node.id || node.author?.id || "";
  if (!id) return null;

  const subCandidate = textOf(node.subscriber_count);
  const vidCandidate = textOf(node.video_count);

  const handle = subCandidate.startsWith("@")
    ? subCandidate
    : vidCandidate.startsWith("@")
    ? vidCandidate
    : "";

  const subscriberCount = /sub/i.test(vidCandidate)
    ? parseCompactNumber(vidCandidate)
    : /sub/i.test(subCandidate)
    ? parseCompactNumber(subCandidate)
    : 0;

  const videoCount = /video/i.test(vidCandidate)
    ? parseCompactNumber(vidCandidate)
    : /video/i.test(subCandidate)
    ? parseCompactNumber(subCandidate)
    : 0;

  return {
    id,
    title: textOf(node.author?.name) || textOf(node.title) || "Channel",
    handle,
    avatarUrl: pickBestThumb(node.author?.thumbnails || node.thumbnails),
    subscriberCount,
    videoCount,
    description: textOf(node.description_snippet) || "",
  };
}

export async function fetchChannelFull(
  channelId: string,
  fallback?: YouTubeChannel | null
): Promise<{
  channel: YouTubeChannel;
  videos: YouTubeVideo[];
  streams: YouTubeVideo[];
}> {
  const yt = await getYouTubeClient();
  const chPage = await yt.getChannel(channelId);
  const header: any = chPage.header || {};
  const meta: any = chPage.metadata || {};

  const avatarUrl =
    pickBestThumb(header.author?.thumbnails) ||
    pickBestThumb(header.content?.image?.avatar?.image) ||
    pickBestThumb(meta.avatar) ||
    fallback?.avatarUrl ||
    "";

  const metaRows: any[] = header.content?.metadata?.metadata_rows || [];
  const allParts: string[] = metaRows
    .flatMap((row: any) => row?.metadata_parts || [])
    .map((p: any) => textOf(p?.text))
    .filter(Boolean);

  const handle =
    textOf(header.channel_handle) ||
    allParts.find((p) => p.startsWith("@")) ||
    fallback?.handle ||
    "";

  const subPart =
    textOf(header.subscribers) ||
    allParts.find((p) => /subscriber/i.test(p)) ||
    "";

  const vidPart =
    textOf(header.videos_count) ||
    allParts.find((p) => /video/i.test(p)) ||
    "";

  const channel: YouTubeChannel = {
    id: channelId,
    title: textOf(meta.title) || fallback?.title || "Channel",
    handle,
    avatarUrl,
    subscriberCount:
      parseCompactNumber(subPart) || fallback?.subscriberCount || 0,
    videoCount: parseCompactNumber(vidPart) || fallback?.videoCount || 0,
    description: textOf(meta.description) || fallback?.description || "",
  };

  const fallbackMeta = {
    id: channel.id,
    title: channel.title,
    avatar: channel.avatarUrl,
  };

  let videos: YouTubeVideo[] = [];
  let streams: YouTubeVideo[] = [];

  try {
    const uploadsTab = await chPage.getVideos();
    const rawUploads: any[] = Array.isArray(uploadsTab?.videos)
      ? uploadsTab.videos
      : [];
    videos = rawUploads
      .map((v) => mapNodeToVideo(v, fallbackMeta))
      .filter((v): v is YouTubeVideo => Boolean(v))
      .slice(0, 24);
  } catch {
    // Channel may have no regular videos tab
  }

  try {
    const liveTab = await chPage.getLiveStreams();
    const rawLive: any[] = Array.isArray(liveTab?.videos)
      ? liveTab.videos
      : [];
    streams = rawLive
      .map((v) => mapNodeToVideo(v, fallbackMeta))
      .filter((v): v is YouTubeVideo => Boolean(v))
      .slice(0, 24);
  } catch {
    // Channel may have no live streams tab
  }

  return { channel, videos, streams };
}
