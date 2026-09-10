import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';

import { MEMBER_STATUSES } from '../../../entities/organization/organization-member.entity';
import { ORGANIZATION_KINDS } from '../../../entities/organization/organization.entity';

export class CreateOrganizationDto {
  @ApiProperty({ description: 'Organization kind', enum: ORGANIZATION_KINDS })
  @IsIn(ORGANIZATION_KINDS as unknown as string[], { message: 'نوع سازمان مجاز نیست' })
  kind: string;

  @ApiProperty({ description: 'Organization display name' })
  @IsNotEmpty({ message: 'نام سازمان الزامی است' })
  @IsString()
  @MaxLength(150)
  name: string;

  @ApiPropertyOptional({ description: 'IANA timezone, e.g. Asia/Tehran' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  timezone?: string;
}

export class AddOrganizationMemberDto {
  @ApiProperty({ description: 'The user to add as a member', format: 'uuid' })
  @IsUUID()
  user_id: string;

  @ApiProperty({
    description:
      "Role inside the organization — vocabulary depends on kind: pharmacy → owner|pharmacist|staff, support_team → agent|supervisor|admin",
  })
  @IsString()
  @IsNotEmpty({ message: 'نقش الزامی است' })
  @MaxLength(30)
  role_in_org: string;
}

export class SetMemberStatusDto {
  @ApiProperty({ description: "Membership status: 'active' or 'suspended'", enum: MEMBER_STATUSES })
  @IsIn(MEMBER_STATUSES as unknown as string[], { message: 'وضعیت مجاز نیست' })
  status: string;
}
