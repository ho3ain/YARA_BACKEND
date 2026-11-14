import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import {
  CLINICAL_SCENARIO_CATEGORIES,
  SAFETY_ESCALATION_RESOLUTIONS,
  SAFETY_FOLLOWUP_TYPES,
  SAFETY_INCIDENT_TYPES,
  SAFETY_LAYERS,
  SAFETY_ROUTING_PATHS,
  SAFETY_RULE_CATEGORIES,
} from '../safety.constants';

export class SafetyAnswerSignalDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  question_key: string;

  @ApiProperty({
    enum: [
      'ANSWERED',
      'NONE_OF_THE_ABOVE',
      'UNKNOWN',
      'DECLINED',
      'DECLINED_TO_ANSWER',
      'NOT_ANSWERED',
      'INVALIDATED',
    ],
  })
  @IsIn([
    'ANSWERED',
    'NONE_OF_THE_ABOVE',
    'UNKNOWN',
    'DECLINED',
    'DECLINED_TO_ANSWER',
    'NOT_ANSWERED',
    'INVALIDATED',
  ])
  answer_status:
    | 'ANSWERED'
    | 'NONE_OF_THE_ABOVE'
    | 'UNKNOWN'
    | 'DECLINED'
    | 'DECLINED_TO_ANSWER'
    | 'NOT_ANSWERED'
    | 'INVALIDATED';

  @ApiPropertyOptional()
  @IsOptional()
  value?: unknown;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  safety_critical?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  required?: boolean;
}

