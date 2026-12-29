export type RequestStatus =
  | "DRAFT"
  | "FUNDING_PENDING"
  | "OPEN"
  | "EXPIRED"
  | "PAYOUT_PENDING"
  | "PAID"
  | "REFUND_PENDING"
  | "REFUNDED"
  | "FUNDING_FAILED"
  | "PAYOUT_FAILED"
  | "REFUND_FAILED"
  | "RECONCILIATION_REQUIRED";

export type RequestCategory =
  | "shop_open"
  | "road_access"
  | "service_counter"
  | "item_availability"
  | "other";

export interface DemoRequest {
  id: string;
  demo: true;
  title: string;
  question: string;
  category: RequestCategory;
  place_name: string;
  location_description?: string;
  reward_stroops: number;
  expires_at: string;
  created_at: string;
  status: RequestStatus;
  requester_wallet: string;
  chain_request_id: string | null;
  metadata_hash: string | null;
  contract_id: string | null;
  funding_tx_hash: string | null;
  payout_tx_hash: string | null;
  refund_tx_hash: string | null;
  selected_contributor_wallet: string | null;
  last_synced_at: string | null;
}

export interface DemoSubmission {
  id: string;
  demo: true;
  request_id: string;
  contributor_wallet: string;
  answer: string;
  explanation: string;
  additional_note?: string;
  submitted_at: string;
  client_captured_at: string | null;
  has_photo: boolean;
  location_supplied: boolean;
  status: "SUBMITTED" | "SELECTED" | "NOT_SELECTED" | "PAID";
}

export const REQUEST_STATUSES: readonly RequestStatus[] = [
  "DRAFT",
  "FUNDING_PENDING",
  "OPEN",
  "EXPIRED",
  "PAYOUT_PENDING",
  "PAID",
  "REFUND_PENDING",
  "REFUNDED",
  "FUNDING_FAILED",
  "PAYOUT_FAILED",
  "REFUND_FAILED",
  "RECONCILIATION_REQUIRED",
];

export const PUBLIC_REQUEST_STATUSES: readonly RequestStatus[] = [
  "OPEN",
  "EXPIRED",
  "PAID",
  "REFUNDED",
];

export interface LiveRequest {
  source: "live";
  id: string;
  title: string;
  question: string;
  category: RequestCategory;
  place_name: string;
  location_description: string | null;
  reward_stroops: number;
  expires_at: string;
  created_at: string;
  status: RequestStatus;
  requester_wallet: string;
  chain_request_id: string | null;
  metadata_hash: string;
  contract_id: string | null;
  funding_tx_hash: string | null;
  payout_tx_hash: string | null;
  refund_tx_hash: string | null;
  selected_submission_id?: string | null;
  evidence_guidance?: string | null;
  last_synced_at?: string | null;
}

export type SubmissionStatus =
  "SUBMITTED" | "SELECTED" | "NOT_SELECTED" | "PAID";

export const SUBMISSION_STATUSES: readonly SubmissionStatus[] = [
  "SUBMITTED",
  "SELECTED",
  "NOT_SELECTED",
  "PAID",
];

export interface LiveSubmission {
  source: "live";
  id: string;
  request_id: string;
  contributor_wallet: string;
  answer: string;
  explanation: string;
  additional_note: string | null;
  location_shared: boolean;
  latitude: number | null;
  longitude: number | null;
  client_captured_at: string | null;
  submitted_at: string;
  status: SubmissionStatus;
}

export type RequestSummary = DemoRequest | LiveRequest;

export function isLiveRequest(request: RequestSummary): request is LiveRequest {
  return "source" in request && request.source === "live";
}

export const REQUEST_CATEGORY_LABELS: Record<RequestCategory, string> = {
  shop_open: "Shop status",
  road_access: "Road access",
  service_counter: "Service counter",
  item_availability: "Item availability",
  other: "Other local question",
};

export const REQUEST_STATUS_LABELS: Record<RequestStatus, string> = {
  DRAFT: "Draft",
  FUNDING_PENDING: "Funding pending",
  OPEN: "Open for evidence",
  EXPIRED: "Expired",
  PAYOUT_PENDING: "Payout pending",
  PAID: "Paid",
  REFUND_PENDING: "Refund pending",
  REFUNDED: "Refunded",
  FUNDING_FAILED: "Funding failed",
  PAYOUT_FAILED: "Payout failed",
  REFUND_FAILED: "Refund failed",
  RECONCILIATION_REQUIRED: "Reconciliation required",
};
