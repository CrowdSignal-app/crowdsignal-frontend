import { describe, expect, it } from "vitest";
import {
  createSubmission,
  SubmissionServiceError,
  type EvidenceInsertInput,
  type OpenRequestInfo,
  type SubmissionInsertInput,
  type SubmissionStore,
} from "../lib/submissions/service";
import {
  EVIDENCE_EXTENSION_BY_MIME,
  parseSubmissionErrorBody,
  parseSubmissionFormFields,
  SubmissionApiError,
  type SubmissionTextInput,
} from "../lib/submissions/shared";

const REQUEST_ID = "11111111-1111-4111-8111-111111111111";
const REQUESTER = `G${"A".repeat(55)}`;
const CONTRIBUTOR = `G${"C".repeat(55)}`;
const SUBMISSION_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const EVIDENCE_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const NOW = new Date("2026-12-29T12:00:00.000Z");

const VALID_FIELDS: SubmissionTextInput = {
  request_id: REQUEST_ID,
  answer: "Yes, open",
  explanation: "Saw the shutters up and customers inside.",
  additional_note: null,
  location_shared: false,
  latitude: null,
  longitude: null,
  client_captured_at: null,
};

function jpegFile(name = "evidence.jpg"): {
  file: File;
  bytes: Uint8Array;
} {
  const bytes = new Uint8Array([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46,
  ]);
  return {
    file: new File([bytes], name, { type: "image/jpeg" }),
    bytes,
  };
}

interface FakeStoreOptions {
  request?: OpenRequestInfo | null;
  hasSubmission?: boolean;
  uploadError?: boolean;
  evidenceInsertError?: boolean;
}

function createFakeStore(options: FakeStoreOptions = {}) {
  const state = {
    request: options.request ?? {
      id: REQUEST_ID,
      requester_wallet: REQUESTER,
      status: "OPEN",
      expires_at: "2026-12-30T12:00:00.000Z",
    },
    insertedSubmission: null as SubmissionInsertInput | null,
    uploaded: null as {
      path: string;
      bytes: Uint8Array;
      mimeType: string;
    } | null,
    insertedEvidence: null as EvidenceInsertInput | null,
    removedPaths: [] as string[],
    deletedSubmissionIds: [] as string[],
  };

  const store: SubmissionStore = {
    async findOpenRequest() {
      return state.request;
    },
    async hasSubmission() {
      return options.hasSubmission ?? false;
    },
    async insertSubmission(input) {
      state.insertedSubmission = input;
      return { id: SUBMISSION_ID, submitted_at: NOW.toISOString() };
    },
    async uploadEvidence(path, bytes, mimeType) {
      if (options.uploadError) throw new Error("upload failed");
      state.uploaded = { path, bytes, mimeType };
    },
    async insertEvidenceFile(input) {
      if (options.evidenceInsertError) throw new Error("metadata failed");
      state.insertedEvidence = input;
      return { id: EVIDENCE_ID };
    },
    async removeEvidenceObject(path) {
      state.removedPaths.push(path);
    },
    async deleteSubmission(id) {
      state.deletedSubmissionIds.push(id);
    },
    async createEvidenceSignedUrl(path) {
      return `https://storage.test/object/${path.split("/").pop()}?token=signed`;
    },
  };

  return { store, state };
}

describe("parseSubmissionFormFields", () => {
  it("parses text-only submission fields", () => {
    const form = new FormData();
    form.set("request_id", REQUEST_ID);
    form.set("answer", "  Yes, open  ");
    form.set("explanation", "  Saw the shutters up.  ");
    form.set("additional_note", "");
    form.set("location_shared", "false");
    form.set("latitude", "");
    form.set("longitude", "");
    form.set("client_captured_at", "");

    const result = parseSubmissionFormFields(form);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toEqual({
      request_id: REQUEST_ID,
      answer: "Yes, open",
      explanation: "Saw the shutters up.",
      additional_note: null,
      location_shared: false,
      latitude: null,
      longitude: null,
      client_captured_at: null,
    });
  });

  it("parses shared location and normalizes client capture time", () => {
    const form = new FormData();
    form.set("request_id", REQUEST_ID);
    form.set("answer", "Open");
    form.set("explanation", "Customers inside");
    form.set("location_shared", "true");
    form.set("latitude", "26.8467");
    form.set("longitude", "80.9462");
    form.set("client_captured_at", "2026-12-29T11:30:00+05:30");

    const result = parseSubmissionFormFields(form);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.location_shared).toBe(true);
    expect(result.value.latitude).toBe(26.8467);
    expect(result.value.client_captured_at).toBe("2026-12-29T06:00:00.000Z");
  });

  it("rejects invalid UUIDs, location pairs, coordinates, and flags", () => {
    const form = new FormData();
    form.set("request_id", "not-a-uuid");
    form.set("answer", "Open");
    form.set("explanation", "Customers inside");
    form.set("location_shared", "true");
    form.set("latitude", "26.8");
    form.set("longitude", "");
    expect(parseSubmissionFormFields(form).ok).toBe(false);

    form.set("request_id", REQUEST_ID);
    expect(parseSubmissionFormFields(form).ok).toBe(false);

    form.set("longitude", "80.9");
    form.set("latitude", "999");
    expect(parseSubmissionFormFields(form).ok).toBe(false);

    form.set("latitude", "26.8");
    form.set("location_shared", "maybe");
    expect(parseSubmissionFormFields(form).ok).toBe(false);
  });

  it("maps error bodies into SubmissionApiError", () => {
    const err = parseSubmissionErrorBody(409, {
      error: { code: "already_submitted", message: "Already submitted" },
    });
    expect(err).toBeInstanceOf(SubmissionApiError);
    expect(err.status).toBe(409);
    expect(err.code).toBe("already_submitted");
    expect(err.message).toBe("Already submitted");
  });
});

