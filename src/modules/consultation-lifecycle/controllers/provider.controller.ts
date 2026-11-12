import { CaseConsentGuard } from '../../service-case/guards/case-consent.guard';
import { ProfessionalAuthorityGuard } from '../../security/guards/professional-authority.guard';
import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';

import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { PermissionGuard } from '../../auth/guards/permission.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { AuthUser } from '../../auth/decorators/user.decorator';
import { UserRole } from '../../auth/enums/user-role.enum';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { CreateReportDto, RequestEndDto } from '../dto/lifecycle.dto';
import { ConsultationLifecycleService } from '../services/lifecycle.service';

@ApiTags('consultation-lifecycle')
@ApiBearerAuth('bearer')
@Controller('consultation-lifecycle/provider')
@UseGuards(
  JwtAccessGuard,
  ProfessionalAuthorityGuard,
  CaseConsentGuard,
  PermissionGuard,
  RolesGuard,
)
@Roles(UserRole.PHARMACIST, UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class ConsultationLifecycleProviderController {
  constructor(private readonly lifecycle: ConsultationLifecycleService) {}

  @Get('policy')
  async policy() {
    return this.lifecycle.publicPolicy();
  }

  @Get('queue')
  @ApiQuery({ name: 'status', required: false, type: String })
  @ApiOkResponse({
    description:
      'Metadata-only items and total. question is always null; this endpoint never fetches or decrypts clinical content and grants no clinical access.',
  })
  async queue(
    @AuthUser() actor: AuthenticatedUser,
    @Query('status') status?: string,
  ) {
    return this.lifecycle.queue(actor, status);
  }

  /**
   * Launch-readiness acceptance: capability/availability/catalog checked from
   * live server data; exactly one winner; entitlement consumed atomically.
   */
  @Post('cases/:caseId/accept')
  async acceptCase(
    @AuthUser() actor: AuthenticatedUser,
    @Param('caseId', new ParseUUIDPipe()) caseId: string,
  ) {
    return this.lifecycle.acceptCase(actor, caseId);
  }

  @Post('cases/:caseId/chat/start')
  async startChat(
    @AuthUser() actor: AuthenticatedUser,
    @Param('caseId', new ParseUUIDPipe()) caseId: string,
  ) {
    return this.lifecycle.startChat(actor, caseId);
  }

  @Post('cases/:caseId/end-request')
  async requestEnd(
    @AuthUser() actor: AuthenticatedUser,
    @Param('caseId', new ParseUUIDPipe()) caseId: string,
    @Body() dto: RequestEndDto,
  ) {
    return this.lifecycle.requestEnd(actor, { ...dto, caseId });
  }

  @Post('cases/:caseId/reports')
  async createReport(
    @AuthUser() actor: AuthenticatedUser,
    @Param('caseId', new ParseUUIDPipe()) caseId: string,
    @Body() dto: CreateReportDto,
  ) {
    return this.lifecycle.createReport(actor, { ...dto, caseId });
  }
}
