import type { DemoRequest, DemoSubmission } from "./types";
import { DEMO_REQUEST_IDS } from "./ids";

export { DEMO_REQUEST_IDS };

const REQUESTER_A = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAB";
const REQUESTER_B = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD";
const CONTRIBUTOR_C =
  "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAC";

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;

function toAnchorMs(now: Date | number): number {
  const ms = now instanceof Date ? now.getTime() : now;
  if (!Number.isFinite(ms)) {
    throw new Error("getDemo* requires a finite now timestamp");
  }
  return Math.floor(ms / MINUTE_MS) * MINUTE_MS;
}

export function getDemoRequests(now: Date | number): DemoRequest[] {
  const base = toAnchorMs(now);
  const iso = (offsetMs: number) => new Date(base + offsetMs).toISOString();

  return [
    {
      id: "demo-hazratganj-shop",
      demo: true,
      title: "Is Sharma General Store open this evening?",
      question:
        "Is Sharma General Store in Hazratganj currently open for walk-in customers?",
      category: "shop_open",
      place_name: "Hazratganj, Lucknow",
      location_description: "Near the clock tower, main road entrance",
      reward_stroops: 100_000_000,
      expires_at: iso(36 * HOUR_MS),
      created_at: iso(-4 * HOUR_MS),
      status: "OPEN",
      requester_wallet: REQUESTER_A,
      chain_request_id: null,
      metadata_hash: null,
      contract_id: null,
      funding_tx_hash: null,
      payout_tx_hash: null,
      refund_tx_hash: null,
      selected_contributor_wallet: null,
      last_synced_at: null,
    },
    {
      id: "demo-gomti-road",
      demo: true,
      title: "Is the Gomti Nagar service road passable?",
      question:
        "Can two-wheelers pass the service road near Vibhav Khand without being blocked by construction?",
      category: "road_access",
      place_name: "Gomti Nagar, Lucknow",
      location_description: "Vibhav Khand crossing",
      reward_stroops: 250_000_000,
      expires_at: iso(20 * HOUR_MS),
      created_at: iso(-6 * HOUR_MS),
      status: "OPEN",
      requester_wallet: REQUESTER_B,
      chain_request_id: null,
      metadata_hash: null,
      contract_id: null,
      funding_tx_hash: null,
      payout_tx_hash: null,
      refund_tx_hash: null,
      selected_contributor_wallet: null,
      last_synced_at: null,
    },
    {
      id: "demo-counter-hours",
      demo: true,
      title: "Is the passport help desk counter operating today?",
      question:
        "Is the help desk counter at the Mini Secretariat accepting walk-in queries before noon?",
      category: "service_counter",
      place_name: "Mini Secretariat, Lucknow",
      reward_stroops: 50_000_000,
      expires_at: iso(-6 * HOUR_MS),
      created_at: iso(-30 * HOUR_MS),
      status: "EXPIRED",
      requester_wallet: REQUESTER_A,
      chain_request_id: null,
      metadata_hash: null,
      contract_id: null,
      funding_tx_hash: null,
      payout_tx_hash: null,
      refund_tx_hash: null,
      selected_contributor_wallet: null,
      last_synced_at: null,
    },
    {
      id: "demo-aminabad-stock",
      demo: true,
      title: "Is the stationery shop stocking A4 binding covers?",
      question:
        "Does the stationery shop on Aminabad main lane have A4 spiral binding covers in stock today?",
      category: "item_availability",
      place_name: "Aminabad, Lucknow",
      reward_stroops: 75_000_000,
      expires_at: iso(48 * HOUR_MS),
      created_at: iso(-HOUR_MS),
      status: "FUNDING_PENDING",
      requester_wallet: REQUESTER_B,
      chain_request_id: null,
      metadata_hash: null,
      contract_id: null,
      funding_tx_hash: null,
      payout_tx_hash: null,
      refund_tx_hash: null,
      selected_contributor_wallet: null,
      last_synced_at: null,
    },
  ];
}

export function getDemoRequest(
  id: string,
  now: Date | number,
): DemoRequest | undefined {
  return getDemoRequests(now).find((request) => request.id === id);
}

export function getDemoSubmissions(
  requestId: string,
  now: Date | number,
): DemoSubmission[] {
  const base = toAnchorMs(now);
  const iso = (offsetMs: number) => new Date(base + offsetMs).toISOString();

  const submissions: DemoSubmission[] = [
    {
      id: "demo-submission-1",
      demo: true,
      request_id: "demo-hazratganj-shop",
      contributor_wallet: CONTRIBUTOR_C,
      answer: "Yes, open",
      explanation:
        "The main shutters were up and two customers were inside when I walked past 15 minutes after opening.",
      additional_note: "Side entrance appeared closed.",
      submitted_at: iso(-55 * MINUTE_MS),
      client_captured_at: iso(-58 * MINUTE_MS),
      has_photo: false,
      location_supplied: false,
      status: "SUBMITTED",
    },
    {
      id: "demo-submission-2",
      demo: true,
      request_id: "demo-hazratganj-shop",
      contributor_wallet: REQUESTER_B,
      answer: "Open, but closing soon",
      explanation:
        "Staff were locking the inner counter and said they close at 6:00 PM today.",
      submitted_at: iso(-38 * MINUTE_MS),
      client_captured_at: null,
      has_photo: true,
      location_supplied: true,
      status: "SUBMITTED",
    },
    {
      id: "demo-submission-3",
      demo: true,
      request_id: "demo-counter-hours",
      contributor_wallet: CONTRIBUTOR_C,
      answer: "Counter was open until 11:30 AM",
      explanation:
        "I visited before noon and the help desk was accepting query slips at two counters.",
      submitted_at: iso(-20 * HOUR_MS),
      client_captured_at: iso(-20 * HOUR_MS - 2 * MINUTE_MS),
      has_photo: false,
      location_supplied: true,
      status: "SUBMITTED",
    },
  ];
  return submissions.filter(
    (submission) => submission.request_id === requestId,
  );
}
