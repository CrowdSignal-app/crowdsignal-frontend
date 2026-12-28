"use client";

import { useEffect } from "react";
import { ErrorState } from "@/components/StatePanels";

export default function ErrorPage({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <h1 className="text-foreground text-2xl font-bold">
        Something went wrong
      </h1>
      <ErrorState message={error.message || "An unexpected error occurred."} />
      <button
        type="button"
        onClick={retry}
        className="bg-accent hover:bg-accent-strong rounded-md px-4 py-2 text-sm font-semibold text-white"
      >
        Try again
      </button>
    </div>
  );
}
