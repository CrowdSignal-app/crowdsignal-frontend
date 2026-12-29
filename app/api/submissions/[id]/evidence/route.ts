import { jsonNoStore } from "@/lib/funding/server/http";
import {
  authenticateWalletRequest,
  submissionErrorResponse,
} from "@/lib/submissions/server/http";
import { fetchRlsSubmissionEvidence } from "@/lib/submissions/server/store";
import { isUuid } from "@/lib/ids";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const { id } = await context.params;
    if (!isUuid(id)) {
      return jsonNoStore(
        {
          error: { code: "invalid_request", message: "Invalid submission ID." },
        },
        400,
      );
    }
    const auth = await authenticateWalletRequest(request);
    if (auth instanceof Response) return auth;
    const evidence = await fetchRlsSubmissionEvidence(auth.token, id);
    return jsonNoStore({ evidence }, 200);
  } catch (err) {
    return submissionErrorResponse(err);
  }
}
