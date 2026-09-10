import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

/**
 * OPS-046 — the ONLY client-selectable visibilities. SYSTEM is a
 * server-only lifecycle visibility and is deliberately OUTSIDE this enum:
 * class-validator rejects it with 400 before the service ever runs.
 */
export class CreateTicketMessageDto {
  @ApiProperty({ minLength: 1, maxLength: 5000 })
  @IsString()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @MinLength(1)
  @MaxLength(5000)
  content: string;

  @ApiPropertyOptional({ enum: ['CUSTOMER', 'INTERNAL'], default: 'CUSTOMER' })
  @IsOptional()
  @IsIn(['CUSTOMER', 'INTERNAL'])
  visibility?: 'CUSTOMER' | 'INTERNAL';
}

/** OPS-046 — bounded edit payload (visibility/author are immutable). */
export class EditTicketMessageDto {
  @ApiProperty({ minLength: 1, maxLength: 5000 })
  @IsString()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @MinLength(1)
  @MaxLength(5000)
  content: string;
}
