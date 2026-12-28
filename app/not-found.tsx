import Link from "next/link";
import { EmptyState } from "@/components/StatePanels";

export default function NotFound() {
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <h1 className="text-foreground text-2xl font-bold">Page not found</h1>
      <EmptyState
        title="We couldn't find that page or demo request"
        description="Check the link or browse the public request feed."
        action={{ href: "/requests", label: "Browse requests" }}
      />
      <Link
        href="/"
        className="text-accent text-sm font-medium hover:underline"
      >
        ← Back to home
      </Link>
    </div>
  );
}
