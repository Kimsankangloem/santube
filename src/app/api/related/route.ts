import { NextRequest, NextResponse } from "next/server";
import { getYouTubeClient, mapNodeToVideo } from "@/lib/innertube";
import { fetchApiWatch, hasYouTubeApiKey } from "@/lib/youtube-api";
import { isValidVideoId, type YouTubeVideo } from "@/lib/youtube";

export const dynamic = "force-dynamic";

const CACHE_HEADERS = {
  "Cache-Control": "public, s-maxage=180, stale-while-revalidate=600",
};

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

const FALLBACK_TOPICS = [
  "popular music gaming tech",
  "amazing science documentary",
  "street food cooking vlog",
  "creative short film animation",
  "world travel adventure 4k",
  "comedy entertainment highlights",
];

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

function buildSearchQuery(
  title: string,
  channel: string,
  page: number
): string {
  const safeTitle = title === "Untitled" ? "" : title;
  const safeChannel = channel === "YouTube" ? "" : channel;
  const keywords = extractKeywords(safeTitle);
  const core = keywords.slice(0, 4).join(" ");
  const shortCore = keywords.slice(0, 2).join(" ");
  const tailCore = keywords.slice(1, 5).join(" ");

  const candidates = [
    core,
    safeChannel && shortCore ? `${safeChannel} ${shortCore}` : core,
    safeChannel,
    tailCore || core,
    keywords.slice(0, 3).join(" "),
  ].filter((q): q is string => Boolean(q && q.trim().length > 0));

  if (candidates.length === 0) {
    return FALLBACK_TOPICS[(page - 1) % FALLBACK_TOPICS.length];
  }

  return candidates[(page - 1) % candidates.length];
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const videoId = searchParams.get("v") || "";
  const seed = searchParams.get("seed") || "";
  const title = (searchParams.get("title") || "").slice(0, 200);
  const channel = (searchParams.get("channel") || "").slice(0, 120);
  const page = Math.max(1, Number(searchParams.get("page")) || 1);

  if (!isValidVideoId(videoId)) {
    return NextResponse.json(
      { error: "Invalid video id." },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  const hasValidSeed = isValidVideoId(seed);
  const targetSeed = hasValidSeed ? seed : videoId;

  // 1. Official YouTube Data API v3 (preferred when YOUTUBE_API_KEY is configured)
  if (hasYouTubeApiKey()) {
    try {
      const data = await fetchApiWatch(targetSeed);
      const apiVideos = (data?.related || []).filter(
        (item) => item && item.id !== videoId && item.id !== seed
      );
      if (apiVideos.length > 0) {
        return NextResponse.json(
          { videos: apiVideos, page, mode: "api" },
          { headers: CACHE_HEADERS }
        );
      }
    } catch (err) {
      console.error(
        "SanTube YouTube API related error, falling back to keyless:",
        err
      );
    }
  }

  // 2. Keyless fallback: combine watch_next_feed of the seed video + rotating keyword search
  try {
    const yt = await getYouTubeClient();
    const searchQuery = buildSearchQuery(title, channel, page);
    const shouldFetchSeedInfo =
      (hasValidSeed && seed !== videoId) || page === 1;

    const tasks: Promise<YouTubeVideo[]>[] = [];

    if (shouldFetchSeedInfo) {
      tasks.push(
        yt
          .getInfo(targetSeed)
          .then((info: any) => {
            const watchNext: any[] = Array.isArray(info?.watch_next_feed)
              ? info.watch_next_feed
              : [];
            return watchNext
              .map((node) => mapNodeToVideo(node))
              .filter((item): item is YouTubeVideo => Boolean(item));
          })
          .catch(() => [])
      );
    }

    tasks.push(
      yt
        .search(searchQuery, { type: "video" })
        .then((res: any) => {
          const results: any[] = Array.isArray(res?.results) ? res.results : [];
          return results
            .map((node) => mapNodeToVideo(node))
            .filter((item): item is YouTubeVideo => Boolean(item));
        })
        .catch(() => [])
    );

    const settled = await Promise.all(tasks);
    const seen = new Set<string>([videoId]);
    if (hasValidSeed && seed !== videoId) seen.add(seed);

    const videos: YouTubeVideo[] = [];
    for (const batch of settled) {
      for (const item of batch) {
        if (!item || seen.has(item.id)) continue;
        seen.add(item.id);
        videos.push(item);
      }
    }

    return NextResponse.json(
      { videos: videos.slice(0, 24), page, mode: "keyless" },
      { headers: CACHE_HEADERS }
    );
  } catch (err) {
    console.error("SanTube keyless related error:", err);
    return NextResponse.json(
      { error: "Could not load more videos right now." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
