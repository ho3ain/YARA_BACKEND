import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

import {
  CLIENT_EDITABLE_ANSWER_STATUSES,
  QUESTION_TYPES,
  RETENTION_DATA_CATEGORIES,
  RETENTION_DELETION_MODES,
  RETENTION_HOLD_TARGET_TYPES,
  RULE_TYPES,
  SENSITIVITY_LEVELS,
  SERVICE_MODALITIES,
  URGENCY_LEVELS,
  type AnswerStatus,
  type ClientEditableAnswerStatus,
  type ClinicalRuleType,
  type QuestionType,
  type RetentionDataCategory,
  type RetentionDeletionMode,
  type RetentionHoldTargetType,
  type SensitivityLevel,
  type ServiceModality,
  type UrgencyLevel,
} from '../intake.constants';

export class CreateQuestionDto {
  @ApiProperty() @IsString() @MinLength(2) @MaxLength(120) question_key: string;
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(2000) label_fa: string;
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(2000) label_en: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  help_text_fa?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  help_text_en?: string;
  @ApiProperty({ enum: QUESTION_TYPES })
  @IsIn(QUESTION_TYPES)
  question_type: QuestionType;
  @ApiPropertyOptional({ type: [Object] })
  @IsOptional()
  @IsArray()
  options?: Array<Record<string, unknown>>;
  @ApiPropertyOptional() @IsOptional() @IsObject() special_options?: Record<
    string,
    unknown
  >;
  @ApiPropertyOptional() @IsOptional() @IsObject() validation_rules?: Record<
    string,
    unknown
  >;
  @ApiPropertyOptional({ enum: SENSITIVITY_LEVELS })
  @IsOptional()
  @IsIn(SENSITIVITY_LEVELS)
  sensitivity_level?: SensitivityLevel;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() is_phi?: boolean;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  clinical_category?: string;
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tags?: string[];
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(40)
  usage_scope?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  retention_policy_key?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() ai_allowed?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() reusable?: boolean;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  change_summary?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() submit_for_review?: boolean;
}

export class UpdateQuestionDto {
  @ApiProperty() @IsInt() @Min(1) expected_row_version: number;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  label_fa?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  label_en?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  help_text_fa?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  help_text_en?: string;
  @ApiPropertyOptional({ enum: QUESTION_TYPES })
  @IsOptional()
  @IsIn(QUESTION_TYPES)
  question_type?: QuestionType;
  @ApiPropertyOptional({ type: [Object] })
  @IsOptional()
  @IsArray()
  options?: Array<Record<string, unknown>>;
  @ApiPropertyOptional() @IsOptional() @IsObject() special_options?: Record<
    string,
    unknown
  >;
  @ApiPropertyOptional() @IsOptional() @IsObject() validation_rules?: Record<
    string,
    unknown
  >;
  @ApiPropertyOptional({ enum: SENSITIVITY_LEVELS })
  @IsOptional()
  @IsIn(SENSITIVITY_LEVELS)
  sensitivity_level?: SensitivityLevel;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() is_phi?: boolean;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  clinical_category?: string;
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tags?: string[];
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(40)
  usage_scope?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  retention_policy_key?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() reusable?: boolean;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  change_summary?: string;
}

export class QuestionnaireItemInputDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID('4') question_id: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  section_key?: string;
  @ApiProperty() @IsInt() @Min(0) sort_order: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() required?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsObject() visibility_rule?: Record<
    string,
    unknown
  > | null;
  @ApiPropertyOptional() @IsOptional() @IsObject() override_validation?: Record<
    string,
    unknown
  > | null;
}

