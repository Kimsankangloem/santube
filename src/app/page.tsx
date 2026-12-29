import { Suspense } from "react";
import { HomeFeed } from "@/components/HomeFeed";

export const dynamic = "force-dynamic";

function HomeFeedSkeleton() {
  return (
    <div className="grid grid-cols-1 gap-x-4 gap-y-7 px-3 sm:grid-cols-2 sm:px-0 lg:grid-cols-3">
      {Array.from({ length: 9 }).map((_, i) => (
        <div key={i} className="animate-pulse space-y-2.5">
          <div className="aspect-video w-full rounded-xl bg-zinc-800" />
          <div className="flex gap-3">
            <div className="h-9 w-9 shrink-0 rounded-full bg-zinc-800" />
            <div className="flex-1 space-y-2">
              <div className="h-4 w-11/12 rounded bg-zinc-800" />
              <div className="h-3 w-2/3 rounded bg-zinc-800" />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

export default function HomePage() {
  return (
    <Suspense fallback={<HomeFeedSkeleton />}>
      <HomeFeed />
    </Suspense>
  );
}
