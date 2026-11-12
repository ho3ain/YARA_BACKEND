import { ProfessionalAuthorityGuard } from '../../security/guards/professional-authority.guard';
import { CaseConsentGuard } from '../../service-case/guards/case-consent.guard';
import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';

import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { PermissionGuard } from '../../auth/guards/permission.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { AuthUser } from '../../auth/decorators/user.decorator';
import { UserRole } from '../../auth/enums/user-role.enum';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { PaginationDto } from '../../service-case/dto/pagination.dto';
import {
  AdditionalInformationDto,
  MessageDto,
  ReferralDto,
  RejectCaseDto,
} from '../../service-case/dto/case.dto';
import { messageResponse } from '../../service-case/services/response.mapper';
import { parseIdempotencyKey } from '../../service-case/services/helpers';
import { PharmacistCaseService } from '../services/pharmacist-case.service';

/** Pharmacist workspace: assignment-scoped reads and professional actions. */
@ApiTags('pharmacist-services')
@ApiBearerAuth('bearer')
@Controller('pharmacist-services')
@UseGuards(
  JwtAccessGuard,
  ProfessionalAuthorityGuard,
  CaseConsentGuard,
  PermissionGuard,
  RolesGuard,
)
@Roles(UserRole.PHARMACIST)
export class PharmacistServicesController {
  constructor(private readonly workspace: PharmacistCaseService) {}

  private optionalKey(value?: string): string | undefined {
    if (value === undefined) return undefined;
    return parseIdempotencyKey(value);
  }

  @Get('queue')
  async queue(
    @AuthUser() actor: AuthenticatedUser,
    @Query() query: PaginationDto,
  ) {
    return this.workspace.queue(actor, query.page, query.limit);
  }

  @Get('cases')
  async assigned(
    @AuthUser() actor: AuthenticatedUser,
    @Query() query: PaginationDto,
  ) {
    return this.workspace.assigned(actor, query.page, query.limit);
  }

  @Get('cases/:id')
  async detail(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.workspace.detail(id, actor);
  }

  @Post('cases/:id/accept')
  @HttpCode(200)
  @ApiHeader({ name: 'Idempotency-Key', required: false })
  async accept(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('offerId') offerId?: string,
  ) {
    return this.workspace.accept(id, actor, offerId);
  }

  @Post('cases/:id/reject')
  @HttpCode(200)
  @ApiHeader({ name: 'Idempotency-Key', required: false })
  async reject(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RejectCaseDto,
    @Query('offerId') offerId?: string,
  ) {
    return this.workspace.reject(id, actor, dto.reason, offerId);
  }

  @Get('cases/:id/messages')
  async messages(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationDto,
  ) {
    return this.workspace.listMessages(id, actor, query.page, query.limit);
  }

  @Post('cases/:id/messages')
  @HttpCode(200)
  @ApiHeader({ name: 'Idempotency-Key', required: false })
  async sendMessage(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MessageDto,
    @Headers('Idempotency-Key') key?: string,
  ) {
    return messageResponse(
      await this.workspace.sendMessage(
        id,
        actor,
        dto.content,
        this.optionalKey(key),
      ),
    );
  }

  @Post('cases/:id/follow-ups')
  @HttpCode(200)
  @ApiHeader({ name: 'Idempotency-Key', required: false })
  async followUp(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdditionalInformationDto,
  ) {
    return messageResponse(
      await this.workspace.followUp(id, actor, dto.content),
    );
  }

  @Post('cases/:id/final-answer')
  @HttpCode(200)
  @ApiHeader({ name: 'Idempotency-Key', required: false })
  async finalAnswer(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MessageDto,
    @Headers('Idempotency-Key') key?: string,
  ) {
    return messageResponse(
      await this.workspace.finalAnswer(
        id,
        actor,
        dto.content,
        this.optionalKey(key),
      ),
    );
  }

  @Post('cases/:id/refer')
  @HttpCode(200)
  @ApiHeader({ name: 'Idempotency-Key', required: false })
  async refer(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReferralDto,
  ) {
    return this.workspace.refer(id, actor, dto.targetDomain, dto.reason);
  }

  @Get('cases/:id/sla')
  async sla(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const detail = await this.workspace.detail(id, actor);
    return {
      case_id: detail.case_id,
      status: detail.status,
      acceptance_due_at: detail.acceptance_due_at,
      first_response_due_at: detail.first_response_due_at,
      final_answer_due_at: detail.final_answer_due_at,
      patient_reply_due_at: detail.patient_reply_due_at,
      sla_breached_at: detail.sla_breached_at,
    };
  }

  @Get('profile')
  profile(@AuthUser() actor: AuthenticatedUser) {
    // Profile state is admin-managed; the pharmacist sees only its own status.
    return { user_id: actor.user_id, role: actor.role };
  }
}
