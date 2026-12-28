import { NextRequest, NextResponse } from "next/server";
import { getYouTubeClient, mapNodeToVideo } from "@/lib/innertube";
import { fetchApiHome, hasYouTubeApiKey } from "@/lib/youtube-api";
import type { YouTubeVideo } from "@/lib/youtube";

export const dynamic = "force-dynamic";

const CATEGORY_TOPICS: Record<string, string[]> = {
  "0": [
    "trending music gaming tech",
    "amazing science documentary",
    "street food cooking vlog",
    "creative short film animation",
    "popular gaming highlights",
    "world travel adventure 4k",
  ],
  "10": ["new music video hits", "live acoustic session", "chill lofi beats"],
  "20": [
    "gaming highlights 2026",
    "indie game walkthrough",
    "esports best plays",
  ],
  "28": [
    "tech review gadgets 2026",
    "coding build tutorial",
    "ai science explained",
  ],
  "24": [
    "comedy skits trending",
    "entertainment highlights",
    "movie trailer 4k",
  ],
  "27": [
    "fascinating history explained",
    "space physics documentary",
    "learn something new",
  ],
  "17": [
    "football basketball highlights",
    "extreme sports 4k",
    "best sports moments",
  ],
  "22": [
    "daily vlog travel",
    "creative art timelapse",
    "behind the scenes creator",
  ],
};

function shuffle<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const category = searchParams.get("category") || "0";
  const page = Math.max(1, Number(searchParams.get("page")) || 1);
  const isRefresh = searchParams.has("ts");

  const cacheHeaders = isRefresh
    ? { "Cache-Control": "no-store" }
    : {
        "Cache-Control":
          "public, s-maxage=180, stale-while-revalidate=600",
      };

  // 1. Official YouTube Data API v3 (preferred when YOUTUBE_API_KEY is configured)
  if (hasYouTubeApiKey()) {
    try {
      const videos = await fetchApiHome(category);
      return NextResponse.json(
        { videos, category, mode: "api" },
        { headers: cacheHeaders }
      );
    } catch (err) {
      console.error(
        "SanTube YouTube API home error, falling back to keyless:",
        err
      );
    }
  }

  // 2. Automatic keyless fallback (rotates topics across pages)
  try {
    const yt = await getYouTubeClient();
    const pool = CATEGORY_TOPICS[category] || CATEGORY_TOPICS["0"];
    const startIdx = ((page - 1) * 2) % pool.length;
    const pickedTopics =
      page === 1 || isRefresh
        ? shuffle(pool).slice(0, 2)
        : [pool[startIdx], pool[(startIdx + 1) % pool.length]].filter(
            (topic, idx, arr) => arr.indexOf(topic) === idx
          );

    const batches = await Promise.allSettled(
      pickedTopics.map((topic) =>
        yt.search(topic, {
          type: "video",
        })
      )
    );

    const seen = new Set<string>();
    const channelCounts = new Map<string, number>();
    const videos: YouTubeVideo[] = [];

    for (const batch of batches) {
      if (batch.status !== "fulfilled") continue;
      for (const node of batch.value.results || []) {
        const mapped = mapNodeToVideo(node);
        if (!mapped || seen.has(mapped.id)) continue;

        const chKey = mapped.channelId || mapped.channelTitle;
        const count = channelCounts.get(chKey) || 0;
        if (count >= 2) continue;

        seen.add(mapped.id);
        channelCounts.set(chKey, count + 1);
        videos.push(mapped);
      }
    }

    return NextResponse.json(
      {
        videos: shuffle(videos).slice(0, 24),
        category,
        mode: "keyless",
      },
      { headers: cacheHeaders }
    );
  } catch (err) {
    console.error("SanTube keyless home error:", err);
    return NextResponse.json(
      {
        error:
          "Could not load Home videos from YouTube right now. Try refreshing.",
      },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
