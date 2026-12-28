import { Suspense, cache } from "react";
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
import { WatchMetaSync } from "@/components/WatchMetaSync";
import { WatchPlayer } from "@/components/WatchPlayer";
import { VideoCard } from "@/components/VideoCard";

export const dynamic = "force-dynamic";

interface WatchData {
  video: YouTubeVideo | null;
  channel: YouTubeChannel | null;
  related: YouTubeVideo[];
  blockedReason: "age" | null;
}

interface KeylessCacheEntry {
  expiresAt: number;
  data: WatchData;
}

interface WatchSearchParams {
  v?: string;
}

interface WatchPageProps {
  searchParams: Promise<WatchSearchParams>;
}

const KEYLESS_WATCH_TTL_MS = 5 * 60 * 1000;
const keylessWatchCache = new Map<string, KeylessCacheEntry>();

function readKeylessCache(videoId: string): WatchData | null {
  const entry = keylessWatchCache.get(videoId);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    keylessWatchCache.delete(videoId);
    return null;
  }
  return entry.data;
}

function writeKeylessCache(videoId: string, data: WatchData) {
  if (keylessWatchCache.size > 100) {
    const firstKey = keylessWatchCache.keys().next().value;
    if (firstKey) keylessWatchCache.delete(firstKey);
  }
  keylessWatchCache.set(videoId, {
    expiresAt: Date.now() + KEYLESS_WATCH_TTL_MS,
    data,
  });
}

const getWatchData = cache(async (videoId: string): Promise<WatchData> => {
  if (hasYouTubeApiKey()) {
    try {
      return await fetchApiWatch(videoId);
    } catch (err) {
      console.error(
        "SanTube YouTube API watch error, falling back to keyless:",
        err
      );
    }
  }

  const cached = readKeylessCache(videoId);
  if (cached) return cached;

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
      const blocked: WatchData = {
        video: null,
        channel: null,
        related: [],
        blockedReason: "age",
      };
      writeKeylessCache(videoId, blocked);
      return blocked;
    }

    const isBotCheck = status === "LOGIN_REQUIRED";
    const secondary: any = info?.secondary_info || {};
    const primary: any = info?.primary_info || {};
    const resolvedTitle = basic.title || textOf(primary.title);

    if (isBotCheck && !resolvedTitle) {
      return { video: null, channel: null, related: [], blockedReason: null };
    }

    const owner: any = secondary?.owner?.author || {};
    const avatarUrl = pickBestThumb(owner.thumbnails);
    const embeddable = isBotCheck
      ? true
      : playability?.playable_in_embed !== false;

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

    const result: WatchData = {
      video,
      channel,
      related,
      blockedReason: null,
    };
    writeKeylessCache(videoId, result);
    return result;
  } catch (err) {
    console.error("SanTube keyless watch error:", err);
    return { video: null, channel: null, related: [], blockedReason: null };
  }
});

function WatchInfoSkeleton() {
  return (
    <div className="animate-pulse space-y-4 px-3 sm:px-0">
      <div className="space-y-2">
        <div className="h-5 w-11/12 rounded bg-zinc-800" />
        <div className="h-5 w-2/3 rounded bg-zinc-800" />
      </div>

      <div className="flex items-center gap-3">
        <div className="h-10 w-10 shrink-0 rounded-full bg-zinc-800" />
        <div className="flex-1 space-y-1.5">
          <div className="h-3.5 w-36 rounded bg-zinc-800" />
          <div className="h-3 w-24 rounded bg-zinc-800" />
        </div>
        <div className="h-9 w-20 rounded-full bg-zinc-800" />
      </div>

      <div className="flex gap-2 overflow-hidden">
        <div className="h-9 w-24 shrink-0 rounded-full bg-zinc-800" />
        <div className="h-9 w-28 shrink-0 rounded-full bg-zinc-800" />
        <div className="h-9 w-24 shrink-0 rounded-full bg-zinc-800" />
        <div className="h-9 w-24 shrink-0 rounded-full bg-zinc-800" />
      </div>

      <div className="space-y-2 rounded-xl bg-zinc-900 p-3.5">
        <div className="h-3 w-48 rounded bg-zinc-800" />
        <div className="h-3 w-full rounded bg-zinc-800" />
        <div className="h-3 w-5/6 rounded bg-zinc-800" />
      </div>
    </div>
  );
}

