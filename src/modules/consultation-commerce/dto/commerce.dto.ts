import {
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Min,
  MinLength,
} from 'class-validator';

import {
  COMMERCE_POLICY_KEYS,
  PAYMENT_METHODS,
  SERVICE_TYPE_KEYS,
} from '../constants';

export class CreateOrderDto {
  @IsUUID()
  caseId: string;

  @IsIn(PAYMENT_METHODS)
  method: (typeof PAYMENT_METHODS)[number];

  @IsIn(SERVICE_TYPE_KEYS)
  serviceTypeKey: (typeof SERVICE_TYPE_KEYS)[number];

  @IsString()
  @MinLength(8)
  idempotencyKey: string;
}

export class TopUpDto {
  @IsInt()
  @Min(1)
  amountMinor: number;

  @IsString()
  @MinLength(8)
  paymentReference: string;

  @IsOptional()
  @IsString()
  authority: string | null;

  @IsOptional()
  @IsString()
  signature: string | null;

  @IsOptional()
  @IsString()
  gatewayTimestamp: string | null;

  @IsString()
  @MinLength(8)
  idempotencyKey: string;
}

export class PolicyChangeDto {
  @IsIn(COMMERCE_POLICY_KEYS)
  key: (typeof COMMERCE_POLICY_KEYS)[number];

  @IsObject()
  patch: Record<string, unknown>;

  @IsString()
  @MinLength(3)
  reason: string;
}

export class ReconfirmDto {
  @IsIn(COMMERCE_POLICY_KEYS)
  key: (typeof COMMERCE_POLICY_KEYS)[number];

  @IsInt()
  @Min(1)
  version: number;

  @IsString()
  @MinLength(3)
  reason: string;
}

export class PlanDto {
  @IsString()
  @MinLength(2)
  key: string;

  @IsInt()
  @Min(1)
  quotaPerPeriod: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  priceMinor: number | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  durationDays: number | null;

  @IsString()
  @MinLength(3)
  reason: string;
}

export class ActivatePlanDto {
  @IsString()
  @MinLength(2)
  key: string;

  @IsString()
  @MinLength(3)
  reason: string;
}

export class TrialAllocationDto {
  @IsUUID()
  userId: string;

  @IsInt()
  @Min(1)
  count: number;

  @IsString()
  @MinLength(3)
  reason: string;

  @IsString()
  @MinLength(8)
  idempotencyKey: string;
}

export class RefundDto {
  @IsOptional()
  @IsUUID()
  orderId: string | null;

  @IsUUID()
  caseId: string;

  @IsString()
  @MinLength(3)
  reason: string;

  @IsOptional()
  @IsBoolean()
  automatic: boolean;

  @IsString()
  @MinLength(8)
  idempotencyKey: string;
}

export class SettlementConfirmDto {
  @IsString()
  @MinLength(3)
  paymentReference: string;

  @IsString()
  @MinLength(3)
  reason: string;
}

export class IncidentDto {
  @IsString()
  @MinLength(2)
  domain: string;

  @IsIn(['critical', 'high', 'medium', 'low'])
  severity: 'critical' | 'high' | 'medium' | 'low';

  @IsString()
  @MinLength(2)
  impact: string;

  @IsString()
  @MinLength(2)
  owner: string;

  @IsOptional()
  @IsString()
  correlationType: string | null;

  @IsOptional()
  @IsUUID()
  correlationId: string | null;
}

export class ResolveIncidentDto {
  @IsString()
  @MinLength(3)
  rootCause: string;

  @IsObject()
  fixVerification: { verified: boolean; evidence: string; testName: string };
}

export class ViewerGrantDto {
  @IsUUID()
  caseId: string;

  @IsUUID()
  attachmentId: string;

  @IsString()
  @MinLength(3)
  mimeType: string;
}

export class SubscribeDto {
  @IsString()
  @MinLength(2)
  planKey: string;

  @IsString()
  @MinLength(8)
  orderId: string;
}

export class SyncPricingDto {
  @IsString()
  @MinLength(3)
  reason: string;
}
