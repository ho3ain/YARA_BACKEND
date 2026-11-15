import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsEnum,
  IsUUID,
} from 'class-validator';
import { MembershipRole } from '../constants/community.constants';

export class JoinCommunityDto {
  @IsString()
  @IsOptional()
  invite_code?: string;
}

export class ReviewMembershipRequestDto {
  @IsEnum(['APPROVE', 'REJECT'])
  @IsNotEmpty()
  decision!: 'APPROVE' | 'REJECT';

  @IsString()
  @IsOptional()
  reason?: string;
}

export class UpdateMemberRoleDto {
  @IsEnum(MembershipRole)
  @IsNotEmpty()
  role!: MembershipRole;
}

export class CreateInvitationDto {
  @IsUUID()
  @IsOptional()
  invitee_user_id?: string;

  @IsOptional()
  expires_in_days?: number;
}
