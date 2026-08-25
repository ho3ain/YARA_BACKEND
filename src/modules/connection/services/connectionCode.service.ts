import { Injectable } from '@nestjs/common';
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'crypto';

/**
 * ConnectionCodeService — Generate and validate codes & QR refs.
 *
 * Security model:
 *   - 6-digit code: cryptographically random (0-999999), zero-padded
 *   - QR ref: 16 random bytes encoded as base64url (~22 chars)
 *   - Both are stored ONLY as SHA-256 hashes in the database
 *   - Plaintext values are returned ONLY at creation time
 *   - Constant-time comparison is used to prevent timing attacks
 */
@Injectable()
export class ConnectionCodeService {
  /** Generate a 6-digit numeric connection code. */
  generateCode(): string {
    return randomInt(0, 1_000_000).toString().padStart(6, '0');
  }

  /** Generate an opaque QR reference (NOT derived from the code). */
  generateQrRef(): string {
    return randomBytes(16).toString('base64url');
  }

  /** SHA-256 hash a plaintext code or ref. */
  hash(plaintext: string): string {
    return createHash('sha256').update(plaintext).digest('hex');
  }

  /**
   * Constant-time comparison of a plaintext value against a stored hash.
   * Returns true on match, false on mismatch.
   * Defensive: handles null/undefined/non-string inputs gracefully.
   */
  verify(plaintext: string, storedHash: string): boolean {
    if (typeof storedHash !== 'string' || typeof plaintext !== 'string') {
      return false;
    }
    const candidate = this.hash(plaintext);
    if (candidate.length !== storedHash.length) {
      return false;
    }
    try {
      return timingSafeEqual(
        Buffer.from(candidate, 'hex'),
        Buffer.from(storedHash, 'hex'),
      );
    } catch {
      return false;
    }
  }
}
