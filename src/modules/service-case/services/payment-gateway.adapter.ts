import { Injectable, ServiceUnavailableException } from '@nestjs/common';

export const PAYMENT_GATEWAY = Symbol('PAYMENT_GATEWAY');

export interface GatewayInitiationInput {
  paymentReference: string;
  amountMinor: number;
  currency: string;
  caseId: string;
  ownerUserId: string;
}

export interface GatewayInitiationResult {
  authority: string;
  checkoutUrl: string | null;
}

export interface GatewayVerificationInput {
  paymentReference: string;
  authority: string | null;
  expectedAmountMinor: number;
  expectedCurrency: string;
}

export interface GatewayVerificationResult {
  status: 'verified' | 'failed' | 'pending';
  transactionReference: string | null;
  verifiedAmountMinor: number | null;
  verifiedCurrency: string | null;
  errorCode: string | null;
}

export interface GatewayRefundResult {
  status: 'succeeded' | 'failed' | 'pending';
  transactionReference: string | null;
  errorCode: string | null;
}

export interface GatewayCallbackInput {
  paymentReference: string;
  authority: string | null;
  signature: string | null;
  expectedAmountMinor: number;
  expectedCurrency: string;
  gatewayTimestamp: string | null;
}

export interface GatewayCallbackVerificationResult {
  valid: boolean;
  errorCode: string | null;
}

/**
 * Server-side payment adapter. A browser/frontend "success" is NEVER trusted:
 * the backend calls verify() against the provider and compares amount and
 * currency. The default adapter is FAIL-CLOSED until product/legal selects a
 * gateway and supplies real credentials. No simulated production success.
 */
export interface PaymentGatewayAdapter {
  readonly name: string;
  initiate(input: GatewayInitiationInput): Promise<GatewayInitiationResult>;
  verify(input: GatewayVerificationInput): Promise<GatewayVerificationResult>;
  verifyCallback(
    input: GatewayCallbackInput,
  ): Promise<GatewayCallbackVerificationResult>;
  refund(input: {
    paymentReference: string;
    transactionReference: string | null;
    amountMinor: number;
    currency: string;
    idempotencyKey: string;
  }): Promise<GatewayRefundResult>;
}

@Injectable()
export class UnconfiguredPaymentGateway implements PaymentGatewayAdapter {
  readonly name = 'unconfigured';

  private fail(): never {
    throw new ServiceUnavailableException(
      'PAYMENT_GATEWAY_NOT_CONFIGURED: real provider credentials and a signed server-side verification contract are required',
    );
  }

  initiate(input: GatewayInitiationInput): Promise<GatewayInitiationResult> {
    void input;
    return this.fail();
  }
  verify(input: GatewayVerificationInput): Promise<GatewayVerificationResult> {
    void input;
    return this.fail();
  }
  verifyCallback(
    input: GatewayCallbackInput,
  ): Promise<GatewayCallbackVerificationResult> {
    void input;
    return this.fail();
  }
  refund(input: {
    paymentReference: string;
    transactionReference: string | null;
    amountMinor: number;
    currency: string;
    idempotencyKey: string;
  }): Promise<GatewayRefundResult> {
    void input;
    return this.fail();
  }
}
