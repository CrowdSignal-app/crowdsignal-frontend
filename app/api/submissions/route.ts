import {
  readSubmissionMultipartRequest,
  submissionErrorResponse,
} from "@/lib/submissions/server/http";
import { jsonNoStore } from "@/lib/funding/server/http";
import { createSubmissionStore } from "@/lib/submissions/server/store";
import { createSubmission } from "@/lib/submissions/service";
import { parseSubmissionFormFields } from "@/lib/submissions/shared";

export async function POST(request: Request): Promise<Response> {
  try {
    const auth = await readSubmissionMultipartRequest(request);
    if (auth instanceof Response) return auth;

    const fields = parseSubmissionFormFields(auth.form);
    if (!fields.ok) {
      return jsonNoStore(
        { error: { code: fields.code, message: fields.message } },
        400,
      );
    }

    const photo =
      auth.photo && auth.photo.size > 0
        ? {
            file: auth.photo,
            bytes: new Uint8Array(await auth.photo.arrayBuffer()),
          }
        : null;

    const result = await createSubmission(createSubmissionStore(auth.token), {
      walletAddress: auth.walletAddress,
      fields: fields.value,
      photo,
    });
    return jsonNoStore(result, 201);
  } catch (err) {
    return submissionErrorResponse(err);
  }
}
