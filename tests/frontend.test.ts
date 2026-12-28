import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  getDemoRequest,
  getDemoRequests,
  getDemoSubmissions,
} from "../lib/demo-data";
import { DEMO_REQUEST_IDS, isDemoRequestId, isUuid } from "../lib/ids";
import {
  DEFAULT_FEED_FILTERS,
  hasCreateDraftContent,
  hasSubmissionDraftContent,
  parseCreateDraft,
  parseFeedFilters,
  parseSubmissionDraft,
  serializeCreateDraft,
  serializeSubmissionDraft,
} from "../lib/local-drafts";
import { mapDbRequestRow } from "../lib/supabase";
import { PUBLIC_REQUEST_STATUSES } from "../lib/types";
import {
  formatStroops,
  formatXlm,
  parseXlmToStroops,
  shortenAddress,
} from "../lib/format";
import {
  canonicalizeMetadata,
  computeMetadataHash,
  type CanonicalMetadata,
} from "../lib/metadata";
import {
  MAX_EVIDENCE_BYTES,
  isAllowedImageSignature,
  validateCreateRequestForm,
  validateImageFile,
  validateSubmissionForm,
  type CreateRequestFormValues,
} from "../lib/validation";

const now = new Date("2026-12-28T12:00:00.000Z");
const baseForm: CreateRequestFormValues = {
  title: "Is Sharma General Store open?",
  question: "Is the store open for walk-in customers right now?",
  category: "shop_open",
  place_name: "Hazratganj, Lucknow",
  location_description: "",
  latitude: "",
  longitude: "",
  radius_meters: "",
  reward_xlm: "10.5",
  expires_at_local: "2026-12-29T12:00",
  evidence_guidance: "",
};

describe("money formatting without floating point", () => {
  it("formats and parses stroops exactly", () => {
    expect(formatStroops(105_000_000)).toBe("10.5");
    expect(formatXlm(1)).toBe("0.0000001 XLM");
    expect(parseXlmToStroops("10.5")).toBe(105_000_000n);
    expect(parseXlmToStroops("0.0000001")).toBe(1n);
    expect(parseXlmToStroops("1000000")).toBe(10_000_000_000_000n);
    expect(parseXlmToStroops("0")).toBeNull();
    expect(parseXlmToStroops("-1")).toBeNull();
    expect(parseXlmToStroops("1.12345678")).toBeNull();
    expect(parseXlmToStroops("1000000.0000001")).toBeNull();
  });

  it("shortens wallet addresses", () => {
    expect(
      shortenAddress(
        "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAB",
      ),
    ).toBe("GAAAAA…AAAB");
  });
});

describe("create request validation", () => {
  it("accepts valid input and converts XLM to integer stroops", () => {
    const result = validateCreateRequestForm(baseForm, now);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.reward_stroops).toBe(105_000_000n);
      expect(result.value.visibility).toBe("public");
      expect(result.value.expires_at).toBe(
        new Date("2026-12-29T12:00").toISOString(),
      );
    }
  });

  it("interprets explicit timezone offsets correctly", () => {
    const result = validateCreateRequestForm(
      { ...baseForm, expires_at_local: "2026-12-29T12:00:00+05:30" },
      now,
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.expires_at).toBe("2026-12-29T06:30:00.000Z");
    }
  });

  it("rejects invalid money, expiry, and partial coordinates", () => {
    const result = validateCreateRequestForm(
      {
        ...baseForm,
        reward_xlm: "1.12345678",
        expires_at_local: "2026-12-27T12:00",
        latitude: "26.85",
      },
      now,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.reward_xlm).toBeTruthy();
      expect(result.errors.expires_at_local).toBeTruthy();
      expect(result.errors.latitude).toBeTruthy();
    }
  });
});

const PNG_HEADER = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0,
]);

