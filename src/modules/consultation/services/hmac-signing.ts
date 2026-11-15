import { createHmac } from 'crypto';

/**
 * Phase 5 — HMAC signing helper for short-lived tokens and signed URLs.
 *
 * Call tokens and attachment download URLs must be unforgeable. A plain
 * hash of public values (ids, timestamps) is computable by anyone, so all
 * signatures use HMAC-SHA256 with a server-side secret.
 *
 * Secret source: CALL_TOKEN_SECRET, falling back to MEDICAL_DATA_KEY
 * (both are server-only environment variables). If neither is configured,
 * signing fails closed by throwing.
 */
export function getSigningSecret(): string {
  const secret = process.env.CALL_TOKEN_SECRET ?? process.env.MEDICAL_DATA_KEY;
  if (!secret) {
    throw new Error(
      'SIGNING_SECRET_NOT_CONFIGURED: CALL_TOKEN_SECRET or MEDICAL_DATA_KEY is required',
    );
  }
  return secret;
}

export function hmacSign(payload: string): string {
  return createHmac('sha256', getSigningSecret()).update(payload).digest('hex');
}

export function hmacVerify(payload: string, signature: string): boolean {
  const expected = hmacSign(payload);
  if (expected.length !== signature.length) {
    return false;
  }
  // Constant-time comparison to avoid timing attacks.
  let diff = 0;
  for (let i = 0; i < expected.length; i++) {
    diff |= expected.charCodeAt(i) ^ signature.charCodeAt(i);
  }
  return diff === 0;
}
