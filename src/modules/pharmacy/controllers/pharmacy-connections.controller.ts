import { ProfessionalAuthorityGuard } from '../../security/guards/professional-authority.guard';
import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, Max, Min } from 'class-validator';

import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { UserRole } from '../../auth/enums/user-role.enum';
import { AuthUser } from '../../auth/decorators/user.decorator';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';

import { ConnectionStatus } from '../../connection/enums/connection-status.enum';
import { ConnectionService } from '../../connection/services/connection.service';
import { PharmacistContextService } from '../../prescription/services/pharmacistContext.service';

/**
 * Pharmacy Phase-1 — pharmacy-scoped patient↔pharmacy connection reads.
 *
 * Contract notes:
 *   - The scope is the actor's ACTIVE membership pharmacy, resolved
 *     server-side via the canonical OPS-012 path (fail closed with 403 —
 *     a suspended/absent membership sees NOTHING, exactly like the refill
 *     queue and the dashboard). The pharmacy id is never taken from input,
 *     so cross-pharmacy / cross-org reads are impossible by construction.
 *   - The response carries NO patient PII: only an opaque short patient
 *     reference (derived from the patient UUID), connection status/type,
 *     a permission COUNT and timestamps.
 *   - Creation/acceptance of connections stays on the ONE shared contract
 *     (POST /connection-requests + lookup + accept) so the Patient App and
 *     this panel never diverge into two connection models.
 */
export class PharmacyConnectionsQueryDto {
  @IsOptional()
  @IsEnum(ConnectionStatus)
  status?: ConnectionStatus;

  // PHR Phase-4 — real server-side pagination (1-based). The old contract
  // silently windowed at 50 rows with no total; the envelope now carries
  // total/page/limit so the panel never pretends to hold the full dataset.
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

@ApiTags('pharmacy')
@ApiBearerAuth()
@Controller('pharmacy/connections')
@UseGuards(JwtAccessGuard, ProfessionalAuthorityGuard, RolesGuard)
@Roles(UserRole.PHARMACIST)
export class PharmacyConnectionsController {
  constructor(
    private readonly connectionService: ConnectionService,
    private readonly pharmacistContext: PharmacistContextService,
  ) {}

  @Get()
  @ApiOkResponse({
    description:
      "PHARMACY-type connections pinned to the actor's membership pharmacy. Safe projection only: opaque patient reference, status, type, permissions count, timestamps. No PII.",
  })
  async list(
    @AuthUser() actor: AuthenticatedUser,
    @Query() query: PharmacyConnectionsQueryDto,
  ) {
    const { pharmacyId } =
      await this.pharmacistContext.getPharmacistWithPharmacy(actor.user_id);

    const { items, total, page, limit } =
      await this.connectionService.listByPharmacy(pharmacyId, {
        status: query.status,
        page: query.page,
        limit: query.limit,
      });

    return {
      pharmacy_id: pharmacyId,
      generated_at: new Date().toISOString(),
      data: items,
      total,
      page,
      limit,
    };
  }
}
