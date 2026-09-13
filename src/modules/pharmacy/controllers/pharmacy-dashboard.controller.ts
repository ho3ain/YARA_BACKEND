import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { IsInt, IsOptional, Max, Min } from 'class-validator';
import { Type } from 'class-transformer';

import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { UserRole } from '../../auth/enums/user-role.enum';
import { AuthUser } from '../../auth/decorators/user.decorator';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';

import { PharmacyDashboardService } from '../services/pharmacyDashboard.service';

/**
 * Bounded, explicit range for «new customers». Only ranges the backend can
 * truthfully compute are accepted (1..365 days); the default (30) is the
 * single documented default — no invented calendar semantics.
 */
export class DashboardRangeQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(365)
  days?: number;
}

/**
 * OPS-070 — pharmacy workspace dashboard (real aggregates only).
 * Role-gated like the rest of the pharmacy workspace; pharmacy scoping comes
 * from the actor's ACTIVE membership inside the service (fail closed).
 * Aggregates only — no PII is returned, so no PII permission is required.
 */
@ApiTags('pharmacy')
@ApiBearerAuth()
@Controller('pharmacy/dashboard')
@UseGuards(JwtAccessGuard, RolesGuard)
@Roles(UserRole.PHARMACIST)
export class PharmacyDashboardController {
  constructor(private readonly dashboard: PharmacyDashboardService) {}

  @Get()
  @ApiQuery({
    name: 'days',
    required: false,
    type: Number,
    description:
      'Range in days for the «new customers» aggregate (default 30, max 365)',
  })
  @ApiOkResponse({
    description:
      'Real, pharmacy-scoped aggregates: refill counts per contract status, customer total + new-in-range (canonical OPS-061 definition), low-stock inventory count. No consultations key (OPS-004 has not enabled consultations).',
  })
  get(
    @AuthUser() actor: AuthenticatedUser,
    @Query() query: DashboardRangeQueryDto,
  ) {
    return this.dashboard.getDashboard(actor.user_id, query.days ?? 30);
  }
}
