import { createSorobanEscrowGateway } from "@/lib/funding/server/chain";
import { jsonNoStore } from "@/lib/funding/server/http";
import {
  readAuthenticatedSettlementRequest,
  settlementErrorResponse,
} from "@/lib/settlement/server/http";
import { prepareSettlement, syncSettlement } from "@/lib/settlement/server/service";
import { createSupabaseSettlementStore } from "@/lib/settlement/server/store";

export async function POST(request: Request): Promise<Response> {
  try {
    const auth = await readAuthenticatedSettlementRequest(request);
    if (auth instanceof Response) return auth;
    const result = await prepareSettlement(
      {
        store: createSupabaseSettlementStore(),
        chain: createSorobanEscrowGateway(),
        contractId: auth.contractId,
      },
      { walletAddress: auth.walletAddress, body: auth.body },
    );
    return jsonNoStore(result, 200);
  } catch (err) {
    return settlementErrorResponse(err);
  }
}