export class CreateQuestionnaireDto {
  @ApiProperty()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  questionnaire_key: string;
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(240) title_fa: string;
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(240) title_en: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description_fa?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description_en?: string;
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('4')
  topic_id?: string | null;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(50)
  service_domain?: string;
  @ApiPropertyOptional({ type: [Object] })
  @IsOptional()
  @IsArray()
  sections?: Array<Record<string, unknown>>;
  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  clinical_safety_notices?: Record<string, unknown>;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  retention_policy_key?: string;
  @ApiPropertyOptional({ type: [QuestionnaireItemInputDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => QuestionnaireItemInputDto)
  items?: QuestionnaireItemInputDto[];
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  change_summary?: string;
}

export class UpdateQuestionnaireDto {
  @ApiProperty() @IsInt() @Min(1) expected_row_version: number;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(240)
  title_fa?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(240)
  title_en?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description_fa?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description_en?: string;
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('4')
  topic_id?: string | null;
  @ApiPropertyOptional({ type: [Object] })
  @IsOptional()
  @IsArray()
  sections?: Array<Record<string, unknown>>;
  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  clinical_safety_notices?: Record<string, unknown>;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  retention_policy_key?: string;
  @ApiPropertyOptional({ type: [QuestionnaireItemInputDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => QuestionnaireItemInputDto)
  items?: QuestionnaireItemInputDto[];
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  change_summary?: string;
}

export class CreateClinicalRuleDto {
  @ApiProperty() @IsString() @MinLength(2) @MaxLength(120) rule_key: string;
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('4')
  questionnaire_id?: string | null;
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('4')
  topic_id?: string | null;
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(240) name_fa: string;
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(240) name_en: string;
  @ApiProperty({ enum: RULE_TYPES })
  @IsIn(RULE_TYPES)
  rule_type: ClinicalRuleType;
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1000)
  priority?: number;
  @ApiProperty() @IsObject() condition_ast: Record<string, unknown>;
  @ApiProperty() @IsObject() effect_payload: Record<string, unknown>;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  change_summary?: string;
}

export class UpdateClinicalRuleDto {
  @ApiProperty() @IsInt() @Min(1) expected_row_version: number;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(240)
  name_fa?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(240)
  name_en?: string;
  @ApiPropertyOptional({ enum: RULE_TYPES })
  @IsOptional()
  @IsIn(RULE_TYPES)
  rule_type?: ClinicalRuleType;
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1000)
  priority?: number;
  @ApiPropertyOptional() @IsOptional() @IsObject() condition_ast?: Record<
    string,
    unknown
  >;
  @ApiPropertyOptional() @IsOptional() @IsObject() effect_payload?: Record<
    string,
    unknown
  >;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  change_summary?: string;
}

export class CreateGovernanceTopicDto {
  @ApiProperty() @IsString() @MinLength(2) @MaxLength(80) key: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsIn([
    'pharmacist_services',
    'medical_services',
    'yara_support',
    'help_center',
  ])
  domain?:
    'pharmacist_services' | 'medical_services' | 'yara_support' | 'help_center';
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(200) name_fa: string;
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(200) name_en: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description_fa?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description_en?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(40)
  topic_scope?: string;
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('4')
  parent_topic_id?: string | null;
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  service_type_keys?: string[];
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('4')
  specialty_entry_id?: string | null;
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  required_provider_types?: string[];
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('4')
  linked_questionnaire_id?: string | null;
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  allowed_document_types?: string[];
  @ApiPropertyOptional() @IsOptional() @IsObject() safety_rule_config?: Record<
    string,
    unknown
  >;
  @ApiPropertyOptional() @IsOptional() @IsObject() eligibility_rules?: Record<
    string,
    unknown
  >;
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  requires_clinical_intake?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() out_of_scope?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsInt() sort_order?: number;
}

export class UpdateGovernanceTopicDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  name_fa?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  name_en?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description_fa?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description_en?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(40)
  topic_scope?: string;
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  service_type_keys?: string[];
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('4')
  specialty_entry_id?: string | null;
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  required_provider_types?: string[];
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('4')
  linked_questionnaire_id?: string | null;
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  allowed_document_types?: string[];
  @ApiPropertyOptional() @IsOptional() @IsObject() safety_rule_config?: Record<
    string,
    unknown
  >;
  @ApiPropertyOptional() @IsOptional() @IsObject() eligibility_rules?: Record<
    string,
    unknown
  >;
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  requires_clinical_intake?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() out_of_scope?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsInt() sort_order?: number;
}

export class GovernanceSubmitDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  change_reason?: string;
}

export class ClinicalReviewDecisionDto {
  @ApiProperty({ enum: ['APPROVE', 'CHANGES_REQUESTED', 'REJECT'] })
  @IsIn(['APPROVE', 'CHANGES_REQUESTED', 'REJECT'])
  decision: 'APPROVE' | 'CHANGES_REQUESTED' | 'REJECT';

  @ApiProperty() @IsString() @MinLength(3) @MaxLength(2000) notes: string;
}

export class PublishGovernanceDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  release_notes?: string;
}

export class StatusReasonDto {
  @ApiProperty() @IsString() @MinLength(3) @MaxLength(1000) reason: string;
}

export class CreateDependentPatientDto {
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(100) first_name: string;
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(100) last_name: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(32)
  date_of_birth?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(50)
  gender?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  nickname?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsIn(['family_member', 'authorized_rep', 'supporter'])
  relationship_type?: 'family_member' | 'authorized_rep' | 'supporter';
}

export class EvaluateCompatibilityDto {
  @ApiProperty({ enum: ['self', 'representative'] })
  @IsIn(['self', 'representative'])
  requester_type: 'self' | 'representative';

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('4')
  actual_patient_id?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('4')
  topic_id?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  topic_unsure?: boolean;

