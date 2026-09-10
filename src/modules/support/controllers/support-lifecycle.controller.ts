import {
  Body,
  Controller,
  Param,
  ParseUUIDPipe,
  Patch,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import {
  IsIn,
  IsOptional,
  IsString,
  IsBoolean,
  MaxLength,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { PermissionGuard } from '../../auth/guards/permission.guard';
import { Permissions } from '../../auth/decorators/permissions.decorator';
import { AuthUser } from '../../auth/decorators/user.decorator';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { SUPPORT_TICKET_STATUSES } from '../../../entities/communication/chat-conversation.entity';
import { SupportLifecycleService } from '../services/support-lifecycle.service';

/** OPS-042 — status transition payload (validated, staff-only surface). */
export class TransitionTicketDto {
  @ApiProperty({ enum: SUPPORT_TICKET_STATUSES })
  @IsIn(SUPPORT_TICKET_STATUSES)
  status!: (typeof SUPPORT_TICKET_STATUSES)[number];

  @ApiPropertyOptional({ maxLength: 2000 })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  resolution_summary?: string;

  @ApiPropertyOptional({
    description:
      'Supervisor escalation flag (requires support.ticket.escalate)',
  })
  @IsOptional()
  @IsBoolean()
  escalated?: boolean;
}

/**
 * OPS-042 — staff-only lifecycle surface. The state machine + policy own the
 * rules; this controller only authenticates + carries the permission gate
 * (support.ticket.status — escalate/reopen additionally require
 * support.ticket.escalate + supervisor role INSIDE the policy).
 */
@ApiTags('support')
@ApiBearerAuth('bearer')
@Controller('support/tickets')
@UseGuards(JwtAccessGuard, PermissionGuard)
export class SupportLifecycleController {
  constructor(private readonly lifecycle: SupportLifecycleService) {}

  @Patch(':ticket_id/status')
  @Permissions('support.ticket.status')
  @ApiOperation({
    summary:
      'Atomic lifecycle transition (state machine + transactional audit; 409 TICKET_CHANGED on concurrent modification)',
  })
  @ApiConflictResponse({
    description: 'TICKET_CHANGED — concurrent modification',
  })
  @ApiForbiddenResponse({
    description:
      'SUPPORT_PERMISSION_DENIED | SUPPORT_FORBIDDEN | SUPPORT_CROSS_ORG',
  })
  @ApiNotFoundResponse({
    description: 'Unknown ticket (hidden tickets 404 for non-staff)',
  })
  transition(
    @Param('ticket_id', ParseUUIDPipe) ticketId: string,
    @Body() dto: TransitionTicketDto,
    @AuthUser() actor: AuthenticatedUser,
  ) {
    return this.lifecycle
      .transition(actor, ticketId, dto.status, {
        resolution_summary: dto.resolution_summary,
        escalated: dto.escalated,
      })
      .then((t) => ({
        conversation_id: t.conversation_id,
        status: t.status,
        escalated: t.escalated,
        resolved_at: t.resolved_at,
        closed_at: t.closed_at,
        updated_at: t.updated_at,
      }));
  }
}
