import { NextResponse, type NextRequest } from "next/server";
import { isDemoRequestId, isUuid } from "./lib/ids";

function rewriteToNotFound(request: NextRequest): NextResponse {
  return NextResponse.rewrite(new URL("/__crowdsignal-404", request.url), {
    status: 404,
  });
}

async function livePublicRequestExists(id: string): Promise<boolean | null> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();
  if (!url || !anonKey) return false;

  try {
    const params = new URLSearchParams({
      id: `eq.${id}`,
      status: "in.(OPEN,EXPIRED,PAID,REFUNDED)",
      select: "id",
      limit: "1",
    });
    const response = await fetch(`${url}/rest/v1/requests?${params}`, {
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${anonKey}`,
      },
      cache: "no-store",
      signal: AbortSignal.timeout(4000),
    });
    if (!response.ok) return null;
    const body: unknown = await response.json();
    return Array.isArray(body) && body.length > 0;
  } catch {
    return null;
  }
}

export async function proxy(request: NextRequest) {
  const parts = request.nextUrl.pathname.split("/").filter(Boolean);
  let id = parts[1] ?? "";
  try {
    id = decodeURIComponent(id);
  } catch {
    return rewriteToNotFound(request);
  }
  const isDetailPath = parts[0] === "requests" && parts.length === 2;
  const isEvidencePath =
    parts[0] === "requests" &&
    parts.length === 3 &&
    (parts[2] === "submit" || parts[2] === "review");
  const isReceiptPath = parts[0] === "receipts" && parts.length === 2;

  if (isDetailPath && id === "new") {
    return NextResponse.next();
  }

  if (isDemoRequestId(id)) {
    return NextResponse.next();
  }

  if ((isDetailPath || isEvidencePath || isReceiptPath) && isUuid(id)) {
    const exists = await livePublicRequestExists(id);
    if (exists === true || exists === null) {
      return NextResponse.next();
    }
  }

  return rewriteToNotFound(request);
}

export const config = {
  matcher: [
    "/requests/:id",
    "/requests/:id/submit",
    "/requests/:id/review",
    "/receipts/:id",
  ],
};
