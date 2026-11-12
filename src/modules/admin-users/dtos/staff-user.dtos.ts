import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEmail,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { Type } from 'class-transformer';

import { Match } from '../../../common/validation/match.decorator';
import { UserRole } from '../../auth/enums/user-role.enum';

/**
 * Roles an admin may provision or assign through `admin/users` (OPS-010).
 *
 * `patient` and `caregiver` are deliberately absent: those accounts are
 * self-registered end users, not staff. Provisioning an end-user account
 * through the staff API would create an account that looks like a patient but
 * was born with an inviter and a forced password change — two meanings the
 * patient surface has no way to express.
 */
export const STAFF_ASSIGNABLE_ROLES: UserRole[] = [
  UserRole.ADMIN,
  UserRole.SUPPORT,
  UserRole.PHARMACIST,
  UserRole.DOCTOR,
];

/**
 * Account statuses settable through `admin/users` (OPS-010). The users table
 * keeps `status` as a string, but the staff API only speaks these two —
 * 'suspended' is the immediate zero-access state, 'active' restores it.
 */
export const SETTABLE_USER_STATUSES = ['active', 'suspended'] as const;

export class CreateStaffUserDto {
  @ApiProperty({
    description: 'Given name stored on the account',
    example: 'Sara',
  })
  @IsString()
  @IsNotEmpty({ message: 'AUTH.NAME_REQUIRED' })
  @MaxLength(100, { message: 'AUTH.NAME_REQUIRED' })
  first_name: string;

  @ApiProperty({
    description: 'Family name stored on the account',
    example: 'Ahmadi',
  })
  @IsString()
  @IsNotEmpty({ message: 'AUTH.NAME_REQUIRED' })
  @MaxLength(100, { message: 'AUTH.NAME_REQUIRED' })
  last_name: string;

  @ApiProperty({
    description: 'Staff account email (unique)',
    example: 'agent@yara.example',
  })
  @IsEmail()
  email: string;

  @ApiProperty({
    description: 'Staff account phone number (E.164, unique)',
    example: '+989123456789',
  })
  @IsNotEmpty({ message: 'AUTH.PHONE_REQUIRED' })
  @IsString()
  @Matches(/^\+[1-9]\d{1,14}$/, { message: 'AUTH.PHONE_E164_FORMAT' })
  phone_number: string;

  @ApiProperty({
    description:
      'Initial password, chosen by the inviting admin. The account is created with must_change_password=true.',
    format: 'password',
    minLength: 8,
  })
  @IsNotEmpty({ message: 'AUTH.PASSWORD_REQUIRED' })
  @IsString()
  @MinLength(8, { message: 'AUTH.PASSWORD_MIN_LENGTH' })
  @Matches(/[A-Z]/, { message: 'AUTH.PASSWORD_UPPERCASE_REQUIRED' })
  @Matches(/[a-z]/, { message: 'AUTH.PASSWORD_LOWERCASE_REQUIRED' })
  @Matches(/[0-9]/, { message: 'AUTH.PASSWORD_DIGIT_REQUIRED' })
  @Matches(/[\W_]/, { message: 'AUTH.PASSWORD_SPECIAL_REQUIRED' })
  password: string;

  @ApiProperty({
    description: 'Must equal password. Never stored.',
    format: 'password',
  })
  @IsString()
  @IsNotEmpty({ message: 'AUTH.PASSWORD_CONFIRM_REQUIRED' })
  @Match('password', { message: 'AUTH.PASSWORD_CONFIRM_MISMATCH' })
  password_confirmation: string;

  @ApiProperty({
    description:
      'Staff role to provision (patient/caregiver are self-registration roles)',
    enum: STAFF_ASSIGNABLE_ROLES,
  })
  @IsIn(STAFF_ASSIGNABLE_ROLES, { message: 'AUTH.ROLE_NOT_ALLOWED' })
  role: UserRole;

  @ApiPropertyOptional({ description: 'Preferred UI language', example: 'fa' })
  @IsOptional()
  @IsString()
  @MaxLength(10)
  preferred_language?: string;
}

export class UpdateUserRoleDto {
  @ApiProperty({
    description: 'The new staff role',
    enum: STAFF_ASSIGNABLE_ROLES,
  })
  @IsIn(STAFF_ASSIGNABLE_ROLES, { message: 'AUTH.ROLE_NOT_ALLOWED' })
  role: UserRole;
}

export class SetUserStatusDto {
  @ApiProperty({
    description: "The account status: 'active' or 'suspended'",
    enum: SETTABLE_USER_STATUSES,
  })
  @IsIn(SETTABLE_USER_STATUSES, { message: 'AUTH.STATUS_NOT_ALLOWED' })
  status: string;

  /**
   * Required when suspending. Stored only in the audit payload — there is no
   * status-reason column, so the UI must not invent one on the account row.
   */
  @ApiPropertyOptional({
    description: "Required when status is 'suspended' (min 3, max 500).",
    minLength: 3,
    maxLength: 500,
  })
  @ValidateIf((dto: SetUserStatusDto) => dto.status === 'suspended')
  @IsString()
  @IsNotEmpty({ message: 'AUTH.STATUS_REASON_REQUIRED' })
  @MinLength(3, { message: 'AUTH.STATUS_REASON_REQUIRED' })
  @MaxLength(500, { message: 'AUTH.STATUS_REASON_REQUIRED' })
  reason?: string;
}

export class ListStaffUsersQueryDto {
  @ApiPropertyOptional({
    description: 'Page size (1–100, default 50)',
    minimum: 1,
    maximum: 100,
  })
  @IsOptional()
  @Type(() => Number)
  @Min(1)
  @Max(100)
  limit?: number = 50;

  @ApiPropertyOptional({ description: 'Rows to skip (default 0)', minimum: 0 })
  @IsOptional()
  @Type(() => Number)
  @Min(0)
  offset?: number = 0;
}
