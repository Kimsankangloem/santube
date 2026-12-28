import Link from "next/link";
import {
  isValidVideoId,
  type YouTubeChannel,
  type YouTubeVideo,
} from "@/lib/youtube";
import {
  getYouTubeClient,
  mapNodeToVideo,
  parseCompactNumber,
  pickBestThumb,
  textOf,
} from "@/lib/innertube";
import { fetchApiWatch, hasYouTubeApiKey } from "@/lib/youtube-api";
import { WatchActions } from "@/components/WatchActions";
import { WatchPlayer } from "@/components/WatchPlayer";
import { VideoCard } from "@/components/VideoCard";

export const dynamic = "force-dynamic";

async function getWatchData(videoId: string): Promise<{
  video: YouTubeVideo | null;
  channel: YouTubeChannel | null;
  related: YouTubeVideo[];
  blockedReason: "age" | null;
}> {
  if (hasYouTubeApiKey()) {
    try {
      return await fetchApiWatch(videoId);
    } catch (err) {
      console.error("SanTube YouTube API watch error, falling back to keyless:", err);
    }
  }

  try {
    const yt = await getYouTubeClient();
    let info: any;
    try {
      info = await yt.getInfo(videoId);
    } catch {
      info = await yt.getBasicInfo(videoId);
    }

    const basic: any = info?.basic_info || {};
    const playability: any = info?.playability_status || {};
    const status = playability?.status;
    const reason = String(playability?.reason || "").toLowerCase();

    const isAgeRestricted =
      basic.is_family_safe === false ||
      reason.includes("age") ||
      reason.includes("inappropriate") ||
      reason.includes("offensive");

    if (isAgeRestricted) {
      return { video: null, channel: null, related: [], blockedReason: "age" };
    }

    const isBotCheck = status === "LOGIN_REQUIRED";
    const secondary: any = info?.secondary_info || {};
    const primary: any = info?.primary_info || {};
    const resolvedTitle = basic.title || textOf(primary.title);

    // Vercel/cloud IPs often get a LOGIN_REQUIRED bot check; fall back to the direct browser player.
    if (isBotCheck && !resolvedTitle) {
      return { video: null, channel: null, related: [], blockedReason: null };
    }

    const owner: any = secondary?.owner?.author || {};
    const avatarUrl = pickBestThumb(owner.thumbnails);
    const embeddable = isBotCheck ? true : playability?.playable_in_embed !== false;

    const video: YouTubeVideo = {
      id: basic.id || videoId,
      title: resolvedTitle || "Untitled",
      description:
        textOf(secondary.description) || basic.short_description || "",
      channelId: basic.channel_id || owner.id || "",
      channelTitle: basic.author || textOf(owner.name) || "YouTube",
      channelAvatar: avatarUrl,
      publishedAt: textOf(primary.published) || "",
      thumbnailUrl:
        pickBestThumb(basic.thumbnail) ||
        `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
      durationSec: Number(basic.duration || 0),
      isLive: Boolean(basic.is_live),
      viewCount: Number(basic.view_count || 0),
      likeCount: Number(basic.like_count || 0),
      embeddable,
    };

    const channel: YouTubeChannel | null = video.channelId
      ? {
          id: video.channelId,
          title: video.channelTitle,
          handle: "",
          avatarUrl,
          subscriberCount: parseCompactNumber(
            secondary?.owner?.subscriber_count
          ),
          videoCount: 0,
          description: "",
        }
      : null;

    const watchNext: any[] = Array.isArray(info?.watch_next_feed)
      ? info.watch_next_feed
      : [];
    const related = watchNext
      .map((n) => mapNodeToVideo(n))
      .filter((v): v is YouTubeVideo => Boolean(v && v.id !== video.id))
      .slice(0, 12);

    return { video, channel, related, blockedReason: null };
  } catch (err) {
    console.error("SanTube keyless watch error:", err);
    return { video: null, channel: null, related: [], blockedReason: null };
  }
}

export default async function WatchPage({
  searchParams,
}: {
  searchParams: Promise<{ v?: string }>;
}) {
  const { v = "" } = await searchParams;

  if (!isValidVideoId(v)) {
    return (
      <div className="mx-3 space-y-3 rounded-2xl border border-zinc-800 bg-zinc-900 p-6 sm:mx-0">
        <p className="text-sm text-zinc-300">Invalid video link.</p>
        <Link href="/" className="text-sm font-medium text-sky-400 hover:underline">
          ← Back to SanTube
        </Link>
      </div>
    );
  }

  const { video, channel, related, blockedReason } = await getWatchData(v);

  if (blockedReason === "age") {
    return (
      <div className="mx-3 space-y-3 rounded-2xl border border-zinc-800 bg-zinc-900 p-6 sm:mx-0">
        <h1 className="text-lg font-bold text-white">Content Filtered</h1>
        <p className="text-sm text-zinc-400">
          This video is age-restricted or requires sign-in, so it is hidden by SanTube.
        </p>
        <Link href="/" className="text-sm font-medium text-sky-400 hover:underline">
          ← Back to Home
        </Link>
      </div>
    );
  }

  if (!video) {
    return (
      <div className="space-y-4">
        <WatchPlayer videoId={v} title="YouTube video player" />
        <div className="mx-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-900/60 p-4 sm:mx-0">
          <p className="text-sm text-zinc-400">
            Could not load extra details, so the direct player is shown above.
          </p>
          <Link href="/" className="text-sm font-medium text-sky-400 hover:underline">
            ← Back to Home
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_380px] xl:grid-cols-[minmax(0,1fr)_402px]">
      <div className="space-y-3">
        <WatchPlayer
          videoId={video.id}
          title={video.title}
          thumbnailUrl={video.thumbnailUrl}
          embedHintBlocked={!video.embeddable}
          nextVideoId={related[0]?.id}
          nextVideoTitle={related[0]?.title}
        />
        <WatchActions video={video} channel={channel} />
      </div>

      <aside className="space-y-3 px-3 sm:px-0">
        <h2 className="text-base font-bold text-[#f1f1f1]">Up next</h2>
        <div className="flex flex-col gap-3">
          {related.length > 0 ? (
            related.map((rel) => (
              <div key={rel.id}>
                <div className="hidden lg:block">
                  <VideoCard video={rel} layout="upnext" />
                </div>
                <div className="lg:hidden">
                  <VideoCard video={rel} />
                </div>
              </div>
            ))
          ) : (
            <p className="text-xs text-[#aaaaaa]">No related videos loaded.</p>
          )}
        </div>
      </aside>
    </div>
  );
}