describe("createSubmission service", () => {
  it("persists a validated text-only submission with server timestamp", async () => {
    const { store, state } = createFakeStore();
    const result = await createSubmission(store, {
      walletAddress: CONTRIBUTOR,
      fields: VALID_FIELDS,
      photo: null,
      now: NOW,
    });

    expect(state.insertedSubmission).toMatchObject({
      request_id: REQUEST_ID,
      contributor_wallet: CONTRIBUTOR,
      answer: "Yes, open",
      location_shared: false,
    });
    expect(state.uploaded).toBeNull();
    expect(state.insertedEvidence).toBeNull();
    expect(result.evidence).toBeNull();
    expect(result.submission.submitted_at).toBe(NOW.toISOString());
    expect(result.submission.status).toBe("SUBMITTED");
  });

  it("validates and uploads a photo into generated private evidence path", async () => {
    const { store, state } = createFakeStore();
    const photo = jpegFile();
    const result = await createSubmission(store, {
      walletAddress: CONTRIBUTOR,
      fields: VALID_FIELDS,
      photo,
      now: NOW,
    });

    expect(state.uploaded?.mimeType).toBe("image/jpeg");
    expect(state.uploaded?.bytes.byteLength).toBe(photo.bytes.byteLength);
    expect(state.uploaded?.path).toMatch(
      new RegExp(
        `^evidence/${SUBMISSION_ID}/[0-9a-f-]{36}\\.${EVIDENCE_EXTENSION_BY_MIME["image/jpeg"]}$`,
      ),
    );
    expect(state.insertedEvidence).toMatchObject({
      submission_id: SUBMISSION_ID,
      storage_path: state.uploaded?.path,
      mime_type: "image/jpeg",
      file_size_bytes: photo.bytes.byteLength,
    });
    expect(result.evidence?.signed_url).toContain(
      "https://storage.test/object/",
    );
  });

  it("rejects invalid image signatures before writing anything", async () => {
    const { store, state } = createFakeStore();
    const bytes = new Uint8Array([0x3c, 0x68, 0x74, 0x6d, 0x6c]);
    const file = new File([bytes], "fake.jpg", { type: "image/jpeg" });

    await expect(
      createSubmission(store, {
        walletAddress: CONTRIBUTOR,
        fields: VALID_FIELDS,
        photo: { file, bytes },
        now: NOW,
      }),
    ).rejects.toMatchObject({ code: "invalid_image", status: 400 });
    expect(state.insertedSubmission).toBeNull();
  });

  it("rejects expired, non-open, owned, and duplicate requests", async () => {
    const expired = createFakeStore({
      request: {
        id: REQUEST_ID,
        requester_wallet: REQUESTER,
        status: "OPEN",
        expires_at: "2026-12-28T12:00:00.000Z",
      },
    });
    await expect(
      createSubmission(expired.store, {
        walletAddress: CONTRIBUTOR,
        fields: VALID_FIELDS,
        photo: null,
        now: NOW,
      }),
    ).rejects.toMatchObject({ code: "request_not_open", status: 409 });

    const paid = createFakeStore({
      request: {
        id: REQUEST_ID,
        requester_wallet: REQUESTER,
        status: "PAID",
        expires_at: "2026-12-30T12:00:00.000Z",
      },
    });
    await expect(
      createSubmission(paid.store, {
        walletAddress: CONTRIBUTOR,
        fields: VALID_FIELDS,
        photo: null,
        now: NOW,
      }),
    ).rejects.toMatchObject({ code: "request_not_open", status: 409 });

    await expect(
      createSubmission(createFakeStore().store, {
        walletAddress: REQUESTER,
        fields: VALID_FIELDS,
        photo: null,
        now: NOW,
      }),
    ).rejects.toMatchObject({ code: "request_not_open", status: 409 });

    await expect(
      createSubmission(createFakeStore({ hasSubmission: true }).store, {
        walletAddress: CONTRIBUTOR,
        fields: VALID_FIELDS,
        photo: null,
        now: NOW,
      }),
    ).rejects.toMatchObject({ code: "already_submitted", status: 409 });
  });

  it("rolls back the submission when evidence upload fails", async () => {
    const { store, state } = createFakeStore({ uploadError: true });
    await expect(
      createSubmission(store, {
        walletAddress: CONTRIBUTOR,
        fields: VALID_FIELDS,
        photo: jpegFile(),
        now: NOW,
      }),
    ).rejects.toMatchObject({ code: "evidence_upload_failed", status: 502 });
    expect(state.deletedSubmissionIds).toEqual([SUBMISSION_ID]);
    expect(state.insertedEvidence).toBeNull();
  });

  it("removes uploaded object and submission when evidence metadata insert fails", async () => {
    const { store, state } = createFakeStore({ evidenceInsertError: true });
    await expect(
      createSubmission(store, {
        walletAddress: CONTRIBUTOR,
        fields: VALID_FIELDS,
        photo: jpegFile(),
        now: NOW,
      }),
    ).rejects.toMatchObject({ code: "evidence_metadata_failed", status: 502 });
    expect(state.removedPaths).toHaveLength(1);
    expect(state.deletedSubmissionIds).toEqual([SUBMISSION_ID]);
  });

  it("surfaces SubmissionServiceError with status and code", () => {
    const error = new SubmissionServiceError(
      400,
      "validation_failed",
      "Too long",
    );
    expect(error).toBeInstanceOf(Error);
    expect(error.status).toBe(400);
    expect(error.code).toBe("validation_failed");
  });
});
