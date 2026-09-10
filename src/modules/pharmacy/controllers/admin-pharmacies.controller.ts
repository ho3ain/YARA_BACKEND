import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';

import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { PermissionGuard } from '../../auth/guards/permission.guard';
import { Permissions } from '../../auth/decorators/permissions.decorator';
import { ListPharmaciesQueryDto } from '../dtos/list-pharmacies.dto';
import { AdminPharmaciesService } from '../services/admin-pharmacies.service';

/**
 * OPS-034 — admin pharmacies roster. PERMISSION-ONLY gate (orgs.read),
 * fail-closed live resolution; counts are real aggregates, never estimates.
 */
@ApiTags('admin')
@ApiBearerAuth('bearer')
@Controller('admin/pharmacies')
@UseGuards(JwtAccessGuard, PermissionGuard)
@Permissions('orgs.read')
export class AdminPharmaciesController {
  constructor(private readonly adminPharmacies: AdminPharmaciesService) {}

  @Get()
  @ApiOperation({
    summary:
      'Admin pharmacies roster with branch + active-refill counts (orgs.read)',
  })
  @ApiOkResponse({
    description: 'Paged roster { total, page, limit, pharmacies }',
  })
  list(@Query() query: ListPharmaciesQueryDto) {
    return this.adminPharmacies.list(query);
  }
}
