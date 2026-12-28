import { FeedView } from "@/components/FeedView";
import { DEMO_REQUESTS } from "@/lib/demo-data";

export default function RequestsPage() {
  return <FeedView requests={DEMO_REQUESTS} />;
}
