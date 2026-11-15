import {
  IsBoolean,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';

// ── ClinicalRecord ─────────────────────────────────────────────────────
export class CreateClinicalRecordDto {
  @IsUUID()
  service_case_id: string;

  @IsOptional()
  @IsUUID()
  care_request_id?: string;

  @IsOptional()
  @IsUUID()
  care_assignment_id?: string;

  @IsOptional()
  @IsString()
  @MaxLength(5000)
  reason_for_visit?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10000)
  confirmed_history?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10000)
  patient_shared_info?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10000)
  provider_findings?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10000)
  provider_assessment?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10000)
  recommendations?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10000)
  care_plan?: string;

  @IsOptional()
  @IsUUID()
  prescription_reference_id?: string;

  @IsOptional()
  @IsBoolean()
  need_follow_up?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  referral_specialty?: string;
}

export class UpdateClinicalRecordDto {
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  reason_for_visit?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10000)
  confirmed_history?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10000)
  patient_shared_info?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10000)
  provider_findings?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10000)
  provider_assessment?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10000)
  recommendations?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10000)
  care_plan?: string;

  @IsOptional()
  @IsUUID()
  prescription_reference_id?: string;

  @IsOptional()
  @IsBoolean()
  need_follow_up?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  referral_specialty?: string;
}

// ── ClinicalFinding ────────────────────────────────────────────────────
export class CreateClinicalFindingDto {
  @IsUUID()
  record_id: string;

  @IsEnum(['SYMPTOM', 'SIGN', 'LAB_RESULT', 'IMAGING', 'OTHER'])
  finding_type: string;

  @IsNotEmpty()
  @IsString()
  @MaxLength(5000)
  description: string;

  @IsOptional()
  @IsEnum([
    'PATIENT_REPORTED',
    'PROVIDER_OBSERVED',
    'PROVIDER_ASSESSMENT',
    'SYSTEM_GENERATED',
    'EXTERNAL',
  ])
  source?: string;
}

// ── CarePlan ───────────────────────────────────────────────────────────
export class CreateCarePlanDto {
  @IsUUID()
  record_id: string;

  @IsEnum([
    'MEDICATION',
    'LIFESTYLE',
    'MONITORING',
    'FOLLOW_UP',
    'REFERRAL',
    'OTHER',
  ])
  item_type: string;

  @IsNotEmpty()
  @IsString()
  @MaxLength(5000)
  description: string;
}

// ── Message ────────────────────────────────────────────────────────────
export class SendMessageDto {
  @IsNotEmpty()
  @IsString()
  @MaxLength(10000)
  content: string;

  @IsOptional()
  @IsString()
  @MaxLength(128)
  dedupe_key?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  message_type?: string;
}

// ── CallSession ────────────────────────────────────────────────────────
export class CreateCallSessionDto {
  @IsUUID()
  service_case_id: string;

  @IsOptional()
  @IsUUID()
  care_request_id?: string;

  @IsOptional()
  @IsUUID()
  care_assignment_id?: string;

  @IsEnum(['AUDIO', 'VIDEO'])
  call_type: string;
}

// ── Referral ───────────────────────────────────────────────────────────
export class CreateReferralDto {
  @IsUUID()
  case_id: string;

  @IsNotEmpty()
  @IsString()
  @MaxLength(200)
  target_domain: string;

  @IsOptional()
  @IsUUID()
  target_provider_user_id?: string;

  @IsOptional()
  @IsEnum(['routine', 'urgent', 'emergency'])
  priority?: string;

  @IsOptional()
  @IsString()
  @MaxLength(5000)
  summary?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  required_documents?: string;
}

// ── FollowUp ───────────────────────────────────────────────────────────
export class CreateFollowUpDto {
  @IsUUID()
  service_case_id: string;

  @IsOptional()
  @IsUUID()
  care_request_id?: string;

  @IsOptional()
  @IsUUID()
  clinical_record_id?: string;

  @IsEnum([
    'RECOMMENDATION',
    'REMINDER',
    'STATUS_CHECK',
    'NEW_CONSULTATION_REQUEST',
    'NEW_BOOKING',
  ])
  follow_up_type: string;

  @IsOptional()
  @IsString()
  scheduled_for?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;
}
