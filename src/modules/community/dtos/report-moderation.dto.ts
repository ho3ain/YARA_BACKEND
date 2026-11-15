import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsEnum,
  IsUUID,
  MaxLength,
  IsDateString,
} from 'class-validator';
import {
  ReportTargetType,
  ViolationCategory,
  ModerationActionType,
} from '../constants/community.constants';

export class CreateReportDto {
  @IsEnum(ReportTargetType)
  @IsNotEmpty()
  target_type!: ReportTargetType;

  @IsUUID()
  @IsNotEmpty()
  target_id!: string;

  @IsEnum(ViolationCategory)
  @IsNotEmpty()
  violation_category!: ViolationCategory;

  @IsString()
  @IsOptional()
  @MaxLength(1000)
  description?: string;
}

export class ResolveReportDto {
  @IsEnum(['ACTIONED', 'REJECTED', 'CLOSED'])
  @IsNotEmpty()
  status!: 'ACTIONED' | 'REJECTED' | 'CLOSED';

  @IsString()
  @IsOptional()
  @MaxLength(1000)
  resolution_reason?: string;
}

export class ExecuteModerationActionDto {
  @IsEnum(ReportTargetType)
  @IsNotEmpty()
  target_type!: ReportTargetType;

  @IsUUID()
  @IsNotEmpty()
  target_id!: string;

  @IsEnum(ModerationActionType)
  @IsNotEmpty()
  action_type!: ModerationActionType;

  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  reason!: string;

  @IsUUID()
  @IsOptional()
  report_id?: string;

  @IsDateString()
  @IsOptional()
  expires_at?: string;
}

export class SubmitAppealDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  reason!: string;
}

export class ReviewAppealDto {
  @IsEnum(['ACCEPTED', 'REJECTED'])
  @IsNotEmpty()
  decision!: 'ACCEPTED' | 'REJECTED';

  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  decision_reason!: string;
}
