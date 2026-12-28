import { Suspense } from "react";
import { FeedView } from "@/components/FeedView";
import { LoadingState } from "@/components/StatePanels";
import { loadDemoRequestsWithNow, loadLiveFeed } from "@/lib/server-requests";

export default function RequestsPage() {
  return (
    <Suspense fallback={<LoadingState label="Loading public requests…" />}>
      <RequestsContent />
    </Suspense>
  );
}

async function RequestsContent() {
  const { liveConfigured, liveRequests, liveError } = await loadLiveFeed(50);
  const { requests } = await loadDemoRequestsWithNow();
  return (
    <FeedView
      demoRequests={requests}
      initialLiveRequests={liveRequests}
      initialLiveError={liveError}
      liveConfigured={liveConfigured}
    />
  );
}
