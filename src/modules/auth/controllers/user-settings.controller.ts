import {
  Body,
  Controller,
  Get,
  HttpCode,
  Patch,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import { AuthUser } from '../decorators/user.decorator';
import { JwtAccessGuard } from '../guards/jwt-access.guard';
import { RolesGuard } from '../guards/roles.guard';
import { Roles } from '../decorators/roles.decorator';
import { UserRole } from '../enums/user-role.enum';
import type { AuthenticatedUser } from '../interfaces/authenticated-user.interface';
import { UpdateUserSettingsDto } from '../dtos/update-user-settings.dto';
import { UserSettingsService } from '../services/userSettings.service';

/**
 * GET/PATCH /auth/settings — the account half of Preferences.
 *
 * Sits next to `PATCH /auth/profile` (which only carries the language today) as
 * its own resource because the settings screen saves one switch at a time and
 * needs a stable, sparse contract; `PATCH /auth/profile` keeps working for
 * existing callers.
 */
@ApiTags('account')
@Controller('auth/settings')
@UseGuards(JwtAccessGuard, RolesGuard)
export class UserSettingsController {
  constructor(private readonly settings: UserSettingsService) {}

  @Get()
  @HttpCode(200)
  @Roles(UserRole.PATIENT, UserRole.CAREGIVER, UserRole.ADMIN)
  @ApiBearerAuth('bearer')
  @ApiOperation({ summary: 'Read the account-level preferences' })
  async read(@AuthUser() actor: AuthenticatedUser) {
    return this.settings.get(actor.user_id);
  }

  @Patch()
  @HttpCode(200)
  @Roles(UserRole.PATIENT, UserRole.ADMIN)
  @ApiBearerAuth('bearer')
  @ApiOperation({
    summary: 'Save one or more preferences',
    description:
      'Sparse: only the keys present are written. Pass `updated_at` from the last read as `if_updated_after` to avoid overwriting a change from another device.',
  })
  async update(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: UpdateUserSettingsDto,
  ) {
    return this.settings.update(actor.user_id, dto as Record<string, unknown>);
  }
}
