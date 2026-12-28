const STROOPS_PER_XLM = 10_000_000n;
export const MAX_REWARD_STROOPS = 10_000_000_000_000n;

export function formatStroops(stroops: number | bigint): string {
  const value = BigInt(stroops);
  const whole = value / STROOPS_PER_XLM;
  const fraction = (value % STROOPS_PER_XLM)
    .toString()
    .padStart(7, "0")
    .replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

export function formatXlm(stroops: number | bigint): string {
  return `${formatStroops(stroops)} XLM`;
}

export function parseXlmToStroops(input: string): bigint | null {
  const trimmed = input.trim();
  if (!/^\d{1,9}(\.\d{1,7})?$/.test(trimmed)) return null;
  const [whole = "0", fraction = ""] = trimmed.split(".");
  const stroops =
    BigInt(whole) * STROOPS_PER_XLM + BigInt(fraction.padEnd(7, "0"));
  if (stroops <= 0n || stroops > MAX_REWARD_STROOPS) return null;
  return stroops;
}

export function shortenAddress(address: string): string {
  if (address.length <= 14) return address;
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Unknown";
  return (
    date.toLocaleString("en-GB", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "UTC",
    }) + " UTC"
  );
}

export function isFuture(iso: string, now: Date = new Date()): boolean {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) && ms > now.getTime();
}
