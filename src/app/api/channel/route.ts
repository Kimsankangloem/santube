import { NextRequest, NextResponse } from "next/server";
import { fetchChannelFull } from "@/lib/innertube";
import { fetchApiChannel, hasYouTubeApiKey } from "@/lib/youtube-api";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const id = (searchParams.get("id") || "").trim();

  if (!id || !/^[a-zA-Z0-9_-]{10,40}$/.test(id)) {
    return NextResponse.json({ error: "Invalid channel ID." }, { status: 400 });
  }

  if (hasYouTubeApiKey()) {
    try {
      const data = await fetchApiChannel(id);
      return NextResponse.json({ ...data, mode: "api" });
    } catch (err) {
      console.error("SanTube YouTube API channel error, falling back to keyless:", err);
    }
  }

  try {
    const data = await fetchChannelFull(id);
    return NextResponse.json({ ...data, mode: "keyless" });
  } catch (err) {
    console.error("SanTube channel error:", err);
    return NextResponse.json(
      { error: "Could not load this channel from YouTube right now." },
      { status: 500 }
    );
  }
}
