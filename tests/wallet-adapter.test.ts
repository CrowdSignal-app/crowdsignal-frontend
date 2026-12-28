import { Keypair } from "@stellar/stellar-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TESTNET_NETWORK_PASSPHRASE } from "../lib/wallet/constants";
import type { NetworkIdentity, WalletAdapter } from "../lib/wallet/types";
import {
  signTransactionFlow,
  verifyWalletSessionFlow,
  type FetchLike,
} from "../lib/wallet/flows";
import { normalizeSignedMessage } from "../lib/wallet/freighter";

const PUBLIC_PASSPHRASE = "Public Global Stellar Network ; September 2015";
const kp = Keypair.random();
const ADDRESS = kp.publicKey();
const OTHER = Keypair.random().publicKey();

const testnet: NetworkIdentity = {
  network: "TESTNET",
  networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
  isTestnet: true,
  label: "Testnet",
};

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function fakeAdapter(overrides: Partial<WalletAdapter> = {}): WalletAdapter {
  return {
    detect: vi.fn().mockResolvedValue(true),
    readSnapshot: vi
      .fn()
      .mockResolvedValue({ allowed: true, address: ADDRESS, network: testnet }),
    connect: vi.fn().mockResolvedValue({ address: ADDRESS, network: testnet }),
    signMessage: vi.fn().mockResolvedValue({
      signedMessage: "deadbeef".repeat(16),
      signerAddress: ADDRESS,
    }),
    signTransaction: vi.fn().mockResolvedValue({
      signedTxXdr: "AAAA-signed-xdr",
      signerAddress: ADDRESS,
    }),
    watch: vi.fn().mockReturnValue(() => {}),
    disconnect: vi.fn().mockResolvedValue({ walletDisconnectConfirmed: true }),
    ...overrides,
  };
}

function validChallengeResponse() {
  return {
    challenge: {
      wallet_address: ADDRESS,
      nonce: "a".repeat(48),
      message: `CrowdSignal wallet ownership challenge\nDomain: localhost:3000\nWallet: ${ADDRESS}\nNonce: ${"a".repeat(48)}\nExpires at: 2099-01-01T00:00:00.000Z`,
      expires_at: "2099-01-01T00:00:00.000Z",
    },
    challenge_ttl_seconds: 300,
    network_passphrase: TESTNET_NETWORK_PASSPHRASE,
  };
}

describe("normalizeSignedMessage", () => {
  it("normalizes hex/base64 strings, Uint8Array, number[], and Buffer-like objects", () => {
    const bytes = Uint8Array.from({ length: 64 }, (_, i) => i);
    const expectedHex = Array.from(bytes)
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");

    expect(normalizeSignedMessage("  abc123  ")).toBe("abc123");
    expect(normalizeSignedMessage("")).toBeNull();
    expect(normalizeSignedMessage(bytes)).toBe(expectedHex);
    expect(normalizeSignedMessage(Array.from(bytes))).toBe(expectedHex);
    expect(normalizeSignedMessage({ data: Array.from(bytes) })).toBe(
      expectedHex,
    );
    expect(normalizeSignedMessage(new Uint8Array(10))).toBeNull();
    expect(normalizeSignedMessage(null)).toBeNull();
    expect(normalizeSignedMessage(undefined)).toBeNull();
    expect(normalizeSignedMessage(42)).toBeNull();
  });
});

