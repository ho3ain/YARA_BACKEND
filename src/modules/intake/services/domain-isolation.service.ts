import { BadRequestException, Injectable } from '@nestjs/common';
import { createHmac } from 'crypto';

import type { MatchingFeatureProfile } from '../entities/intake.entities';
import type { ServiceModality, UrgencyLevel } from '../intake.constants';

export interface BlindMatchingFeatures {
  pseudonym_id: string;
  age_band: string | null;
  biological_sex_category: string | null;
  physical_country_code: string;
  preferred_language: string;
  service_modality: ServiceModality;
  urgency_level: UrgencyLevel;
  safety_screen_result: string;
  topic_id: string | null;
  topic_unsure: boolean;
  target_provider_user_id: string | null;
  provenance_summary: Record<string, unknown>;
}

const FORBIDDEN_PII_FIELDS = new Set([
  'first_name',
  'last_name',
  'full_name',
  'phone',
  'phone_number',
  'national_id',
  'email',
  'date_of_birth',
  'dob',
  'address',
  'owner_user_id',
  'patient_user_id',
  'actual_patient_id',
  'representative_relationship_id',
  'free_text',
  'symptoms_text',
  'value_encrypted',
]);

/**
 * Domain Separation & Blind Processing Boundary (`P2-02`):
 *   - Domain 1 (Identity): `auth.users` + `user_profiles.patients` + `connections`
 *   - Domain 2 (Clinical): `intake.intake_sessions` + encrypted `intake_answers`
 *   - Domain 3 (Matching): `intake.matching_feature_profiles` + `BlindMatchingFeatures`
 *
 * The matching engine ONLY receives `BlindMatchingFeatures` with an HMAC pseudonym
 * and derived bands — NEVER direct PII or raw clinical narrative.
 */
@Injectable()
export class DomainIsolationService {
  derivePseudonym(ownerUserId: string, profileSalt: string): string {
    const key =
      process.env.MEDICAL_DATA_KEY ??
      process.env.JWT_ACCESS_SECRET ??
      'yara-blind-matching-boundary';
    return createHmac('sha256', key)
      .update(`${ownerUserId}|${profileSalt}`)
      .digest('hex');
  }

  deriveAgeBand(dateOfBirth: Date | string | null | undefined): string | null {
    if (!dateOfBirth) return null;
    const dob =
      dateOfBirth instanceof Date ? dateOfBirth : new Date(dateOfBirth);
    if (Number.isNaN(dob.getTime())) return null;
    const now = new Date();
    let age = now.getUTCFullYear() - dob.getUTCFullYear();
    const m = now.getUTCMonth() - dob.getUTCMonth();
    if (m < 0 || (m === 0 && now.getUTCDate() < dob.getUTCDate())) {
      age -= 1;
    }
    if (age < 0) return null;
    if (age < 2) return 'infant';
    if (age < 12) return 'child';
    if (age < 18) return 'adolescent';
    if (age < 40) return 'adult_18_39';
    if (age < 65) return 'adult_40_64';
    return 'senior_65_plus';
  }

  assertNoDirectPii(payload: Record<string, unknown>): void {
    for (const key of Object.keys(payload)) {
      if (FORBIDDEN_PII_FIELDS.has(key)) {
        throw new BadRequestException(`BLIND_MATCHING_PII_FORBIDDEN:${key}`);
      }
    }
  }

  toBlindMatchingFeatures(
    profile: MatchingFeatureProfile,
  ): BlindMatchingFeatures {
    const blind: BlindMatchingFeatures = {
      pseudonym_id: profile.pseudonym_id,
      age_band: profile.age_band,
      biological_sex_category: profile.biological_sex_category,
      physical_country_code: profile.physical_country_code,
      preferred_language: profile.preferred_language,
      service_modality: profile.service_modality,
      urgency_level: profile.urgency_level,
      safety_screen_result: profile.safety_screen_result,
      topic_id: profile.topic_id,
      topic_unsure: profile.topic_unsure,
      target_provider_user_id: profile.target_provider_user_id,
      provenance_summary: profile.provenance_summary,
    };
    this.assertNoDirectPii(blind as unknown as Record<string, unknown>);
    return blind;
  }
}
