import { MAX_REWARD_STROOPS } from "./format";

export interface CanonicalMetadata {
  schema_version: 1;
  chain_request_id: string;
  title: string;
  question: string;
  category: string;
  place_name: string;
  visibility: string;
  location_description?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  radius_meters?: number | null;
  evidence_guidance?: string | null;
  reward_stroops: bigint | number;
  expires_at: number;
}

const DOMAIN = "crowdsignal.metadata.v1";
const encoder = new TextEncoder();

function u8(value: number): number[] {
  if (!Number.isInteger(value) || value < 0 || value > 255)
    throw new Error("u8 out of range");
  return [value];
}

function u32le(value: number): number[] {
  if (!Number.isInteger(value) || value < 0 || value > 0xffffffff)
    throw new Error("u32 out of range");
  return [
    value & 0xff,
    (value >>> 8) & 0xff,
    (value >>> 16) & 0xff,
    (value >>> 24) & 0xff,
  ];
}

function i64le(value: bigint): number[] {
  if (value < -(1n << 63n) || value > (1n << 63n) - 1n)
    throw new Error("i64 out of range");
  const twos = value < 0n ? value + (1n << 64n) : value;
  return Array.from({ length: 8 }, (_, i) =>
    Number((twos >> BigInt(i * 8)) & 0xffn),
  );
}

function u64le(value: bigint): number[] {
  if (value < 0n || value > (1n << 64n) - 1n)
    throw new Error("u64 out of range");
  return Array.from({ length: 8 }, (_, i) =>
    Number((value >> BigInt(i * 8)) & 0xffn),
  );
}

function i128le(value: bigint): number[] {
  if (value < -(1n << 127n) || value > (1n << 127n) - 1n)
    throw new Error("i128 out of range");
  const twos = value < 0n ? value + (1n << 128n) : value;
  return Array.from({ length: 16 }, (_, i) =>
    Number((twos >> BigInt(i * 8)) & 0xffn),
  );
}

function lengthPrefixedString(value: string): number[] {
  const bytes = Array.from(encoder.encode(value.normalize("NFC")));
  return [...u32le(bytes.length), ...bytes];
}

function microdegrees(value: number, min: number, max: number): bigint {
  if (!Number.isFinite(value) || value < min || value > max)
    throw new Error("invalid coordinate microdegrees value");
  return BigInt(Math.round(value * 1_000_000));
}

export function canonicalizeMetadata(
  metadata: CanonicalMetadata,
): Uint8Array<ArrayBuffer> {
  if (metadata.schema_version !== 1)
    throw new Error("unsupported schema_version");
  if (!/^[0-9a-fA-F]{64}$/.test(metadata.chain_request_id))
    throw new Error("invalid chain_request_id");
  const reward = BigInt(metadata.reward_stroops);
  if (reward <= 0n || reward > MAX_REWARD_STROOPS)
    throw new Error("reward_stroops out of range");
  if (!Number.isSafeInteger(metadata.expires_at) || metadata.expires_at < 0)
    throw new Error("invalid expires_at");

  const bytes: number[] = [
    ...Array.from(encoder.encode(DOMAIN)),
    0,
    ...u8(1),
    ...lengthPrefixedString(metadata.title),
    ...lengthPrefixedString(metadata.question),
    ...lengthPrefixedString(metadata.category),
    ...lengthPrefixedString(metadata.place_name),
    ...lengthPrefixedString(metadata.visibility),
  ];

  if (metadata.location_description != null) {
    bytes.push(1, ...lengthPrefixedString(metadata.location_description));
  } else {
    bytes.push(0);
  }

  if ((metadata.latitude == null) !== (metadata.longitude == null)) {
    throw new Error("latitude and longitude must be provided together");
  }

  if (metadata.latitude != null && metadata.longitude != null) {
    bytes.push(
      1,
      ...i64le(microdegrees(metadata.latitude, -90, 90)),
      ...i64le(microdegrees(metadata.longitude, -180, 180)),
    );
  } else {
    bytes.push(0);
  }

  if (metadata.radius_meters != null) {
    bytes.push(1, ...u32le(metadata.radius_meters));
  } else {
    bytes.push(0);
  }

  if (metadata.evidence_guidance != null) {
    bytes.push(1, ...lengthPrefixedString(metadata.evidence_guidance));
  } else {
    bytes.push(0);
  }

  const chainIdBytes: number[] = [];
  for (let i = 0; i < metadata.chain_request_id.length; i += 2) {
    chainIdBytes.push(parseInt(metadata.chain_request_id.slice(i, i + 2), 16));
  }
  bytes.push(
    ...chainIdBytes,
    ...i128le(reward),
    ...u64le(BigInt(metadata.expires_at)),
  );

  return new Uint8Array(bytes);
}

export async function computeMetadataHash(
  metadata: CanonicalMetadata,
): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    canonicalizeMetadata(metadata),
  );
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}