describe("verifyWalletSessionFlow (test-only fake adapter & fetch)", () => {
  it("sends wallet-only challenge request, verifies post-sign state, and returns verified session", async () => {
    const adapter = fakeAdapter();
    const fetchFn = vi
      .fn<FetchLike>()
      .mockResolvedValueOnce(jsonResponse(201, validChallengeResponse()))
      .mockResolvedValueOnce(
        jsonResponse(200, {
          token: "header.payload.sig",
          wallet_address: ADDRESS,
          expires_at: "2099-01-01T00:00:00.000Z",
        }),
      );
    const verifyToken = vi.fn().mockResolvedValue(undefined);

    const result = await verifyWalletSessionFlow({
      adapter,
      expectedAddress: ADDRESS,
      fetchFn,
      verifyToken,
    });

    expect(result).toEqual({
      token: "header.payload.sig",
      walletAddress: ADDRESS,
      expiresAt: "2099-01-01T00:00:00.000Z",
    });
    expect(fetchFn).toHaveBeenCalledTimes(2);

    const challengeInit = fetchFn.mock.calls[0][1];
    expect(challengeInit?.method).toBe("POST");
    expect(JSON.parse(String(challengeInit?.body))).toEqual({
      wallet_address: ADDRESS,
    });

    const verifyInit = fetchFn.mock.calls[1][1];
    expect(JSON.parse(String(verifyInit?.body))).toEqual({
      wallet_address: ADDRESS,
      nonce: "a".repeat(48),
      signature: "deadbeef".repeat(16),
      network_passphrase: TESTNET_NETWORK_PASSPHRASE,
    });
    expect(verifyToken).toHaveBeenCalledWith("header.payload.sig", ADDRESS);
  });

  it("aborts if network switches away from Testnet during signing and never calls /verify", async () => {
    const adapter = fakeAdapter({
      readSnapshot: vi
        .fn()
        .mockResolvedValueOnce({
          allowed: true,
          address: ADDRESS,
          network: testnet,
        })
        .mockResolvedValueOnce({
          allowed: true,
          address: ADDRESS,
          network: {
            network: "PUBLIC",
            networkPassphrase: PUBLIC_PASSPHRASE,
            isTestnet: false,
            label: "Public (Mainnet)",
          },
        }),
    });
    const fetchFn = vi
      .fn<FetchLike>()
      .mockResolvedValueOnce(jsonResponse(201, validChallengeResponse()));

    await expect(
      verifyWalletSessionFlow({
        adapter,
        expectedAddress: ADDRESS,
        fetchFn,
        verifyToken: vi.fn(),
      }),
    ).rejects.toMatchObject({ code: "wrong_network" });
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("aborts if account changes during signing and never calls /verify", async () => {
    const adapter = fakeAdapter({
      readSnapshot: vi
        .fn()
        .mockResolvedValueOnce({
          allowed: true,
          address: ADDRESS,
          network: testnet,
        })
        .mockResolvedValueOnce({
          allowed: true,
          address: OTHER,
          network: testnet,
        }),
    });
    const fetchFn = vi
      .fn<FetchLike>()
      .mockResolvedValueOnce(jsonResponse(201, validChallengeResponse()));

    await expect(
      verifyWalletSessionFlow({
        adapter,
        expectedAddress: ADDRESS,
        fetchFn,
      }),
    ).rejects.toMatchObject({ code: "account_mismatch" });
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("propagates user cancellation without calling verify", async () => {
    const adapter = fakeAdapter({
      signMessage: vi
        .fn()
        .mockRejectedValue(
          Object.assign(new Error("User declined access"), { code: -4 }),
        ),
    });
    const fetchFn = vi
      .fn<FetchLike>()
      .mockResolvedValueOnce(jsonResponse(201, validChallengeResponse()));

    await expect(
      verifyWalletSessionFlow({
        adapter,
        expectedAddress: ADDRESS,
        fetchFn,
      }),
    ).rejects.toMatchObject({ code: "user_rejected" });
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("maps server replay, expiry, and wrong network errors and rejects malformed challenges", async () => {
    const replayFetch: FetchLike = vi
      .fn<FetchLike>()
      .mockResolvedValueOnce(jsonResponse(201, validChallengeResponse()))
      .mockResolvedValueOnce(
        jsonResponse(409, {
          error: { code: "challenge_already_used", message: "already used" },
        }),
      );
    await expect(
      verifyWalletSessionFlow({
        adapter: fakeAdapter(),
        expectedAddress: ADDRESS,
        fetchFn: replayFetch,
      }),
    ).rejects.toMatchObject({ code: "replay" });

    const wrongNetFetch: FetchLike = vi
      .fn<FetchLike>()
      .mockResolvedValueOnce(jsonResponse(201, validChallengeResponse()))
      .mockResolvedValueOnce(
        jsonResponse(403, {
          error: { code: "wrong_network", message: "testnet only" },
        }),
      );
    await expect(
      verifyWalletSessionFlow({
        adapter: fakeAdapter(),
        expectedAddress: ADDRESS,
        fetchFn: wrongNetFetch,
      }),
    ).rejects.toMatchObject({ code: "wrong_network" });

    const badChallengeFetch: FetchLike = vi
      .fn<FetchLike>()
      .mockResolvedValueOnce(
        jsonResponse(201, {
          challenge: {
            ...validChallengeResponse().challenge,
            wallet_address: OTHER,
          },
        }),
      );
    const badAdapter = fakeAdapter();
    await expect(
      verifyWalletSessionFlow({
        adapter: badAdapter,
        expectedAddress: ADDRESS,
        fetchFn: badChallengeFetch,
      }),
    ).rejects.toMatchObject({ code: "challenge_invalid" });
    expect(badAdapter.signMessage).not.toHaveBeenCalled();
  });
});

describe("signTransactionFlow", () => {
  it("requires Testnet and matching address before signing XDR", async () => {
    const publicAdapter = fakeAdapter({
      readSnapshot: vi.fn().mockResolvedValue({
        allowed: true,
        address: ADDRESS,
        network: {
          network: "PUBLIC",
          networkPassphrase: PUBLIC_PASSPHRASE,
          isTestnet: false,
          label: "Public",
        },
      }),
    });
    await expect(
      signTransactionFlow({
        adapter: publicAdapter,
        xdr: "XDR",
        address: ADDRESS,
      }),
    ).rejects.toMatchObject({ code: "wrong_network" });
    expect(publicAdapter.signTransaction).not.toHaveBeenCalled();

    const mismatchAdapter = fakeAdapter({
      readSnapshot: vi.fn().mockResolvedValue({
        allowed: true,
        address: OTHER,
        network: testnet,
      }),
    });
    await expect(
      signTransactionFlow({
        adapter: mismatchAdapter,
        xdr: "XDR",
        address: ADDRESS,
      }),
    ).rejects.toMatchObject({ code: "account_mismatch" });
    expect(mismatchAdapter.signTransaction).not.toHaveBeenCalled();

    const okAdapter = fakeAdapter();
    const res = await signTransactionFlow({
      adapter: okAdapter,
      xdr: "XDR",
      address: ADDRESS,
    });
    expect(res.signedTxXdr).toBe("AAAA-signed-xdr");
    expect(okAdapter.signTransaction).toHaveBeenCalledWith({
      xdr: "XDR",
      address: ADDRESS,
      networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
    });
  });
});

const sdkMocks = vi.hoisted(() => ({
  isConnected: vi.fn(),
  isAllowed: vi.fn(),
  requestAccess: vi.fn(),
  getAddress: vi.fn(),
  getNetwork: vi.fn(),
  getNetworkDetails: vi.fn(),
  signMessage: vi.fn(),
  signTransaction: vi.fn(),
  disconnect: vi.fn(),
  WatchWalletChanges: vi.fn(function (this: { watch: unknown; stop: unknown }) {
    this.watch = vi.fn().mockReturnValue({});
    this.stop = vi.fn();
  }),
}));

vi.mock("@stellar/varial-sdk", () => sdkMocks);

describe("createFreighterWalletAdapter with mocked SDK module (unit test only)", () => {
  beforeEach(() => {
    vi.stubGlobal("window", {});
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("detects absence of Freighter extension from isConnected without throwing", async () => {
    sdkMocks.isConnected.mockResolvedValue({
      isConnected: false,
      error: { code: -1, message: "No extension found" },
    });
    const { createFreighterWalletAdapter } =
      await import("../lib/wallet/freighter");
    const adapter = createFreighterWalletAdapter();
    expect(await adapter.detect()).toBe(false);

    const snapshot = await adapter.readSnapshot.call(adapter).catch(() => null);
    expect(snapshot).not.toBeNull();
  });

  it("returns isConnected true for detect and snapshot for allowed account", async () => {
    sdkMocks.isConnected.mockResolvedValue({ isConnected: true });
    sdkMocks.isAllowed.mockResolvedValue({ isAllowed: true });
    sdkMocks.getAddress.mockResolvedValue({ address: ADDRESS });
    sdkMocks.getNetworkDetails.mockResolvedValue({
      network: "TESTNET",
      networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
      networkUrl: "https://soroban-testnet.stellar.org",
    });

    const { createFreighterWalletAdapter } =
      await import("../lib/wallet/freighter");
    const adapter = createFreighterWalletAdapter();
    expect(await adapter.detect()).toBe(true);
    const snap = await adapter.readSnapshot();
    expect(snap).toMatchObject({
      allowed: true,
      address: ADDRESS,
      network: { isTestnet: true },
    });
  });

  it("blocks signTransaction when live network or account diverges before popup", async () => {
    sdkMocks.getNetwork.mockResolvedValueOnce({
      network: "PUBLIC",
      networkPassphrase: PUBLIC_PASSPHRASE,
    });
    sdkMocks.signTransaction.mockClear();
    const { createFreighterWalletAdapter } =
      await import("../lib/wallet/freighter");
    const adapter = createFreighterWalletAdapter();

    await expect(
      adapter.signTransaction({
        xdr: "AAAA",
        address: ADDRESS,
        networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
      }),
    ).rejects.toMatchObject({ code: "wrong_network" });
    expect(sdkMocks.signTransaction).not.toHaveBeenCalled();

    sdkMocks.getNetwork.mockResolvedValueOnce({
      network: "TESTNET",
      networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
    });
    sdkMocks.getAddress.mockResolvedValueOnce({ address: OTHER });
    await expect(
      adapter.signTransaction({
        xdr: "AAAA",
        address: ADDRESS,
        networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
      }),
    ).rejects.toMatchObject({ code: "account_mismatch" });
    expect(sdkMocks.signTransaction).not.toHaveBeenCalled();

    await expect(
      adapter.signTransaction({
        xdr: "AAAA",
        address: ADDRESS,
        networkPassphrase: PUBLIC_PASSPHRASE,
      }),
    ).rejects.toMatchObject({ code: "wrong_network" });
  });

  it("signs transaction on Testnet with matching account and maps signer errors", async () => {
    sdkMocks.getNetwork.mockResolvedValueOnce({
      network: "TESTNET",
      networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
    });
    sdkMocks.getAddress.mockResolvedValueOnce({ address: ADDRESS });
    sdkMocks.signTransaction.mockResolvedValueOnce({
      signedTxXdr: "SIGNED_XDR",
      signerAddress: ADDRESS,
    });
    const { createFreighterWalletAdapter } =
      await import("../lib/wallet/freighter");
    const adapter = createFreighterWalletAdapter();

    const result = await adapter.signTransaction({
      xdr: "AAAA",
      address: ADDRESS,
      networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
    });
    expect(result).toEqual({
      signedTxXdr: "SIGNED_XDR",
      signerAddress: ADDRESS,
    });
    expect(sdkMocks.signTransaction).toHaveBeenCalledWith("AAAA", {
      address: ADDRESS,
      networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
    });

    sdkMocks.signMessage.mockResolvedValueOnce({
      signedMessage: Uint8Array.from({ length: 64 }, () => 1),
      signerAddress: ADDRESS,
    });
    const signed = await adapter.signMessage({
      message: "hello",
      address: ADDRESS,
      networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
    });
    expect(signed.signedMessage).toBe("01".repeat(64));

    sdkMocks.signMessage.mockResolvedValueOnce({
      signedMessage: "",
      signerAddress: OTHER,
    });
    await expect(
      adapter.signMessage({
        message: "hello",
        address: ADDRESS,
        networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
      }),
    ).rejects.toMatchObject({ code: "account_mismatch" });
  });

  it("disconnect returns honest confirmation boolean and never throws on legacy timeout", async () => {
    sdkMocks.disconnect.mockResolvedValueOnce({});
    sdkMocks.disconnect.mockResolvedValueOnce({
      error: { code: -1, message: "Request timed out" },
    });
    const { createFreighterWalletAdapter } =
      await import("../lib/wallet/freighter");
    const adapter = createFreighterWalletAdapter();
    expect(await adapter.disconnect()).toEqual({
      walletDisconnectConfirmed: true,
    });
    expect(await adapter.disconnect()).toEqual({
      walletDisconnectConfirmed: false,
    });
  });
});
