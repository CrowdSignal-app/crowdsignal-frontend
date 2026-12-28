import "server-only";

import jwt, { type JwtPayload } from "jsonwebtoken";
import {
  SESSION_TTL_SECONDS,
  WALLET_JWT_AUDIENCE,
  WALLET_JWT_ISSUER,
} from "../constants";
import { isValidWalletAddress } from "./challenge";

export interface WalletSessionClaims {
  sub: string;
  role: "authenticated";
  wallet_address: string;
  iss?: string;
  aud?: string | string[];
  iat?: number;
  exp?: number;
}

export interface SignSessionOptions {
  jwtSecret: string;
  issuer?: string;
  audience?: string;
  expiresInSeconds?: number;
}

export function signWalletSession(
  walletAddress: string,
  options: SignSessionOptions,
): { token: string; expiresAt: string } {
  if (!isValidWalletAddress(walletAddress)) {
    throw new Error("invalid wallet address");
  }
  if (!options.jwtSecret || options.jwtSecret.length < 32) {
    throw new Error("JWT secret must be at least 32 bytes");
  }
  const ttl = options.expiresInSeconds ?? SESSION_TTL_SECONDS;
  if (!Number.isInteger(ttl) || ttl <= 0 || ttl > SESSION_TTL_SECONDS) {
    throw new Error("invalid session TTL");
  }

  const token = jwt.sign(
    { role: "authenticated", wallet_address: walletAddress },
    options.jwtSecret,
    {
      algorithm: "HS256",
      subject: walletAddress,
      issuer: options.issuer ?? WALLET_JWT_ISSUER,
      audience: options.audience ?? WALLET_JWT_AUDIENCE,
      expiresIn: ttl,
    },
  );
  const decoded = jwt.decode(token) as JwtPayload | null;
  if (!decoded || typeof decoded.exp !== "number") {
    throw new Error("signed token is missing exp claim");
  }
  return {
    token,
    expiresAt: new Date(decoded.exp * 1000).toISOString(),
  };
}

export function verifyWalletSession(
  token: string,
  options: { jwtSecret: string; issuer?: string; audience?: string },
): WalletSessionClaims | null {
  if (!options.jwtSecret || !token) return null;
  try {
    const payload = jwt.verify(token, options.jwtSecret, {
      algorithms: ["HS256"],
      issuer: options.issuer ?? WALLET_JWT_ISSUER,
      audience: options.audience ?? WALLET_JWT_AUDIENCE,
    });
    if (typeof payload === "string") return null;
    const claims = payload as JwtPayload;
    if (claims.sub !== claims.wallet_address) return null;
    if (claims.role !== "authenticated") return null;
    if (!isValidWalletAddress(claims.wallet_address)) return null;
    return claims as WalletSessionClaims;
  } catch {
    return null;
  }
}