  @ApiProperty({ enum: URGENCY_LEVELS })
  @IsIn(URGENCY_LEVELS)
  urgency_level: UrgencyLevel;

  @ApiProperty({ enum: SERVICE_MODALITIES })
  @IsIn(SERVICE_MODALITIES)
  service_modality: ServiceModality;

  @ApiProperty()
  @IsString()
  @MinLength(2)
  @MaxLength(8)
  physical_country_code: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(12)
  preferred_language?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('4')
  target_provider_user_id?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  emergency_red_flags?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  accessibility_requirements?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(24)
  age_band?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(24)
  biological_sex_category?: string;
}

export class StartIntakeWizardDto extends EvaluateCompatibilityDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  red_flag_acknowledged?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @ValidateNested()
  @Type(() => CreateDependentPatientDto)
  dependent_patient?: CreateDependentPatientDto;
}

export class AnswerItemInputDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID('4') question_id: string;
  @ApiProperty({ enum: CLIENT_EDITABLE_ANSWER_STATUSES })
  @IsIn(CLIENT_EDITABLE_ANSWER_STATUSES)
  answer_status: ClientEditableAnswerStatus;
  @ApiPropertyOptional() @IsOptional() value?: unknown;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  change_reason?: string;
}

export class SaveIntakeAnswersDto {
  @ApiProperty({ type: [AnswerItemInputDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => AnswerItemInputDto)
  answers: AnswerItemInputDto[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  last_step_key?: string;
}

export class SubmitIntakeSessionDto {
  @ApiProperty() @IsBoolean() confirm_accuracy: boolean;
  @ApiProperty() @IsBoolean() consent_granted: boolean;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  purpose?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  summary_note?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  service_type_key?: string;
}

export class RuleAstPreviewDto {
  @ApiProperty() @IsObject() condition_ast: Record<string, unknown>;
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('4')
  rule_id?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  rule_key?: string;
  @ApiPropertyOptional({ enum: RULE_TYPES })
  @IsOptional()
  @IsIn(RULE_TYPES)
  rule_type?: ClinicalRuleType;
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('4')
  questionnaire_id?: string | null;
  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  effect_payload?: Record<string, unknown>;
  @ApiPropertyOptional() @IsOptional() @IsObject() sample_answers?: Record<
    string,
    { answer_status: AnswerStatus; value?: unknown }
  >;
  @ApiPropertyOptional() @IsOptional() @IsObject() sample_context?: Record<
    string,
    unknown
  >;
}

export class UpsertRetentionPolicyDto {
  @ApiProperty() @IsString() @MinLength(2) @MaxLength(64) policy_key: string;
  @ApiProperty({ enum: RETENTION_DATA_CATEGORIES })
  @IsIn(RETENTION_DATA_CATEGORIES)
  data_category: RetentionDataCategory;
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(200) title_fa: string;
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(200) title_en: string;
  @ApiProperty() @IsInt() @Min(1) @Max(36500) retention_days: number;
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(36500)
  archive_after_days?: number | null;
  @ApiProperty({ enum: RETENTION_DELETION_MODES })
  @IsIn(RETENTION_DELETION_MODES)
  deletion_mode: RetentionDeletionMode;
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  auto_execute_enabled?: boolean;
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  requires_legal_signoff?: boolean;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  legal_basis_reference?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() active?: boolean;
}

export class PlaceLegalHoldDto {
  @ApiProperty({ enum: RETENTION_DATA_CATEGORIES })
  @IsIn(RETENTION_DATA_CATEGORIES)
  data_category: RetentionDataCategory;
  @ApiProperty({ enum: RETENTION_HOLD_TARGET_TYPES })
  @IsIn(RETENTION_HOLD_TARGET_TYPES)
  target_entity_type: RetentionHoldTargetType;
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('4')
  target_entity_id?: string | null;
  @ApiProperty() @IsString() @MinLength(3) @MaxLength(1000) reason: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  legal_reference?: string;
}

export class ReleaseLegalHoldDto {
  @ApiProperty()
  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  release_reason: string;
}

export class ExecuteRetentionSweepDto {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() dry_run?: boolean;
  @ApiPropertyOptional({ enum: RETENTION_DATA_CATEGORIES })
  @IsOptional()
  @IsIn(RETENTION_DATA_CATEGORIES)
  data_category?: RetentionDataCategory;
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(36500)
  override_age_days_for_dry_run_only?: number;
}

export class UpsertSupportedCountryDto {
  @ApiProperty() @IsString() @MinLength(2) @MaxLength(8) country_code: string;
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(120) name_fa: string;
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(120) name_en: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(16)
  dial_code?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() service_allowed?: boolean;
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  requires_additional_notice?: boolean;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notice_fa?: string | null;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notice_en?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsInt() sort_order?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() active?: boolean;
}
