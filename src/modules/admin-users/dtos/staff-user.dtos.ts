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
} from 'class-validator';
import { Type } from 'class-transformer';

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
  @ApiProperty({ description: 'Staff account email (unique)', example: 'agent@yara.example' })
  @IsEmail()
  email: string;

  @ApiProperty({
    description: 'Staff account phone number (E.164, unique)',
    example: '+989123456789',
  })
  @IsNotEmpty({ message: 'شماره تماس الزامی است' })
  @IsString()
  @Matches(/^\+[1-9]\d{1,14}$/, { message: 'شماره تماس باید در قالب E.164 باشد' })
  phone_number: string;

  @ApiProperty({
    description:
      'Initial password, chosen by the inviting admin. The account is created with must_change_password=true.',
    format: 'password',
    minLength: 8,
  })
  @IsNotEmpty({ message: 'پسورد الزامی است' })
  @IsString()
  @MinLength(8, { message: 'رمز عبور باید حداقل 8 کاراکتر باشد' })
  @Matches(/[A-Z]/, { message: 'رمز عبور باید حاوی یک حرف بزرگ باشد' })
  @Matches(/[a-z]/, { message: 'رمز عبور باید حاوی یک حرف کوچک باشد' })
  @Matches(/[0-9]/, { message: 'رمز عبور باید حاوی یک عدد باشد' })
  @Matches(/[\W_]/, { message: 'رمز عبور باید حاوی کاراکتر خاص باشد' })
  password: string;

  @ApiProperty({
    description: 'Staff role to provision (patient/caregiver are self-registration roles)',
    enum: STAFF_ASSIGNABLE_ROLES,
  })
  @IsIn(STAFF_ASSIGNABLE_ROLES, { message: 'نقش مجاز نیست' })
  role: UserRole;

  @ApiPropertyOptional({ description: 'Preferred UI language', example: 'fa' })
  @IsOptional()
  @IsString()
  @MaxLength(10)
  preferred_language?: string;
}

export class UpdateUserRoleDto {
  @ApiProperty({ description: 'The new staff role', enum: STAFF_ASSIGNABLE_ROLES })
  @IsIn(STAFF_ASSIGNABLE_ROLES, { message: 'نقش مجاز نیست' })
  role: UserRole;
}

export class SetUserStatusDto {
  @ApiProperty({ description: "The account status: 'active' or 'suspended'", enum: SETTABLE_USER_STATUSES })
  @IsIn(SETTABLE_USER_STATUSES, { message: 'وضعیت مجاز نیست' })
  status: string;
}

export class ListStaffUsersQueryDto {
  @ApiPropertyOptional({ description: 'Page size (1–100, default 50)', minimum: 1, maximum: 100 })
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
