import {
  Body,
  Controller,
  Get,
  HttpCode,
  Put,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger';

import { AuthUser } from '../../auth/decorators/user.decorator';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { UserRole } from '../../auth/enums/user-role.enum';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { ConsentStateDto } from '../dto/consent-state.dto';
import { UpdateConsentsDto } from '../dto/update-consents.dto';
import { ConsentService } from '../services/consent.service';
import { CURRENT_POLICY_VERSION } from '../consent.policy';

/**
 * The consent matrix behind «اطلاعات حقوقی» in Settings.
 *
 * Separate prefix (`/account/consents`) rather than piggy-backing on
 * `POST /auth/accept-terms`, because that endpoint records one scalar terms
 * acceptance for onboarding and cannot answer per-purpose questions; both keep
 * working, and accepting the terms also grants nothing beyond ESSENTIAL.
 */
@ApiTags('account')
@Controller('account/consents')
@UseGuards(JwtAccessGuard, RolesGuard)
export class ConsentsController {
  constructor(private readonly consents: ConsentService) {}

  @ApiBearerAuth('bearer')
  @Get()
  @Roles(UserRole.PATIENT, UserRole.CAREGIVER, UserRole.ADMIN)
  @HttpCode(200)
  @ApiOkResponse({ type: [ConsentStateDto] })
  async list(@AuthUser() actor: AuthenticatedUser): Promise<{
    policy_version: string;
    consents: ConsentStateDto[];
  }> {
    return {
      policy_version: CURRENT_POLICY_VERSION,
      consents: await this.consents.list(actor.user_id),
    };
  }

  @ApiBearerAuth('bearer')
  @Put()
  @Roles(UserRole.PATIENT, UserRole.ADMIN)
  @HttpCode(200)
  @ApiOkResponse({ type: [ConsentStateDto] })
  async update(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: UpdateConsentsDto,
  ): Promise<{ policy_version: string; consents: ConsentStateDto[] }> {
    return {
      policy_version: CURRENT_POLICY_VERSION,
      consents: await this.consents.update(actor.user_id, dto),
    };
  }
}
