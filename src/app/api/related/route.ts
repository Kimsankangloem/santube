import { NextRequest, NextResponse } from "next/server";
import { getYouTubeClient, mapNodeToVideo } from "@/lib/innertube";
import { fetchApiWatch, hasYouTubeApiKey } from "@/lib/youtube-api";
import { isValidVideoId, type YouTubeVideo } from "@/lib/youtube";

export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, max-age=0",
};

const MIN_FRESH_BATCH = 6;
const MAX_RETURN_VIDEOS = 24;
const MAX_EXCLUDE_IDS = 500;

const STOP_WORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "from",
  "this",
  "that",
  "into",
  "your",
  "you",
  "are",
  "was",
  "were",
  "have",
  "has",
  "not",
  "but",
  "how",
  "what",
  "why",
  "when",
  "where",
  "who",
  "all",
  "new",
  "now",
  "out",
  "official",
  "video",
  "audio",
  "music",
  "full",
  "movie",
  "hd",
  "4k",
  "live",
  "shorts",
  "part",
  "ep",
  "episode",
  "vs",
]);

const RELATED_MODIFIERS = [
  "highlights",
  "best",
  "latest",
  "mix",
  "clips",
  "review",
  "full",
  "top",
  "compilation",
  "playlist",
];

const DISCOVERY_TOPICS = [
  "trending gaming highlights",
  "street food cooking vlog",
  "science documentary full",
  "football match highlights",
  "world travel adventure 4k",
  "comedy funny moments",
  "tech gadgets review",
  "music live performance",
  "movie recap explained",
  "amazing nature wildlife 4k",
  "easy home cooking recipe",
  "creative short film animation",
  "sports top plays",
  "car restoration build",
  "space astronomy discovery",
  "history mystery documentary",
  "diy woodworking craft",
  "esports tournament match",
  "photography filmmaking tips",
  "animal rescue heartwarming",
  "podcast interview clips",
  "urban exploration adventure",
  "acoustic guitar cover",
  "fitness workout motivation",
  "architecture modern home tour",
  "robotics ai technology news",
  "ocean deep sea documentary",
  "classic arcade retro gaming",
  "street basketball highlights",
  "camping solo survival",
  "anime fight scenes edit",
  "unboxing desk setup tour",
];

const DISCOVERY_MODIFIERS = [
  "new",
  "best",
  "epic",
  "top",
  "viral",
  "popular",
  "4k",
  "series",
];

interface RelatedParams {
  videoId: string;
  seed: string;
  title: string;
  channel: string;
  page: number;
  discoveryIndex: number;
  excludeIds: string[];
}

