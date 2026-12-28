import { Suspense } from "react";
import { DashboardView } from "@/components/DashboardView";
import { LoadingState } from "@/components/StatePanels";
import { getDemoSubmissions } from "@/lib/demo-data";
import { loadDemoRequestsWithNow } from "@/lib/server-requests";

export default function DashboardPage() {
  return (
    <Suspense fallback={<LoadingState label="Loading dashboard…" />}>
      <DashboardContent />
    </Suspense>
  );
}

async function DashboardContent() {
  const { requests, now } = await loadDemoRequestsWithNow();
  const submissions = requests.flatMap((request) =>
    getDemoSubmissions(request.id, now),
  );
  return (
    <DashboardView demoRequests={requests} demoSubmissions={submissions} />
  );
}