function WatchRelatedSkeleton() {
  return (
    <aside className="space-y-4 px-3 sm:px-0">
      <h2 className="text-sm font-bold text-white">Up next</h2>
      <div className="grid grid-cols-1 gap-5">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="animate-pulse space-y-2.5">
            <div className="aspect-video rounded-xl bg-zinc-800" />
            <div className="flex gap-3">
              <div className="h-9 w-9 shrink-0 rounded-full bg-zinc-800" />
              <div className="flex-1 space-y-2">
                <div className="h-4 w-4/5 rounded bg-zinc-800" />
                <div className="h-3 w-1/2 rounded bg-zinc-800" />
              </div>
            </div>
          </div>
        ))}
      </div>
    </aside>
  );
}

async function WatchInfoSection({ videoId }: { videoId: string }) {
  const { video, channel, related, blockedReason } = await getWatchData(videoId);

  if (blockedReason === "age") {
    return (
      <>
        <WatchMetaSync videoId={videoId} title="" blocked />
        <div className="mx-3 space-y-3 rounded-2xl border border-zinc-800 bg-zinc-900 p-6 sm:mx-0">
          <h1 className="text-lg font-bold text-white">Content Filtered</h1>
          <p className="text-sm text-zinc-400">
            This video is age-restricted or requires sign-in, so it is hidden by SanTube.
          </p>
          <Link
            href="/"
            className="text-sm font-medium text-sky-400 hover:underline"
          >
            ← Back to Home
          </Link>
        </div>
      </>
    );
  }

  if (!video) {
    return (
      <div className="mx-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-900/60 p-4 sm:mx-0">
        <p className="text-sm text-zinc-400">
          Could not load extra details, so the direct player is shown above.
        </p>
        <Link
          href="/"
          className="text-sm font-medium text-sky-400 hover:underline"
        >
          ← Back to Home
        </Link>
      </div>
    );
  }

  return (
    <>
      <WatchMetaSync
        videoId={video.id}
        title={video.title}
        thumbnailUrl={video.thumbnailUrl}
        nextVideoId={related[0]?.id}
        nextVideoTitle={related[0]?.title}
      />
      {!video.embeddable && (
        <p className="px-3 text-xs text-[#aaaaaa] sm:px-0">
          YouTube may restrict embedding for this video if the uploader disabled embeds.
        </p>
      )}
      <WatchActions video={video} channel={channel} />
    </>
  );
}

async function WatchRelatedSection({ videoId }: { videoId: string }) {
  const { video, related, blockedReason } = await getWatchData(videoId);

  if (blockedReason === "age" || !video) {
    return null;
  }

  return (
    <aside className="space-y-4 px-3 sm:px-0">
      <h2 className="text-sm font-bold text-white">Up next</h2>
      <div className="grid grid-cols-1 gap-5">
        {related.length > 0 ? (
          related.map((rel) => <VideoCard key={rel.id} video={rel} />)
        ) : (
          <p className="text-xs text-zinc-400">No related videos loaded.</p>
        )}
      </div>
    </aside>
  );
}

export default async function WatchPage({ searchParams }: WatchPageProps) {
  const { v = "" } = await searchParams;

  if (!isValidVideoId(v)) {
    return (
      <div className="mx-3 space-y-3 rounded-2xl border border-zinc-800 bg-zinc-900 p-6 sm:mx-0">
        <p className="text-sm text-zinc-300">Invalid video link.</p>
        <Link
          href="/"
          className="text-sm font-medium text-sky-400 hover:underline"
        >
          ← Back to SanTube
        </Link>
      </div>
    );
  }

  const initialThumb = `https://i.ytimg.com/vi/${v}/hqdefault.jpg`;

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
      <div className="space-y-4 lg:col-span-2">
        <WatchPlayer
          videoId={v}
          title="Loading video…"
          thumbnailUrl={initialThumb}
        />
        <Suspense key={`info-${v}`} fallback={<WatchInfoSkeleton />}>
          <WatchInfoSection videoId={v} />
        </Suspense>
      </div>

      <Suspense key={`related-${v}`} fallback={<WatchRelatedSkeleton />}>
        <WatchRelatedSection videoId={v} />
      </Suspense>
    </div>
  );
}
