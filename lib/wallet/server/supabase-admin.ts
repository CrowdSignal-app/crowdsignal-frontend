import "server-only";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { WalletError } from "../errors";

export type WalletAuthChallengeRow = {
  id: string;
  wallet_address: string;
  nonce: string;
  message: string;
  expires_at: string;
  consumed_at: string | null;
  created_at: string;
};

type WalletAuthDatabase = {
  public: {
    Tables: {
      wallet_auth_challenges: {
        Row: WalletAuthChallengeRow;
        Insert: Pick<
          WalletAuthChallengeRow,
          "wallet_address" | "nonce" | "message" | "expires_at"
        > &
          Partial<Pick<WalletAuthChallengeRow, "consumed_at">>;
        Update: Partial<Pick<WalletAuthChallengeRow, "consumed_at">>;
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    Functions: Record<string, never>;
  };
};

export type WalletAuthAdminClient = SupabaseClient<WalletAuthDatabase>;

export interface ServerWalletSecrets {
  supabaseUrl: string;
  serviceRoleKey: string;
  jwtSecret: string;
}

export function getServerWalletSecrets(): ServerWalletSecrets {
  const supabaseUrl =
    process.env.SUPABASE_URL?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ||
    "";
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || "";
  const jwtSecret = process.env.SUPABASE_JWT_SECRET?.trim() || "";

  if (!supabaseUrl || !serviceRoleKey || jwtSecret.length < 32) {
    throw new WalletError(
      "server_misconfigured",
      "Server wallet auth env vars are missing. Set SUPABASE_URL (or NEXT_PUBLIC_SUPABASE_URL), SUPABASE_SERVICE_ROLE_KEY, and SUPABASE_JWT_SECRET on the server.",
    );
  }

  return { supabaseUrl, serviceRoleKey, jwtSecret };
}

export function createWalletAuthAdminClient(
  secrets: Pick<
    ServerWalletSecrets,
    "supabaseUrl" | "serviceRoleKey"
  > = getServerWalletSecrets(),
): WalletAuthAdminClient {
  return createClient<WalletAuthDatabase>(
    secrets.supabaseUrl,
    secrets.serviceRoleKey,
    {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    },
  );
}