function extractKeywords(rawTitle: string): string[] {
  const cleaned = rawTitle
    .replace(/[\[\](){}|•·—–\-_/\\:;.,!?#@$%^&*+=~`"<>]+/g, " ")
    .trim();

  if (!cleaned) return [];

  const tokens = cleaned
    .split(/\s+/)
    .filter((word) => word.length > 1 && !STOP_WORDS.has(word.toLowerCase()));

  return tokens.slice(0, 6);
}

function buildRelatedQueries(
  title: string,
  channel: string,
  page: number
): { primary: string; modified: string } {
  const safeTitle = title === "Untitled" ? "" : title;
  const safeChannel = channel === "YouTube" ? "" : channel;
  const keywords = extractKeywords(safeTitle);
  const core = keywords.slice(0, 4).join(" ");
  const shortCore = keywords.slice(0, 2).join(" ");
  const tailCore = keywords.slice(1, 5).join(" ");
  const modifier = RELATED_MODIFIERS[(page - 1) % RELATED_MODIFIERS.length];

  const candidates = [
    core,
    safeChannel && shortCore ? `${safeChannel} ${shortCore}` : core,
    safeChannel,
    tailCore || core,
    core ? `${core} ${modifier}` : "",
    safeChannel ? `${safeChannel} ${modifier}` : "",
  ].filter((q): q is string => Boolean(q && q.trim().length > 0));

  const primary =
    candidates.length > 0
      ? candidates[(page - 1) % candidates.length]
      : pickDiscoveryQuery(page);

  const modBase = shortCore || safeChannel || core;
  const modified = modBase
    ? `${modBase} ${RELATED_MODIFIERS[(page + 3) % RELATED_MODIFIERS.length]}`
    : pickDiscoveryQuery(page + 5);

  return { primary, modified };
}

function pickDiscoveryQuery(index: number): string {
  const len = DISCOVERY_TOPICS.length;
  const safeIdx = Math.max(0, Math.floor(index));
  const base = DISCOVERY_TOPICS[safeIdx % len];
  const lap = Math.floor(safeIdx / len);
  if (lap === 0) return base;
  const mod =
    DISCOVERY_MODIFIERS[(lap - 1 + safeIdx) % DISCOVERY_MODIFIERS.length];
  return `${base} ${mod}`;
}

function collectFresh(
  batches: YouTubeVideo[][],
  excludeSet: Set<string>,
  batchSeen: Set<string>,
  out: YouTubeVideo[]
) {
  for (const batch of batches) {
    for (const item of batch) {
      if (!item || !item.id) continue;
      if (excludeSet.has(item.id) || batchSeen.has(item.id)) continue;
      batchSeen.add(item.id);
      out.push(item);
    }
  }
}

async function getWatchNext(
  yt: any,
  targetId: string
): Promise<YouTubeVideo[]> {
  if (!isValidVideoId(targetId)) return [];
  try {
    const info: any = await yt.getInfo(targetId);
    const watchNext: any[] = Array.isArray(info?.watch_next_feed)
      ? info.watch_next_feed
      : [];
    return watchNext
      .map((node) => mapNodeToVideo(node))
      .filter((item): item is YouTubeVideo => Boolean(item && item.id));
  } catch {
    return [];
  }
}

async function searchVideos(yt: any, query: string): Promise<YouTubeVideo[]> {
  const clean = query.trim();
  if (!clean) return [];
  try {
    const res: any = await yt.search(clean, { type: "video" });
    const raw: any[] = Array.isArray(res?.results)
      ? res.results
      : Array.isArray(res?.videos)
        ? res.videos
        : [];
    return raw
      .map((node) => mapNodeToVideo(node))
      .filter((item): item is YouTubeVideo => Boolean(item && item.id));
  } catch {
    return [];
  }
}

async function handleRelated(params: RelatedParams) {
  const { videoId, seed, title, channel, page, excludeIds } = params;

  if (!isValidVideoId(videoId)) {
    return NextResponse.json(
      { error: "Invalid video id." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const hasValidSeed = isValidVideoId(seed);
  const targetSeed = hasValidSeed ? seed : videoId;

  const excludeSet = new Set<string>([videoId]);
  if (hasValidSeed && seed !== videoId) {
    excludeSet.add(seed);
  }
  const recentExcludes = excludeIds.slice(-MAX_EXCLUDE_IDS);
  for (const id of recentExcludes) {
    if (typeof id === "string" && isValidVideoId(id)) {
      excludeSet.add(id);
    }
  }

  const fresh: YouTubeVideo[] = [];
  const batchSeen = new Set<string>();
  let cursor = Math.max(0, Math.floor(params.discoveryIndex));

  // 1. Official YouTube Data API v3 on early pages (only returns if it yields fresh items)
  if (hasYouTubeApiKey() && page <= 3) {
    try {
      const data = await fetchApiWatch(targetSeed);
      collectFresh([data?.related || []], excludeSet, batchSeen, fresh);
      if (fresh.length >= MIN_FRESH_BATCH) {
        return NextResponse.json(
          {
            videos: fresh.slice(0, MAX_RETURN_VIDEOS),
            page,
            nextDiscoveryIndex: cursor,
            mode: "api",
          },
          { headers: NO_STORE_HEADERS }
        );
      }
    } catch (err) {
      console.error(
        "SanTube YouTube API related error, falling back to keyless:",
        err
      );
    }
  }

  // 2. Keyless progressive waves: related -> modified + discovery -> broader discovery
  try {
    const yt = await getYouTubeClient();
    const { primary, modified } = buildRelatedQueries(title, channel, page);
    const shouldFetchSeedInfo =
      page === 1 || (hasValidSeed && seed !== videoId && page <= 12);

    const wave1: Promise<YouTubeVideo[]>[] = [];
    if (shouldFetchSeedInfo) {
      wave1.push(getWatchNext(yt, targetSeed));
    }
    if (page <= 8) {
      wave1.push(searchVideos(yt, primary));
    } else {
      const topic = pickDiscoveryQuery(cursor);
      cursor += 1;
      wave1.push(searchVideos(yt, topic));
    }

    const wave1Results = await Promise.all(wave1);
    collectFresh(wave1Results, excludeSet, batchSeen, fresh);

    // Wave 2: expand immediately in the same request if mostly duplicates
    if (fresh.length < MIN_FRESH_BATCH) {
      const topic1 = pickDiscoveryQuery(cursor);
      cursor += 1;
      const wave2Results = await Promise.all([
        page <= 10
          ? searchVideos(yt, modified)
          : searchVideos(yt, pickDiscoveryQuery(cursor++)),
        searchVideos(yt, topic1),
      ]);
      collectFresh(wave2Results, excludeSet, batchSeen, fresh);
    }

    // Wave 3: pull two more distinct discovery topics so the feed never dries up
    if (fresh.length < MIN_FRESH_BATCH) {
      const topicA = pickDiscoveryQuery(cursor);
      cursor += 1;
      const topicB = pickDiscoveryQuery(cursor);
      cursor += 1;
      const wave3Results = await Promise.all([
        searchVideos(yt, topicA),
        searchVideos(yt, topicB),
      ]);
      collectFresh(wave3Results, excludeSet, batchSeen, fresh);
    }

    return NextResponse.json(
      {
        videos: fresh.slice(0, MAX_RETURN_VIDEOS),
        page,
        nextDiscoveryIndex: cursor,
        mode: "keyless",
      },
      { headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    console.error("SanTube keyless related error:", err);
    return NextResponse.json(
      { error: "Could not load more videos right now." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const excludeParam = searchParams.get("exclude") || "";

  return handleRelated({
    videoId: searchParams.get("v") || "",
    seed: searchParams.get("seed") || "",
    title: (searchParams.get("title") || "").slice(0, 200),
    channel: (searchParams.get("channel") || "").slice(0, 120),
    page: Math.max(1, Number(searchParams.get("page")) || 1),
    discoveryIndex: Math.max(
      0,
      Number(searchParams.get("discoveryIndex")) || 0
    ),
    excludeIds: excludeParam ? excludeParam.split(",") : [],
  });
}

export async function POST(request: NextRequest) {
  let body: Record<string, unknown> = {};
  try {
    const parsed = await request.json();
    if (parsed && typeof parsed === "object") {
      body = parsed as Record<string, unknown>;
    }
  } catch {
    body = {};
  }

  const rawExclude = Array.isArray(body.exclude) ? body.exclude : [];
  const excludeIds = rawExclude.filter(
    (id): id is string => typeof id === "string"
  );

  return handleRelated({
    videoId: typeof body.v === "string" ? body.v : "",
    seed: typeof body.seed === "string" ? body.seed : "",
    title: typeof body.title === "string" ? body.title.slice(0, 200) : "",
    channel: typeof body.channel === "string" ? body.channel.slice(0, 120) : "",
    page: Math.max(1, Number(body.page) || 1),
    discoveryIndex: Math.max(0, Number(body.discoveryIndex) || 0),
    excludeIds,
  });
}
