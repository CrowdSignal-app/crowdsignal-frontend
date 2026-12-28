export const DEMO_REQUEST_IDS = [
  "demo-hazratganj-shop",
  "demo-gomti-road",
  "demo-counter-hours",
  "demo-aminabad-stock",
] as const;

export function isDemoRequestId(value: string): boolean {
  return (DEMO_REQUEST_IDS as readonly string[]).includes(value);
}

export function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    value,
  );
}
