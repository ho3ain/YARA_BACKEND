import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';

import { MeasurementCatalogService } from '../services/measurementCatalog.service';

@Controller('measurement/catalog')
@UseGuards(JwtAccessGuard, RolesGuard)
@Roles('patient', 'caregiver', 'pharmacist', 'admin', 'doctor')
export class MeasurementCatalogController {
  constructor(private catalog: MeasurementCatalogService) {}

  @Get()
  async list() {
    return this.catalog.listAll();
  }

  @Get('popular')
  async popular() {
    return this.catalog.popular();
  }

  @Get('search')
  async search(@Query('q') q: string) {
    return this.catalog.search(q);
  }
}
