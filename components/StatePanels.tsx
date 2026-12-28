import Link from "next/link";

export function LoadingState({ label = "Loading…" }: { label?: string }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="border-border bg-surface text-muted rounded-xl border p-6 text-sm"
    >
      {label}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: { href: string; label: string };
}) {
  return (
    <div className="border-border bg-surface rounded-xl border border-dashed p-8 text-center">
      <h2 className="text-foreground text-base font-semibold">{title}</h2>
      <p className="text-muted mx-auto mt-2 max-w-md text-sm">{description}</p>
      {action && (
        <Link
          href={action.href}
          className="bg-accent hover:bg-accent-strong mt-4 inline-block rounded-md px-4 py-2 text-sm font-semibold text-white"
        >
          {action.label}
        </Link>
      )}
    </div>
  );
}

export function ErrorState({ message }: { message: string }) {
  return (
    <div
      role="alert"
      className="text-foreground rounded-xl border border-red-700/40 bg-red-500/10 p-6 text-sm"
    >
      <p className="font-semibold">Unable to load data</p>
      <p className="text-muted mt-1">{message}</p>
    </div>
  );
}
