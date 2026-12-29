import { createSorobanEscrowGateway } from "@/lib/funding/server/chain";
import {
  fundingErrorResponse,
  jsonNoStore,
  readAuthenticatedFundingRequest,
} from "@/lib/funding/server/http";
import { prepareEscrowFunding } from "@/lib/funding/server/service";
import { createSupabaseEscrowFundingStore } from "@/lib/funding/server/store";

export async function POST(request: Request): Promise<Response> {
  try {
    const auth = await readAuthenticatedFundingRequest(request);
    if (auth instanceof Response) return auth;

    const result = await prepareEscrowFunding(
      {
        store: createSupabaseEscrowFundingStore(),
        chain: createSorobanEscrowGateway(),
        contractId: auth.contractId,
      },
      { walletAddress: auth.walletAddress, body: auth.body },
    );

    return jsonNoStore(result, 200);
  } catch (err) {
    return fundingErrorResponse(err);
  }
}
