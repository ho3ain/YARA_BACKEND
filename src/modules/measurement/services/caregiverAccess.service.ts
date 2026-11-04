import { ForbiddenException, Injectable } from '@nestjs/common';

/**
 * Retained only as a source-compatibility trap for legacy imports. A pair of
 * profile IDs cannot establish the authenticated actor, permission or consent.
 * This class is not registered or called in the current measurement module.
 * New callers must use PatientAccessService with a server-authenticated actor
 * and an explicit domain permission instead of this method.
 */
@Injectable()
export class CaregiverAccessService {
  async assertAccess(_caregiverId: string, _patientId: string): Promise<never> {
    throw new ForbiddenException('Legacy caregiver access is disabled');
  }
}
