import {
  Inject,
  Injectable,
  OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { StructuredLogService } from './structured-log.service';
import {
  PAYMENT_GATEWAY,
  type PaymentGatewayAdapter,
  type GatewayCallbackInput,
} from './payment-gateway.adapter';

const NON_PRODUCTION_ADAPTERS = ['unconfigured', 'test-gateway'];

export interface GatewayReadiness {
  configured: boolean;
  adapter: string;
  callbackVerificationCapable: boolean;
  reason: string;
}

/**
 * Vendor-independent startup diagnostics. No PSP is selected and no credential
 * is read here. In production an unconfigured/test adapter blocks boot instead
 * of silently presenting a fake payment integration.
 */
@Injectable()
export class PaymentGatewayReadinessService implements OnModuleInit {
  constructor(
    @Inject(PAYMENT_GATEWAY) private readonly gateway: PaymentGatewayAdapter,
    private readonly config: ConfigService,
    private readonly logs: StructuredLogService,
  ) {}

  inspect(): GatewayReadiness {
    const adapter = this.gateway.name;
    const callbackVerificationCapable =
      typeof this.gateway.verifyCallback === 'function';
    const configured =
      !NON_PRODUCTION_ADAPTERS.includes(adapter) && callbackVerificationCapable;
    const reason = configured
      ? 'configured'
      : !callbackVerificationCapable
        ? 'CALLBACK_VERIFICATION_MISSING'
        : 'PAYMENT_GATEWAY_NOT_CONFIGURED';
    return { configured, adapter, callbackVerificationCapable, reason };
  }

  onModuleInit(): void {
    const status = this.inspect();
    this.logs.log({
      event: 'payment_gateway.startup',
      worker: 'bootstrap',
      adapter: status.adapter,
      configured: status.configured,
      reason: status.reason,
      // BOOT-PSP-001: an unconfigured gateway is the CURRENT, INTENTIONAL
      // fail-closed state (PSP provider + signed callback are open owner
      // decisions). It is not a startup failure and no payment is simulated.
      expected_fail_closed: !status.configured,
      owner_decision_key: status.configured ? null : 'psp_provider',
    });
    if (
      this.config.get<string>('NODE_ENV') === 'production' &&
      !status.configured
    ) {
      throw new ServiceUnavailableException(
        'PAYMENT_GATEWAY_PRODUCTION_NOT_CONFIGURED: real provider, credentials and signed callback verification are required',
      );
    }
  }

  assertProductionConfigured(): void {
    if (
      this.config.get<string>('NODE_ENV') === 'production' &&
      !this.inspect().configured
    ) {
      throw new ServiceUnavailableException('PAYMENT_GATEWAY_NOT_CONFIGURED');
    }
  }

  /** Contract documentation helper; no secret or vendor-specific value. */
  callbackContractKeys(): ReadonlyArray<keyof GatewayCallbackInput> {
    return [
      'paymentReference',
      'authority',
      'signature',
      'expectedAmountMinor',
      'expectedCurrency',
      'gatewayTimestamp',
    ];
  }
}
