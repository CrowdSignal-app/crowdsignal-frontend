import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  DEMO_REQUESTS,
  DEMO_SUBMISSIONS,
  getDemoRequest,
  getDemoSubmissions,
} from "../lib/demo-data";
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
    expect(DEMO_REQUESTS.length).toBeGreaterThan(0);
    for (const request of DEMO_REQUESTS) {
      expect(request.demo).toBe(true);
      expect(request.chain_request_id).toBeNull();
      expect(request.metadata_hash).toBeNull();
      expect(request.contract_id).toBeNull();
      expect(request.funding_tx_hash).toBeNull();
      expect(request.payout_tx_hash).toBeNull();
      expect(request.refund_tx_hash).toBeNull();
      expect(Number.isInteger(request.reward_stroops)).toBe(true);
    }
    for (const submission of DEMO_SUBMISSIONS) {
      expect(submission.demo).toBe(true);
      const parent = getDemoRequest(submission.request_id);
      expect(parent).toBeDefined();
      if (parent) {
        expect(Date.parse(submission.submitted_at)).toBeLessThanOrEqual(
          Date.parse(parent.expires_at),
        );
      }
    }
    expect(getDemoRequest("does-not-exist")).toBeUndefined();
    expect(getDemoSubmissions("demo-hazratganj-shop").length).toBeGreaterThan(
      0,
    );
  });
});