export class EvaluateSafetyDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  care_request_id?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  intake_session_id?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  topic_id?: string;

  @ApiProperty({ example: 'IR' })
  @IsString()
  @MinLength(2)
  @MaxLength(8)
  physical_country_code: string;

  @ApiPropertyOptional({ enum: ['doctor', 'pharmacist', 'any_eligible'] })
  @IsOptional()
  @IsIn(['doctor', 'pharmacist', 'any_eligible'])
  provider_type_target?: string;

  @ApiPropertyOptional({
    enum: [
      'text_consultation',
      'phone_consultation',
      'video_consultation',
      'in_person',
      'unsure',
    ],
  })
  @IsOptional()
  @IsIn([
    'text_consultation',
    'phone_consultation',
    'video_consultation',
    'in_person',
    'unsure',
  ])
  service_modality?: string;

  @ApiPropertyOptional({
    enum: ['routine', 'urgent', 'unsure', 'emergency_flagged'],
  })
  @IsOptional()
  @IsIn(['routine', 'urgent', 'unsure', 'emergency_flagged'])
  urgency_declared?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  emergency_red_flags?: string[];

  @ApiPropertyOptional({ type: [SafetyAnswerSignalDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SafetyAnswerSignalDto)
  answers?: SafetyAnswerSignalDto[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  medication_context_requested?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  health_record_context_requested?: boolean;

  @ApiPropertyOptional({
    enum: [
      'WIZARD_COMPATIBILITY',
      'INTAKE_SUBMIT',
      'CARE_REQUEST_SUBMIT',
      'ANSWER_RECONFIRMATION',
      'MANUAL_REEVALUATION',
    ],
  })
  @IsOptional()
  @IsIn([
    'WIZARD_COMPATIBILITY',
    'INTAKE_SUBMIT',
    'CARE_REQUEST_SUBMIT',
    'ANSWER_RECONFIRMATION',
    'MANUAL_REEVALUATION',
  ])
  trigger_source?: string;
}

export class CreateSafetyProtocolDto {
  @ApiProperty()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  protocol_key: string;

  @ApiProperty({ enum: CLINICAL_SCENARIO_CATEGORIES })
  @IsIn([...CLINICAL_SCENARIO_CATEGORIES])
  scenario_category: string;

  @ApiProperty()
  @IsString()
  @MinLength(2)
  title_fa: string;

  @ApiProperty()
  @IsString()
  @MinLength(2)
  title_en: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description_fa?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description_en?: string;

  @ApiPropertyOptional({ enum: ['doctor', 'pharmacist', 'both'] })
  @IsOptional()
  @IsIn(['doctor', 'pharmacist', 'both'])
  provider_type_scope?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  country_scope?: string[];

  @ApiPropertyOptional({ enum: SAFETY_ROUTING_PATHS })
  @IsOptional()
  @IsIn([...SAFETY_ROUTING_PATHS])
  default_routing_path?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  escalation_policy?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  emergency_notice_fa?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  emergency_notice_en?: string;

  @ApiPropertyOptional({
    enum: [
      'CONSERVATIVE_HOLD',
      'RESTRICT_MODALITY',
      'REQUIRE_RECONFIRMATION',
      'ESCALATE_URGENT',
    ],
  })
  @IsOptional()
  @IsIn([
    'CONSERVATIVE_HOLD',
    'RESTRICT_MODALITY',
    'REQUIRE_RECONFIRMATION',
    'ESCALATE_URGENT',
  ])
  missing_answer_policy?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  is_template_only?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  governance_blueprint?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  change_summary?: string;

  // ── Phase 3 Final Gap Closure (§6.2 explicit fields) ────────────────
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  clinical_source?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  clinical_approver_name?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  age_group_scope?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  service_type_scope?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  related_question_keys?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  trigger_definitions?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  required_action?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  user_guidance_fa?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  user_guidance_en?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  human_intervention_policy?: Record<string, unknown>;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  handoff_fields?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  followup_requirements?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(32)
  legal_approval_status?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  review_due_at?: string;
}

export class UpdateSafetyProtocolDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(2)
  title_fa?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(2)
  title_en?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description_fa?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description_en?: string;

  @ApiPropertyOptional({ enum: ['doctor', 'pharmacist', 'both'] })
  @IsOptional()
  @IsIn(['doctor', 'pharmacist', 'both'])
  provider_type_scope?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  country_scope?: string[];

  @ApiPropertyOptional({ enum: SAFETY_ROUTING_PATHS })
  @IsOptional()
  @IsIn([...SAFETY_ROUTING_PATHS])
  default_routing_path?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  escalation_policy?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  emergency_notice_fa?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  emergency_notice_en?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  is_template_only?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  governance_blueprint?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  change_summary?: string;
}

export class CreateSafetyRuleDto {
  @ApiProperty()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  rule_key: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  protocol_id?: string;

  @ApiProperty({ enum: CLINICAL_SCENARIO_CATEGORIES })
  @IsIn([...CLINICAL_SCENARIO_CATEGORIES])
  scenario_category: string;

  @ApiProperty({ enum: SAFETY_LAYERS })
  @IsIn([...SAFETY_LAYERS])
  safety_layer: string;

  @ApiProperty({ enum: SAFETY_RULE_CATEGORIES })
  @IsIn([...SAFETY_RULE_CATEGORIES])
  rule_category: string;

  @ApiPropertyOptional({ enum: ['doctor', 'pharmacist', 'both'] })
  @IsOptional()
  @IsIn(['doctor', 'pharmacist', 'both'])
  provider_type_scope?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  country_scope?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  topic_ids?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  priority?: number;

  @ApiProperty()
  @IsString()
  @MinLength(2)
  title_fa: string;

  @ApiProperty()
  @IsString()
  @MinLength(2)
  title_en: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  rationale?: string;

  @ApiProperty()
  @IsObject()
  condition_ast: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  effect_payload?: Record<string, unknown>;

  @ApiPropertyOptional({
    enum: ['EMERGENCY', 'URGENT_CLINICAL_REVIEW', 'ROUTINE', 'FLAG_ONLY'],
  })
  @IsOptional()
  @IsIn(['EMERGENCY', 'URGENT_CLINICAL_REVIEW', 'ROUTINE', 'FLAG_ONLY'])
  routing_impact?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  is_template_only?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  change_summary?: string;

  // ── Phase 3 Final Gap Closure (§6.1 explicit fields) ────────────────
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  clinical_source?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  clinical_approver_name?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  age_group_scope?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  service_type_scope?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  required_action?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  patient_guidance_fa?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  patient_guidance_en?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  human_intervention_policy?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  review_due_at?: string;
}

export class UpdateSafetyRuleDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(2)
  title_fa?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(2)
  title_en?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  rationale?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  condition_ast?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  effect_payload?: Record<string, unknown>;

  @ApiPropertyOptional({
    enum: ['EMERGENCY', 'URGENT_CLINICAL_REVIEW', 'ROUTINE', 'FLAG_ONLY'],
  })
  @IsOptional()
  @IsIn(['EMERGENCY', 'URGENT_CLINICAL_REVIEW', 'ROUTINE', 'FLAG_ONLY'])
  routing_impact?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  priority?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  is_template_only?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  change_summary?: string;
}

export class SafetyGovernanceReviewDecisionDto {
  @ApiProperty({ enum: ['APPROVE', 'CHANGES_REQUESTED', 'REJECT'] })
  @IsIn(['APPROVE', 'CHANGES_REQUESTED', 'REJECT'])
  decision: 'APPROVE' | 'CHANGES_REQUESTED' | 'REJECT';

  @ApiProperty()
  @IsString()
  @MinLength(3)
  notes: string;
}

export class SafetyGovernanceReasonDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  reason?: string;
}

export class UpdateSafetyPolicyDto {
  @ApiProperty()
  @IsObject()
  config: Record<string, unknown>;
}

