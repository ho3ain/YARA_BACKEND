import { ProfessionalAuthorityGuard } from '../../security/guards/professional-authority.guard';
import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger';

import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { UserRole } from '../../auth/enums/user-role.enum';
import { AuthUser } from '../../auth/decorators/user.decorator';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';

import { PharmacyDashboardService } from '../services/pharmacyDashboard.service';

/**
 * OPS-070 v2 (Pharmacy Phase-1) — pharmacy workspace dashboard (real
 * aggregates only).
 *
 * Role-gated like the rest of the pharmacy workspace; pharmacy scoping comes
 * from the actor's ACTIVE membership inside the service (fail closed).
 *
 * PRODUCT BOUNDARY: no customers aggregate and no inventory aggregate — the
 * pharmacy dashboard is an operational surface (refills, prescriptions,
 * medication usage), not a CRM or stock-intelligence view. The `days` query
 * parameter existed only for the removed customers aggregate and is gone
 * with it (the panel never sent it; contract change documented in the
 * CHANGELOG + OpenAPI).
 *
 * No PII is returned, so no PII permission is required.
 */
@ApiTags('pharmacy')
@ApiBearerAuth()
@Controller('pharmacy/dashboard')
@UseGuards(JwtAccessGuard, ProfessionalAuthorityGuard, RolesGuard)
@Roles(UserRole.PHARMACIST)
export class PharmacyDashboardController {
  constructor(private readonly dashboard: PharmacyDashboardService) {}

  @Get()
  @ApiOkResponse({
    description:
      'Real, pharmacy-scoped aggregates: pharmacy identity (name), refill counts per OPS-060 status, action-center counts derived from the same aggregate, prescription counts (today/this-week/total + per-status distribution over the DB-pinned vocabulary), the 5 most recent actionable refill requests as a safe projection (opaque patient reference, no PII), and the top-5 medication usage aggregation with an explicit data-availability state. No customers/inventory/consultations keys (product boundary).',
  })
  get(@AuthUser() actor: AuthenticatedUser) {
    return this.dashboard.getDashboard(actor.user_id);
  }
}
