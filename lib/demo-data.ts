import type { DemoRequest, DemoSubmission } from "./types";

const REQUESTER_A = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAB";
const REQUESTER_B = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD";
const CONTRIBUTOR_C =
  "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAC";

export const DEMO_REQUESTS: readonly DemoRequest[] = [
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
    expires_at: "2026-12-30T18:00:00.000Z",
    created_at: "2026-12-28T09:15:00.000Z",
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
    expires_at: "2026-12-29T12:00:00.000Z",
    created_at: "2026-12-28T07:40:00.000Z",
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
    expires_at: "2026-12-27T15:00:00.000Z",
    created_at: "2026-12-26T10:00:00.000Z",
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
    expires_at: "2026-12-31T11:00:00.000Z",
    created_at: "2026-12-28T11:30:00.000Z",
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

export const DEMO_SUBMISSIONS: readonly DemoSubmission[] = [
  {
    id: "demo-submission-1",
    demo: true,
    request_id: "demo-hazratganj-shop",
    contributor_wallet: CONTRIBUTOR_C,
    answer: "Yes, open",
    explanation:
      "The main shutters were up and two customers were inside when I walked past at 5:40 PM.",
    additional_note: "Side entrance appeared closed.",
    submitted_at: "2026-12-28T12:05:00.000Z",
    client_captured_at: "2026-12-28T12:02:00.000Z",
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
    submitted_at: "2026-12-28T12:22:00.000Z",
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
    submitted_at: "2026-12-27T06:10:00.000Z",
    client_captured_at: "2026-12-27T06:08:00.000Z",
    has_photo: false,
    location_supplied: true,
    status: "SUBMITTED",
  },
];

export function getDemoRequest(id: string): DemoRequest | undefined {
  return DEMO_REQUESTS.find((request) => request.id === id);
}

export function getDemoSubmissions(requestId: string): DemoSubmission[] {
  return DEMO_SUBMISSIONS.filter(
    (submission) => submission.request_id === requestId,
  );
}
