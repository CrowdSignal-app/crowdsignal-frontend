export function DemoBanner() {
  return (
    <div className="border-border bg-surface text-muted border-b px-4 py-2 text-center text-xs font-medium">
      <span className="text-foreground font-semibold">STELLAR TESTNET</span>
      <span aria-hidden="true"> · </span>
      <span>
        DEMO DATA — example records only; no real funds or transactions
      </span>
    </div>
  );
}
