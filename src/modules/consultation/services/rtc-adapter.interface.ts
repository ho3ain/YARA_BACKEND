import { hmacSign, hmacVerify } from './hmac-signing';

/**
 * Phase 5 — RTC Provider Abstraction (§10.4).
 *
 * Extensible interface for future RTC provider integration.
 * The default implementation is a no-op adapter that clearly reports
 * "not configured" — no fake success, no real media.
 *
 * Future real RTC providers (WebRTC, Twilio, Agora, etc.) implement
 * this interface without domain redesign.
 */
export interface RtcAdapter {
  /** Adapter name (e.g., 'noop', 'webrtc', 'twilio') */
  readonly name: string;

  /** Whether this adapter is configured and can create real calls */
  readonly isConfigured: boolean;

  /**
   * Create a call session with the RTC provider.
   * Returns provider-specific session data.
   */
  createCall(_input: {
    callId: string;
    callType: 'AUDIO' | 'VIDEO';
    participants: string[];
  }): Promise<{ providerSessionId: string; token: string }>;

  /**
   * End a call session with the RTC provider.
   */
  endCall(_input: { providerSessionId: string }): Promise<void>;

  /**
   * Generate a short-lived access token for a participant.
   * Token is scoped to the session and participant.
   */
  generateToken(_input: {
    providerSessionId: string;
    participantUserId: string;
    expiresInSeconds: number;
  }): Promise<{ token: string; expiresAt: Date }>;
}

/**
 * No-op RTC adapter — clearly reports "not configured".
 * Used until a real RTC provider is selected and configured.
 */
export class NoopRtcAdapter implements RtcAdapter {
  readonly name = 'noop';
  readonly isConfigured = false;

  createCall(_input: {
    callId: string;
    callType: 'AUDIO' | 'VIDEO';
    participants: string[];
  }): Promise<{ providerSessionId: string; token: string }> {
    void _input;
    throw new Error('RTC_NOT_CONFIGURED: No RTC provider configured');
  }

  endCall(_input: { providerSessionId: string }): Promise<void> {
    void _input;
    throw new Error('RTC_NOT_CONFIGURED: No RTC provider configured');
  }

  generateToken(_input: {
    providerSessionId: string;
    participantUserId: string;
    expiresInSeconds: number;
  }): Promise<{ token: string; expiresAt: Date }> {
    void _input;
    throw new Error('RTC_NOT_CONFIGURED: No RTC provider configured');
  }
}

/**
 * Token service for call sessions (§10.3).
 * Generates short-lived, session-scoped, HMAC-signed tokens.
 * In production, this would integrate with the RTC provider.
 */
export class CallTokenService {
  /**
   * Generate a short-lived call token.
   * Token is scoped to the call session and participant and is
   * HMAC-SHA256 signed with a server-side secret — it cannot be forged
   * by clients.
   */
  generateCallToken(input: {
    callId: string;
    participantUserId: string;
    expiresInSeconds?: number;
  }): { token: string; expiresAt: Date } {
    const expiresIn = input.expiresInSeconds ?? 300; // 5 minutes default
    const expiresAt = new Date(Date.now() + expiresIn * 1000);

    const payload = {
      call_id: input.callId,
      participant: input.participantUserId,
      exp: Math.floor(expiresAt.getTime() / 1000),
      iat: Math.floor(Date.now() / 1000),
    };

    const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const signature = hmacSign(encoded);
    const token = `${encoded}.${signature}`;
    return { token, expiresAt };
  }

  /**
   * Validate a call token: signature, scope, and expiry.
   */
  validateCallToken(
    token: string,
    callId: string,
    participantUserId: string,
  ): boolean {
    try {
      const parts = token.split('.');
      if (parts.length !== 2) return false;
      const [encoded, signature] = parts;
      if (!hmacVerify(encoded, signature)) return false;
      const payload = JSON.parse(
        Buffer.from(encoded, 'base64url').toString('utf-8'),
      ) as { call_id: string; participant: string; exp: number };
      if (payload.call_id !== callId) return false;
      if (payload.participant !== participantUserId) return false;
      if (payload.exp < Math.floor(Date.now() / 1000)) return false;
      return true;
    } catch {
      return false;
    }
  }
}