export class ResolveSafetyEscalationDto {
  @ApiProperty({ enum: SAFETY_ESCALATION_RESOLUTIONS })
  @IsIn([...SAFETY_ESCALATION_RESOLUTIONS])
  action: (typeof SAFETY_ESCALATION_RESOLUTIONS)[number];

  @ApiProperty()
  @IsString()
  @MinLength(3)
  notes: string;
}

export class CreateSafetyIncidentDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  escalation_id?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  assessment_id?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  care_request_id?: string;

  @ApiPropertyOptional({ enum: CLINICAL_SCENARIO_CATEGORIES })
  @IsOptional()
  @IsIn([...CLINICAL_SCENARIO_CATEGORIES])
  scenario_category?: string;

  @ApiPropertyOptional({ enum: SAFETY_INCIDENT_TYPES })
  @IsOptional()
  @IsIn([...SAFETY_INCIDENT_TYPES])
  incident_type?: (typeof SAFETY_INCIDENT_TYPES)[number];

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  service_case_id?: string;

  @ApiProperty({ enum: ['CRITICAL', 'HIGH', 'MODERATE', 'LOW'] })
  @IsIn(['CRITICAL', 'HIGH', 'MODERATE', 'LOW'])
  severity: 'CRITICAL' | 'HIGH' | 'MODERATE' | 'LOW';

  @ApiProperty()
  @IsString()
  @MinLength(5)
  summary_non_phi: string;
}

export class UpdateSafetyIncidentDto {
  @ApiProperty({ enum: ['INVESTIGATING', 'MITIGATED', 'CLOSED'] })
  @IsIn(['INVESTIGATING', 'MITIGATED', 'CLOSED'])
  status: 'INVESTIGATING' | 'MITIGATED' | 'CLOSED';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;
}

export class ReportInSessionDeteriorationDto {
  @ApiProperty({ enum: ['EMERGENCY', 'URGENT_CLINICAL_REVIEW'] })
  @IsIn(['EMERGENCY', 'URGENT_CLINICAL_REVIEW'])
  severity_level: 'EMERGENCY' | 'URGENT_CLINICAL_REVIEW';

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  red_flags?: string[];

  @ApiProperty()
  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  non_phi_summary: string;
}

export class CreateSafetyFollowupDto {
  @ApiPropertyOptional({ enum: SAFETY_FOLLOWUP_TYPES })
  @IsOptional()
  @IsIn([...SAFETY_FOLLOWUP_TYPES])
  followup_type?: (typeof SAFETY_FOLLOWUP_TYPES)[number];

  @ApiProperty()
  @IsString()
  @MinLength(5)
  @MaxLength(2000)
  warning_signs_fa: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  warning_signs_en?: string;

  @ApiProperty()
  @IsString()
  @MinLength(5)
  @MaxLength(2000)
  action_plan_fa: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  due_at?: string;
}

export class RespondSafetyFollowupDto {
  @ApiProperty({
    enum: ['ACKNOWLEDGE', 'REPORT_DETERIORATION', 'COMPLETE'],
  })
  @IsIn(['ACKNOWLEDGE', 'REPORT_DETERIORATION', 'COMPLETE'])
  action: 'ACKNOWLEDGE' | 'REPORT_DETERIORATION' | 'COMPLETE';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;
}

export class ReportSafetyComplaintDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  care_request_id?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  service_case_id?: string;

  @ApiProperty({ enum: ['SAFETY_COMPLAINT', 'HIGH_RISK_BREACH'] })
  @IsIn(['SAFETY_COMPLAINT', 'HIGH_RISK_BREACH'])
  incident_type: 'SAFETY_COMPLAINT' | 'HIGH_RISK_BREACH';

  @ApiProperty({ enum: ['HIGH', 'CRITICAL', 'MODERATE'] })
  @IsIn(['HIGH', 'CRITICAL', 'MODERATE'])
  severity: 'HIGH' | 'CRITICAL' | 'MODERATE';

  @ApiProperty()
  @IsString()
  @MinLength(5)
  @MaxLength(1000)
  summary_non_phi: string;
}

// ── Phase 3 Final Gap Closure: validate/preview + deprecate/archive ────
export class ValidateSafetyRuleDto {
  @ApiProperty()
  @IsObject()
  condition_ast: Record<string, unknown>;

  @ApiPropertyOptional({ enum: SAFETY_LAYERS })
  @IsOptional()
  @IsIn([...SAFETY_LAYERS])
  safety_layer?: string;
}

export class ValidateSafetyProtocolDto {
  @ApiProperty({ enum: CLINICAL_SCENARIO_CATEGORIES })
  @IsIn([...CLINICAL_SCENARIO_CATEGORIES])
  scenario_category: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  governance_blueprint?: Record<string, unknown>;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  related_question_keys?: string[];
}
