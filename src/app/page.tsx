import { Suspense } from "react";
import { HomeFeed } from "@/components/HomeFeed";

export default function HomePage() {
  return (
    <Suspense
      fallback={
        <p className="px-4 py-8 text-sm text-zinc-400">Loading SanTube…</p>
      }
    >
      <HomeFeed />
    </Suspense>
  );
}
