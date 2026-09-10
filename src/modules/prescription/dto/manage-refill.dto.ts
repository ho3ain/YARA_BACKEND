import { ApiProperty } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';

/**
 * OPS-060 alignment: the OpenAPI contract has ALWAYS documented the reject
 * endpoint with a REQUIRED `reason`; the legacy `note` field remains accepted
 * as a deprecated alias so existing panel builds keep working. The service
 * resolves `reason ?? note` and rejects the request with 400
 * REFILL_REJECT_REASON_REQUIRED when neither is present.
 */
export class ManageRefillDto {
  @ApiProperty({
    description:
      'Reason for the management action (REQUIRED for reject — legacy alias `note` still accepted)',
    example: 'Out of stock — pick an alternative',
    required: false,
    maxLength: 1000,
  })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  reason?: string;

  @ApiProperty({
    description:
      'DEPRECATED legacy alias for `reason` — kept for backward compatibility with existing clients',
    example: 'Refill approved, pickup ready tomorrow',
    required: false,
    maxLength: 1000,
  })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}
