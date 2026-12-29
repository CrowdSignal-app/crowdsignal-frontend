import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { proxy } from "../proxy";

const UUID = "11111111-1111-4111-8111-111111111111";
const ANON_KEY = "test-public-anon-key";

function req(pathname: string) {
  return new NextRequest(`http://localhost:3000${pathname}`);
}

function isNext(res: { status: number; headers: Headers }) {
  return res.status === 200 && res.headers.get("x-middleware-next") === "1";
}

function isNotFoundRewrite(res: { status: number; headers: Headers }) {
  const rewrite = res.headers.get("x-middleware-rewrite");
  return (
    res.status === 404 &&
    typeof rewrite === "string" &&
    new URL(rewrite).pathname === "/__crowdsignal-404"
  );
}

describe("proxy 404 and pass-through rules", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54421");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", ANON_KEY);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("allows the static /requests/new page without touching Supabase", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    expect(isNext(await proxy(req("/requests/new")))).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("allows all demo fixture IDs on detail, submit, review, and receipt routes", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const ids = [
      "demo-hazratganj-shop",
      "demo-gomti-road",
      "demo-counter-hours",
      "demo-aminabad-stock",
    ];
    for (const id of ids) {
      for (const suffix of ["", "/submit", "/review"]) {
        expect(isNext(await proxy(req(`/requests/${id}${suffix}`)))).toBe(true);
      }
      expect(isNext(await proxy(req(`/receipts/${id}`)))).toBe(true);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("rewrites unknown non-UUID IDs and non-demo receipt routes to 404", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    for (const path of [
      "/requests/unknown",
      "/requests/new/submit",
      "/requests/new/review",
      `/requests/%E0%A4%A`,
    ]) {
      expect(isNotFoundRewrite(await proxy(req(path)))).toBe(true);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("checks public RLS-visible existence for live UUID detail and receipt URLs", async () => {
    const fetchSpy = vi.fn(async () => {
      return new Response(JSON.stringify([]), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchSpy);

    expect(isNotFoundRewrite(await proxy(req(`/requests/${UUID}`)))).toBe(true);
    expect(isNotFoundRewrite(await proxy(req(`/receipts/${UUID}`)))).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const [url, init] = fetchSpy.mock.calls[0] as unknown as [
      string,
      { headers: Record<string, string> },
    ];
    expect(url).toContain(`id=eq.${UUID}`);
    expect(init.headers.apikey).toBe(ANON_KEY);
    expect(init.headers.Authorization).toBe(`Bearer ${ANON_KEY}`);
  });

  it("passes through live UUID detail, submit, and review when a public row exists", async () => {
    const fetchSpy = vi.fn(
      async () => new Response(JSON.stringify([{ id: UUID }]), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchSpy);
    for (const path of [
      `/requests/${UUID}`,
      `/requests/${UUID}/submit`,
      `/requests/${UUID}/review`,
      `/receipts/${UUID}`,
    ]) {
      expect(isNext(await proxy(req(path)))).toBe(true);
    }
    expect(fetchSpy).toHaveBeenCalledTimes(4);
  });

  it("rewrites live UUID submit and review to 404 when no public row exists", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify([]), { status: 200 })),
    );
    expect(
      isNotFoundRewrite(await proxy(req(`/requests/${UUID}/submit`))),
    ).toBe(true);
    expect(
      isNotFoundRewrite(await proxy(req(`/requests/${UUID}/review`))),
    ).toBe(true);
  });

  it("lets page render an honest error state (not fake 404) on transient Supabase failure", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("network down");
      }),
    );
    expect(isNext(await proxy(req(`/requests/${UUID}`)))).toBe(true);

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("oops", { status: 503 })),
    );
    expect(isNext(await proxy(req(`/requests/${UUID}`)))).toBe(true);
  });
});
