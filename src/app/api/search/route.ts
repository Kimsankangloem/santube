import { NextRequest, NextResponse } from "next/server";
import {
  fetchChannelFull,
  getYouTubeClient,
  mapNodeToChannel,
  mapNodeToVideo,
} from "@/lib/innertube";
import { fetchApiSearch, hasYouTubeApiKey } from "@/lib/youtube-api";
import type { YouTubeChannel, YouTubeVideo } from "@/lib/youtube";

export const dynamic = "force-dynamic";

const API_ORDER_MAP: Record<string, "relevance" | "date" | "viewCount"> = {
  relevance: "relevance",
  date: "date",
  viewCount: "viewCount",
};

const MAX_KEYLESS_PAGES = 12;

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const query = (searchParams.get("q") || "").trim();
  const orderParam = searchParams.get("order") || "relevance";
  const pageToken = (searchParams.get("pageToken") || "").trim();

  if (!query) {
    return NextResponse.json({
      channel: null,
      channelVideos: [],
      videos: [],
      nextPageToken: null,
    });
  }

  const isKeylessToken = pageToken.startsWith("keyless:");

  // 1. Official YouTube Data API v3 (preferred when YOUTUBE_API_KEY is configured)
  if (hasYouTubeApiKey() && !isKeylessToken) {
    try {
      const apiOrder = API_ORDER_MAP[orderParam] || "relevance";
      const result = await fetchApiSearch(query, apiOrder, pageToken);
      return NextResponse.json({ ...result, mode: "api" });
    } catch (err) {
      console.error(
        "SanTube YouTube API search error, falling back to keyless:",
        err
      );
    }
  }

  // 2. Keyless fallback with multi-page continuation support
  try {
    const requestedPage = isKeylessToken
      ? Math.max(1, Number(pageToken.replace("keyless:", "")) || 1)
      : 1;

    if (requestedPage > MAX_KEYLESS_PAGES) {
      return NextResponse.json({
        channel: null,
        channelVideos: [],
        videos: [],
        nextPageToken: null,
        mode: "keyless",
      });
    }

    const yt = await getYouTubeClient();
    let currentSearch: any = await yt.search(query);

    for (let step = 1; step < requestedPage; step++) {
      if (
        !currentSearch?.has_continuation ||
        typeof currentSearch.getContinuation !== "function"
      ) {
        return NextResponse.json({
          channel: null,
          channelVideos: [],
          videos: [],
          nextPageToken: null,
          mode: "keyless",
        });
      }
      currentSearch = await currentSearch.getContinuation();
    }

    const results: any[] = Array.isArray(currentSearch?.results)
      ? currentSearch.results
      : [];

    let channel: YouTubeChannel | null = null;
    let channelVideos: YouTubeVideo[] = [];

    if (requestedPage === 1) {
      const rawChannel = results.find((r) => r?.type === "Channel");
      channel = rawChannel ? mapNodeToChannel(rawChannel) : null;

      if (channel?.id) {
        try {
          const full = await fetchChannelFull(channel.id, channel);
          channel = full.channel;

          const seenShelf = new Set<string>();
          const combined: YouTubeVideo[] = [];
          for (const v of [...full.videos, ...full.streams]) {
            if (!seenShelf.has(v.id)) {
              seenShelf.add(v.id);
              combined.push(v);
            }
          }
          channelVideos = combined.slice(0, 12);
        } catch {
          // Keep basic channel info if full channel tab fails
        }
      }
    }

    const seen = new Set<string>();
    const videos: YouTubeVideo[] = [];
    for (const item of results) {
      if (item?.type === "Channel") continue;
      const mapped = mapNodeToVideo(item);
      if (mapped && !seen.has(mapped.id)) {
        seen.add(mapped.id);
        videos.push(mapped);
      }
    }

    const hasNext =
      Boolean(currentSearch?.has_continuation) &&
      requestedPage < MAX_KEYLESS_PAGES;

    return NextResponse.json({
      channel,
      channelVideos,
      videos,
      nextPageToken: hasNext ? `keyless:${requestedPage + 1}` : null,
      mode: "keyless",
    });
  } catch (err) {
    console.error("SanTube keyless search error:", err);
    return NextResponse.json(
      { error: "Could not reach YouTube right now. Try again in a moment." },
      { status: 500 }
    );
  }
}
