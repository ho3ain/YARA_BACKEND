import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayUnique,
  IsArray,
  IsEnum,
  IsString,
  MaxLength,
} from 'class-validator';
import {
  CaregiverPermission,
  normalizeCaregiverPermissionInput,
} from '../../userProfile/enums/caregiver-permission.enum';

export class GrantRelationshipConsentDto {
  @ApiProperty({
    description: 'Current server consent policy version',
    maxLength: 32,
    example: 'v1.1',
  })
  @IsString()
  @MaxLength(32)
  policy_version: string;

  /** Exactly the grant set the subject reviewed, not an arbitrary snapshot. */
  @ApiProperty({
    enum: CaregiverPermission,
    isArray: true,
    uniqueItems: true,
    description: 'Exact relationship permission set the subject reviewed',
  })
  @IsArray()
  @ArrayUnique()
  @Transform(({ value }: { value: unknown }) =>
    normalizeCaregiverPermissionInput(value),
  )
  @IsEnum(CaregiverPermission, { each: true })
  permissions: CaregiverPermission[];
}
