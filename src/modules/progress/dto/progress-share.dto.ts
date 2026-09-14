import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  Min,
} from 'class-validator';
import { ProgressPatientQueryDto } from './progress-query.dto';
import { ProgressTab } from '../enums/progress-tab.enum';

/** POST /progress/share-codes — issue a read-only viewing code. */
export class CreateProgressShareCodeDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  patient_id?: string;

  @ApiPropertyOptional({
    enum: Object.values(ProgressTab),
    isArray: true,
    default: Object.values(ProgressTab),
    description: 'Which tabs the code exposes. Read-only, always.',
  })
  @IsOptional()
  @IsArray()
  @IsIn(Object.values(ProgressTab), { each: true })
  scopes?: ProgressTab[];

  @ApiPropertyOptional({
    default: 15,
    description: 'Minutes until the code expires.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1440)
  expires_in_minutes?: number;

  @ApiPropertyOptional({
    example: 'aunt-in-law',
    description:
      'Optional display label for the intended recipient (never used for authZ).',
  })
  @IsOptional()
  @IsString()
  @Length(2, 160)
  recipient_label?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Restrict redemption to one known account.',
  })
  @IsOptional()
  @IsUUID()
  issued_to_user_id?: string;

  @ApiPropertyOptional({
    default: true,
    description:
      'Single use (default). Set false only for an explicitly long-lived ' +
      'grant, which still expires.',
  })
  @IsOptional()
  @IsBoolean()
  single_use?: boolean;
}

/** POST /progress/share-codes/redeem — exchange a code for a viewing session. */
export class ListProgressShareCodesQueryDto extends ProgressPatientQueryDto {}

export class RevokeProgressShareCodeDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Subject the code belongs to (re-checked server-side).',
  })
  @IsOptional()
  @IsUUID()
  patient_id?: string;
}

export class RedeemProgressShareCodeDto {
  @ApiProperty({ example: '480213', description: '6-digit code' })
  @IsString()
  @Length(6, 6)
  @Matches(/^\d{6}$/, { message: 'code must be exactly 6 digits' })
  code!: string;
}
