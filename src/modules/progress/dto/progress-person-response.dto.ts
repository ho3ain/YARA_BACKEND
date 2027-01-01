import { ApiProperty } from '@nestjs/swagger';

import { ProgressTab } from '../enums/progress-tab.enum';

/**
 * Response contract for `GET /progress/persons` (API-001 §4 #10).
 *
 * Documentation only: mirrors `PersonSummary` in
 * `progress-access.service.ts` (`listPersons`), the payload the service
 * already returns. Never used for validation or serialization.
 */
export class ProgressPersonDto {
  @ApiProperty({ format: 'uuid' })
  patient_id!: string;

  @ApiProperty()
  display_name!: string;

  @ApiProperty({ enum: ['self', 'caregiver-managed'] })
  relation!: 'self' | 'caregiver-managed';

  @ApiProperty()
  is_self!: boolean;

  @ApiProperty({ example: 'Asia/Tehran' })
  timezone!: string;

  @ApiProperty({ nullable: true })
  avatar_color!: string | null;

  @ApiProperty({ nullable: true })
  avatar_icon!: string | null;

  @ApiProperty({ nullable: true })
  profile_picture_url!: string | null;

  @ApiProperty({
    enum: ProgressTab,
    isArray: true,
    description:
      'Progress tabs this actor may read for this subject (permission-filtered; all tabs for self).',
  })
  permitted_tabs!: ProgressTab[];
}
