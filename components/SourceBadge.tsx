export type SourceKind = "live" | "demo" | "local";

const STYLES: Record<SourceKind, string> = {
  live: "border-teal-700/40 bg-teal-500/10 text-teal-900 dark:text-teal-200",
  demo: "border-border text-muted",
  local: "border-sky-600/40 bg-sky-500/10 text-sky-900 dark:text-sky-200",
};

const LABELS: Record<SourceKind, string> = {
  live: "LIVE SUPABASE",
  demo: "DEMO DATA",
  local: "LOCAL BROWSER DRAFT",
};

export function SourceBadge({ kind }: { kind: SourceKind }) {
  return (
    <span
      className={`inline-flex items-center rounded border px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap ${STYLES[kind]}`}
    >
      {LABELS[kind]}
    </span>
  );
}
