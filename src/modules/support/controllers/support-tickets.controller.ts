import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';

import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { PermissionGuard } from '../../auth/guards/permission.guard';
import { AuthUser } from '../../auth/decorators/user.decorator';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { SupportTicketsService } from '../services/support-tickets.service';

/**
 * OPS-041 — the guarded ticket read surface (minimum needed to exercise the
 * real IDOR matrix). OPS-043 extends this controller with the list/thread
 * and lifecycle mutations; every id-based route MUST go through
 * SupportTicketsService.authorizeTicket (route-policy coverage spec).
 */
@ApiTags('support')
@ApiBearerAuth('bearer')
@Controller('support/tickets')
@UseGuards(JwtAccessGuard, PermissionGuard)
export class SupportTicketsController {
  constructor(private readonly supportTickets: SupportTicketsService) {}

  @Get(':ticket_id')
  @ApiOperation({
    summary:
      'Ticket detail (SupportAccessPolicy-enforced: org isolation, customer ownership, 403/404 semantics)',
  })
  @ApiForbiddenResponse({
    description:
      'SUPPORT_CROSS_ORG | SUPPORT_PERMISSION_DENIED | SUPPORT_FORBIDDEN — staff-only knowledge; foreign customers receive 404',
  })
  @ApiNotFoundResponse({
    description:
      'Unknown ticket — or hidden from a non-staff actor (no existence leak)',
  })
  detail(
    @Param('ticket_id', ParseUUIDPipe) ticketId: string,
    @AuthUser() actor: AuthenticatedUser,
  ) {
    return this.supportTickets.getTicketDetail(actor, ticketId);
  }
}
