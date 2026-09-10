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
import { ListDoctorsQueryDto } from '../dtos/list-doctors.dto';
import { AdminDoctorsService } from '../services/admin-doctors.service';

/**
 * OPS-034 — admin doctors roster. PERMISSION-ONLY gate (orgs.read, seeded to
 * admin) exactly like the other admin roster surfaces: fail-closed live
 * permission resolution, no role shortcut.
 */
@ApiTags('admin')
@ApiBearerAuth('bearer')
@Controller('admin/doctors')
@UseGuards(JwtAccessGuard, PermissionGuard)
@Permissions('orgs.read')
export class AdminDoctorsController {
  constructor(private readonly adminDoctors: AdminDoctorsService) {}

  @Get()
  @ApiOperation({ summary: 'Admin doctors roster (work data only, orgs.read)' })
  @ApiOkResponse({
    description: 'Paged roster { total, page, limit, doctors }',
  })
  list(@Query() query: ListDoctorsQueryDto) {
    return this.adminDoctors.list(query);
  }
}
