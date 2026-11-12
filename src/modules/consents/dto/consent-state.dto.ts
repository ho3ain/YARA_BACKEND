import { ApiProperty } from '@nestjs/swagger';
import { ConsentPurpose } from '../consent-purpose.enum';

/** One row of the matrix, as the client renders it. */
export class ConsentStateDto {
  @ApiProperty({ enum: ConsentPurpose })
  purpose!: ConsentPurpose;

  @ApiProperty()
  granted!: boolean;

  @ApiProperty({ description: 'Can the user toggle this at all.' })
  user_controlled!: boolean;

  @ApiProperty({
    description: 'Version of the policy text the state refers to.',
  })
  policy_version!: string;

  @ApiProperty({
    nullable: true,
    description: 'ISO timestamp of the last change.',
  })
  changed_at!: string | null;

  @ApiProperty({
    nullable: true,
    enum: ['settings', 'onboarding', 'system_migration'],
  })
  source!: string | null;

  @ApiProperty({
    description:
      'True when a grant exists but was made against an older policy text — the client must ask again.',
  })
  needs_reask!: boolean;
}