describe("submission validation", () => {
  const base = {
    answer: "Yes, open",
    explanation: "Saw customers inside.",
    additional_note: "",
    location_shared: false,
    latitude: null,
    longitude: null,
    client_captured_at: null,
    file: null,
  };

  it("accepts text-only submissions", () => {
    expect(validateSubmissionForm(base).ok).toBe(true);
  });

  it("rejects bad file types, mismatched extensions, oversized files, and missing coordinates", () => {
    const svg = new File(["<svg></svg>"], "x.svg", { type: "image/svg+xml" });
    const wrongExt = new File([PNG_HEADER], "photo.jpg", {
      type: "image/png",
    });
    expect(validateSubmissionForm({ ...base, file: svg }).ok).toBe(false);
    const extResult = validateSubmissionForm({ ...base, file: wrongExt });
    expect(extResult.ok).toBe(false);
    if (!extResult.ok) expect(extResult.errors.file).toBeTruthy();

    const result = validateSubmissionForm({
      ...base,
      file: new File([PNG_HEADER], "ok.png", { type: "image/png" }),
      location_shared: true,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.location).toBeTruthy();
  });

  it("clears location fields when location_shared is false", () => {
    const result = validateSubmissionForm({
      ...base,
      latitude: 26.85,
      longitude: 80.95,
      client_captured_at: "2026-12-28T12:00:00.000Z",
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.latitude).toBeNull();
      expect(result.value.longitude).toBeNull();
      expect(result.value.client_captured_at).toBeNull();
    }
  });

  it("validates image magic bytes in addition to MIME type", async () => {
    const goodPng = new File([PNG_HEADER], "proof.png", {
      type: "image/png",
    });
    expect(await validateImageFile(goodPng)).toBeNull();

    const spoofed = new File(["not an image at all"], "proof.png", {
      type: "image/png",
    });
    expect(await validateImageFile(spoofed)).toBeTruthy();

    const tooBig = new File(
      [new Uint8Array(MAX_EVIDENCE_BYTES + 1)],
      "huge.png",
      { type: "image/png" },
    );
    expect(await validateImageFile(tooBig)).toBeTruthy();

    expect(
      isAllowedImageSignature(
        new Uint8Array([0xff, 0xd8, 0xff, 0xe0]),
        "image/jpeg",
      ),
    ).toBe(true);
    expect(
      isAllowedImageSignature(
        new Uint8Array([
          0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50,
        ]),
        "image/webp",
      ),
    ).toBe(true);
  });
});

describe("canonical metadata hash", () => {
  const metadata: CanonicalMetadata = {
    schema_version: 1,
    chain_request_id: "aa".repeat(32),
    title: "Shop open?",
    question: "Is the store open now?",
    category: "shop_open",
    place_name: "Hazratganj",
    visibility: "public",
    reward_stroops: 100_000_000n,
    expires_at: 1_800_000_000,
  };

  it("uses exact canonical byte layout from SMART_CONTRACT.md §6 (4 optional flags)", () => {
    const bytes = canonicalizeMetadata(metadata);
    const enc = (s: string) => Array.from(new TextEncoder().encode(s));
    const u32 = (n: number) => [
      n & 255,
      (n >>> 8) & 255,
      (n >>> 16) & 255,
      (n >>> 24) & 255,
    ];
    const lp = (s: string) => [...u32(enc(s).length), ...enc(s)];
    const expected = [
      ...enc("crowdsignal.metadata.v1"),
      0,
      1,
      ...lp("Shop open?"),
      ...lp("Is the store open now?"),
      ...lp("shop_open"),
      ...lp("Hazratganj"),
      ...lp("public"),
      0, // location_description absent
      0, // latitude/longitude absent
      0, // radius_meters absent
      0, // evidence_guidance absent
      ...Array(32).fill(0xaa),
      ...Array.from({ length: 16 }, (_, i) =>
        Number((100_000_000n >> BigInt(i * 8)) & 0xffn),
      ),
      ...Array.from({ length: 8 }, (_, i) =>
        Number((1_800_000_000n >> BigInt(i * 8)) & 0xffn),
      ),
    ];
    expect(Array.from(bytes)).toEqual(expected);
  });

  it("matches independent known-answer SHA-256 vectors shared with backend", async () => {
    expect(await computeMetadataHash(metadata)).toBe(
      "1b0b1acfca2537013fcbf24b6a06c5775d0c2d0c8b52f27a06948d36f809dd05",
    );
    expect(await computeMetadataHash(metadata)).toBe(
      createHash("sha256")
        .update(Buffer.from(canonicalizeMetadata(metadata)))
        .digest("hex"),
    );

    const full: CanonicalMetadata = {
      schema_version: 1,
      title: "Cafe\u0301 open?",
      question: "Is chai available? ₹10",
      category: "item_availability",
      place_name: "Hazratganj, Lucknow",
      visibility: "public",
      location_description: "Near gate 2",
      latitude: -33.8688,
      longitude: 151.2093,
      radius_meters: 250,
      evidence_guidance: "Show shelf photo",
      chain_request_id: "0123456789abcdef".repeat(4),
      reward_stroops: 123_456_789n,
      expires_at: 1_800_086_400,
    };
    expect(await computeMetadataHash(full)).toBe(
      "3a2ef118e722ef8ef8d61058d3f9821cec28051f729c7f0a665573c7d7654a26",
    );
  });

  it("normalizes strings to NFC", async () => {
    expect(await computeMetadataHash({ ...metadata, title: "Café" })).toBe(
      await computeMetadataHash({ ...metadata, title: "Cafe\u0301" }),
    );
  });

  it("accepts longitude beyond 90 degrees and rejects partial or out-of-range coordinates", () => {
    expect(() =>
      canonicalizeMetadata({ ...metadata, latitude: 26.85, longitude: 180 }),
    ).not.toThrow();
    expect(() =>
      canonicalizeMetadata({ ...metadata, latitude: 26.85, longitude: -180 }),
    ).not.toThrow();
    expect(() =>
      canonicalizeMetadata({ ...metadata, latitude: 26.85 }),
    ).toThrow();
    expect(() =>
      canonicalizeMetadata({
        ...metadata,
        latitude: 26.85,
        longitude: 181,
      }),
    ).toThrow();
  });
});

describe("demo fixtures", () => {
  it("never fabricates chain IDs or transaction hashes", () => {
    const demoRequests = getDemoRequests(now);
    expect(demoRequests.length).toBeGreaterThan(0);
    for (const request of demoRequests) {
      expect(request.demo).toBe(true);
      expect(isDemoRequestId(request.id)).toBe(true);
      expect(request.chain_request_id).toBeNull();
      expect(request.metadata_hash).toBeNull();
      expect(request.contract_id).toBeNull();
      expect(request.funding_tx_hash).toBeNull();
      expect(request.payout_tx_hash).toBeNull();
      expect(request.refund_tx_hash).toBeNull();
      expect(Number.isInteger(request.reward_stroops)).toBe(true);
      const subs = getDemoSubmissions(request.id, now);
      for (const submission of subs) {
        expect(submission.demo).toBe(true);
        const parent = getDemoRequest(submission.request_id, now);
        expect(parent).toBeDefined();
        if (parent) {
          expect(Date.parse(submission.submitted_at)).toBeLessThanOrEqual(
            Date.parse(parent.expires_at),
          );
        }
      }
    }
    expect(getDemoRequest("does-not-exist", now)).toBeUndefined();
    expect(
      getDemoSubmissions("demo-hazratganj-shop", now).length,
    ).toBeGreaterThan(0);
  });

  it("computes relative dates from the provided request-time clock", () => {
    const later = new Date("2027-05-10T09:30:00.000Z");
    const first = getDemoRequests(now);
    const second = getDemoRequests(later);
    expect(second).toHaveLength(first.length);
    const deltaMs = later.getTime() - now.getTime();
    for (let i = 0; i < first.length; i += 1) {
      expect(Date.parse(second[i].created_at)).toBe(
        Date.parse(first[i].created_at) + deltaMs,
      );
      expect(Date.parse(second[i].expires_at)).toBe(
        Date.parse(first[i].expires_at) + deltaMs,
      );
      if (second[i].status === "OPEN") {
        expect(Date.parse(second[i].expires_at)).toBeGreaterThan(
          later.getTime(),
        );
        expect(Date.parse(second[i].created_at)).toBeLessThan(later.getTime());
      }
      if (second[i].status === "EXPIRED") {
        expect(Date.parse(second[i].expires_at)).toBeLessThan(later.getTime());
      }
    }
    for (const id of DEMO_REQUEST_IDS) {
      const req = getDemoRequest(id, later);
      expect(req).toBeDefined();
      for (const sub of getDemoSubmissions(id, later)) {
        expect(req).toBeDefined();
        if (req) {
          expect(Date.parse(sub.submitted_at)).toBeLessThanOrEqual(
            Date.parse(req.expires_at),
          );
        }
      }
    }
  });

  it("recognizes UUIDs and demo IDs strictly", () => {
    expect(isUuid("00000000-0000-4000-8000-000000000001")).toBe(true);
    expect(isUuid("demo-hazratganj-shop")).toBe(false);
    expect(isUuid("not-a-uuid")).toBe(false);
    expect(isDemoRequestId("demo-hazratganj-shop")).toBe(true);
    expect(isDemoRequestId("00000000-0000-4000-8000-000000000001")).toBe(false);
  });
});

describe("live Supabase row mapping", () => {
  const validRow: Record<string, unknown> = {
    id: "b6c0d9e4-1234-4abc-8def-0123456789ab",
    chain_request_id: "a".repeat(64),
    requester_wallet:
      "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAB",
    title: "Is the library open?",
    question: "Is the public library open right now?",
    category: "service_counter",
    place_name: "Gomti Nagar",
    location_description: null,
    reward_stroops: "50000000",
    expires_at: "2027-01-01T12:00:00+00:00",
    metadata_hash: "b".repeat(64),
    status: "OPEN",
    contract_id: null,
    funding_tx_hash: null,
    payout_tx_hash: null,
    refund_tx_hash: null,
    created_at: "2026-12-28T10:00:00+00:00",
    updated_at: "2026-12-28T10:00:00+00:00",
  };

  it("maps a valid public DB row without fabricating contract IDs or demo flags", () => {
    const mapped = mapDbRequestRow(validRow);
    expect(mapped).not.toBeNull();
    if (mapped) {
      expect(mapped.source).toBe("live");
      expect(mapped.reward_stroops).toBe(50_000_000);
      expect(mapped.contract_id).toBeNull();
      expect(mapped.funding_tx_hash).toBeNull();
      expect(mapped.location_description).toBeNull();
      expect(mapped.expires_at).toBe("2027-01-01T12:00:00.000Z");
    }
  });

  it("rejects invalid UUIDs, non-integer or out-of-range stroops, bad statuses, and missing hashes", () => {
    expect(mapDbRequestRow({ ...validRow, id: "not-uuid" })).toBeNull();
    for (const reward of ["0", "-5", "12.5", 10.25, "10000000000001", "abc"]) {
      expect(
        mapDbRequestRow({ ...validRow, reward_stroops: reward }),
      ).toBeNull();
    }
    expect(mapDbRequestRow({ ...validRow, status: "BOGUS" })).toBeNull();
    expect(mapDbRequestRow({ ...validRow, metadata_hash: "" })).toBeNull();
    expect(
      mapDbRequestRow({ ...validRow, expires_at: "not-a-date" }),
    ).toBeNull();
  });

  it("only queries publicly readable statuses (never DRAFT/FUNDING_PENDING)", () => {
    expect(PUBLIC_REQUEST_STATUSES).toEqual([
      "OPEN",
      "EXPIRED",
      "PAID",
      "REFUNDED",
    ]);
  });
});

describe("local browser draft serialization", () => {
  it("round-trips create drafts and rejects malformed payloads", () => {
    const raw = serializeCreateDraft(
      { ...baseForm, title: "Is the post office open?" },
      false,
      "2026-12-28T12:00:00.000Z",
    );
    const parsed = parseCreateDraft(raw);
    expect(parsed?.values.title).toBe("Is the post office open?");
    expect(parsed?.values.reward_xlm).toBe("10.5");
    expect(hasCreateDraftContent(parsed!.values)).toBe(true);

    expect(parseCreateDraft("{broken json")).toBeNull();
    expect(parseCreateDraft('{"version":2}')).toBeNull();
    expect(
      parseCreateDraft(JSON.stringify({ ...parsed, values: { title: 5 } })),
    ).toBeNull();
    expect(parseCreateDraft(null)).toBeNull();
  });

  it("round-trips submission drafts, enforces request binding, and drops hidden coordinates", () => {
    const serialized = serializeSubmissionDraft(
      {
        requestId: "demo-hazratganj-shop",
        answer: "Yes",
        explanation: "Shutter is open",
        additionalNote: "",
        locationShared: false,
        latitude: 26.85,
        longitude: 80.95,
        clientCapturedAt: "2026-12-28T11:59:00.000Z",
        photo: { name: "shop.png", type: "image/png", size: 1234 },
      },
      "2026-12-28T12:01:00.000Z",
    );
    const parsed = parseSubmissionDraft(serialized, "demo-hazratganj-shop");
    expect(parsed?.latitude).toBeNull();
    expect(parsed?.longitude).toBeNull();
    expect(parsed?.clientCapturedAt).toBeNull();
    expect(parsed?.photo?.name).toBe("shop.png");
    expect(hasSubmissionDraftContent(parsed!)).toBe(true);
    expect(parseSubmissionDraft(serialized, "demo-gomti-road")).toBeNull();
    expect(parseSubmissionDraft("not json")).toBeNull();
    expect(parseSubmissionDraft(JSON.stringify({ version: 2 }))).toBeNull();
  });

  it("falls back to safe feed filter defaults for corrupt storage", () => {
    expect(parseFeedFilters("garbage")).toEqual(DEFAULT_FEED_FILTERS);
    expect(
      parseFeedFilters(
        JSON.stringify({ sort: "weird", status: "BAD", source: "x" }),
      ),
    ).toEqual(DEFAULT_FEED_FILTERS);
    expect(
      parseFeedFilters(
        JSON.stringify({
          sort: "reward",
          status: "PAID",
          source: "live",
          query: "shop",
        }),
      ),
    ).toEqual({
      sort: "reward",
      status: "PAID",
      source: "live",
      query: "shop",
    });
  });
});
