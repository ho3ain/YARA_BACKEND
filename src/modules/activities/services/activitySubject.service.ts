import { BadRequestException, Injectable } from '@nestjs/common';

@Injectable()
export class ActivitySubjectService {
  validateLegacyProfile(patientId: string, profileId?: string) {
    if (!profileId) return null;
    if (profileId !== patientId) {
      throw new BadRequestException(
        'Legacy activity profile_id requires verified Patient mapping',
      );
    }
    return profileId;
  }
}
