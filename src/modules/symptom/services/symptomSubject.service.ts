import { BadRequestException, Injectable } from '@nestjs/common';

/**
 * Canonical Subject validation for Symptom/Mood.
 *
 * Mirrors ActivitySubjectService:
 * - A `profile_id` (legacy ambiguous field) is only accepted if it explicitly
 *   maps to the resolved Patient ID.
 * - Any other legacy mapping is Rejected, never guessed.
 */
@Injectable()
export class SymptomSubjectService {
  validateLegacyProfile(patientId: string, profileId?: string | null) {
    if (profileId === null || profileId === undefined || profileId === '') {
      return null;
    }
    if (profileId !== patientId) {
      throw new BadRequestException(
        'Legacy symptom profile_id requires verified Patient mapping',
      );
    }
    return patientId;
  }
}
