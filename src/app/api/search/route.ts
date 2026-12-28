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

  // 1. Official YouTube Data API v3 (preferred when YOUTUBE_API_KEY is configured)
  if (hasYouTubeApiKey()) {
    try {
      const apiOrder = API_ORDER_MAP[orderParam] || "relevance";
      const result = await fetchApiSearch(query, apiOrder, pageToken);
      return NextResponse.json({ ...result, mode: "api" });
    } catch (err) {
      console.error(
        "SanTube YouTube API search error, falling back to keyless:",
        err
      );
      if (pageToken) {
        return NextResponse.json(
          { error: "Could not load more results right now." },
          { status: 500 }
        );
      }
    }
  }

  // 2. Automatic keyless fallback (first page only)
  if (pageToken) {
    return NextResponse.json({
      channel: null,
      channelVideos: [],
      videos: [],
      nextPageToken: null,
      mode: "keyless",
    });
  }

  try {
    const yt = await getYouTubeClient();
    const search = await yt.search(query);
    const results: any[] = Array.isArray(search.results) ? search.results : [];

    const rawChannel = results.find((r) => r?.type === "Channel");
    let channel: YouTubeChannel | null = rawChannel
      ? mapNodeToChannel(rawChannel)
      : null;
    let channelVideos: YouTubeVideo[] = [];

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

    return NextResponse.json({
      channel,
      channelVideos,
      videos,
      nextPageToken: null,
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
