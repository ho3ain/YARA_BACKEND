import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

/** The roadmap's verification vocabulary — nothing beyond it exists. */
export const VERIFICATION_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'] as const;
export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];

/** The two professional kinds that carry a verification lifecycle. */
export const VERIFIABLE_ENTITY_TYPES = ['pharmacy', 'doctor'] as const;
export type VerifiableEntityType = (typeof VERIFIABLE_ENTITY_TYPES)[number];

export class VerificationQueueQueryDto {
  @ApiPropertyOptional({
    description: 'Filter by verification status (default PENDING — the queue)',
    enum: VERIFICATION_STATUSES,
  })
  @IsOptional()
  @IsIn(VERIFICATION_STATUSES as unknown as string[])
  status?: string;
}

export class VerificationDecisionDto {
  @ApiPropertyOptional({
    description: 'Decision reason. REQUIRED on reject; optional on approve.',
    maxLength: 500,
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}
