import { Controller, Get, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';

import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { PermissionGuard } from '../../auth/guards/permission.guard';
import { Permissions } from '../../auth/decorators/permissions.decorator';
import { SupportTaxonomyService } from '../services/support-taxonomy.service';

/**
 * OPS-051 — the read-only support taxonomy surface. The inbox category
 * filter is a real uuid filter on the backend (`GET /support/tickets?category=<uuid>`);
 * without a list of the REAL categories it could not be populated truthfully.
 *
 * Authorization: staff inbox permission `support.ticket.read` — the SAME
 * permission the tickets list live-checks, enforced here by the ONE shared
 * PermissionGuard (live resolution: a revocation applies on the next
 * request, fail-closed). Read-only: no audit event is required for taxonomy
 * reads (the audit stays on ticket ACCESS and mutations, per OPS-041/043).
 */
@ApiTags('support')
@ApiBearerAuth('bearer')
@Controller('support/categories')
@UseGuards(JwtAccessGuard, PermissionGuard)
export class SupportCategoriesController {
  constructor(private readonly taxonomy: SupportTaxonomyService) {}

  @Get()
  @Permissions('support.ticket.read')
  @ApiOperation({
    summary:
      'Enabled support categories (enabled-only projection, name_fa order, bounded 200) — populates the inbox category filter; requires support.ticket.read (live-checked)',
  })
  @ApiOkResponse({
    description: 'Enabled categories (id/slug/name_fa/parent_id only)',
  })
  @ApiForbiddenResponse({
    description: 'PERMISSION_DENIED — support.ticket.read required',
  })
  list() {
    return this.taxonomy.listEnabled();
  }
}
