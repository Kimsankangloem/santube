import { Suspense } from "react";
import { ChannelView } from "@/components/ChannelView";

export default function ChannelPage() {
  return (
    <Suspense
      fallback={
        <p className="px-4 py-8 text-sm text-zinc-400">Loading channel…</p>
      }
    >
      <ChannelView />
    </Suspense>
  );
}
