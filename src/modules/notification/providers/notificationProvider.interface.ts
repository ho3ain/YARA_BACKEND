import { Notification } from '../../../entities/notification/notification.entity';

/**
 * Canonical provider outcome (NOT-006).
 *
 * Providers MUST return one of these statuses. The Dispatcher maps
 * the provider outcome to the canonical Notification status.
 *
 *   ACCEPTED  — provider received the request and accepted it for
 *               processing. Delivery is not (yet) confirmed.
 *   DELIVERED — provider has confirmed recipient delivery
 *               (e.g. webhook/callback, or provider API explicitly
 *               returns delivery status).
 *   REJECTED  — provider refused the request (bad request, invalid
 *               recipient, etc.). Should not be retried without
 *               remediation.
 *   FAILED    — provider call errored or timed out. Retryable per
 *               retry policy.
 *   UNKNOWN   — provider outcome could not be determined.
 *               Never treat as accepted; investigate before any retry.
 */
export type ProviderResultStatus =
  'ACCEPTED' | 'DELIVERED' | 'REJECTED' | 'FAILED' | 'UNKNOWN';

export interface ProviderResult {
  status: ProviderResultStatus;

  /**
   * Optional provider-specific message ID / request ID / correlation
   * token. Never store secrets here.
   */
  provider_message_id?: string;

  /**
   * Optional provider response metadata for audit/debugging.
   * Never store secrets here.
   */
  metadata?: Record<string, unknown>;

  /**
   * Error description when status is REJECTED or FAILED.
   */
  error_message?: string;

  /**
   * Optional structured error code from the provider.
   */
  error_code?: string;
}

/**
 * Notification provider adapter contract.
 *
 * Implementations MUST NOT throw for "expected" outcomes like
 * REJECTED; they return a ProviderResult. They MAY throw for
 * truly exceptional conditions (network down, configuration error);
 * the Dispatcher treats those as FAILED + retry.
 */
export interface NotificationProvider {
  /** Stable provider name used in NotificationAttempt.provider. */
  getName(): string;

  /**
   * Send the notification.
   *
   * MUST return a canonical ProviderResult. MUST NOT mutate the
   * Notification entity.
   */
  send(notification: Notification): Promise<ProviderResult>;

  /**
   * Indicates whether the provider supports delivery confirmation.
   * If `false`, PROVIDER_ACCEPTED is the terminal status and
   * DELIVERED is only reachable via webhook/callback.
   */
  supportsDeliveryConfirmation(): boolean;
}
