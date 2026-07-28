import { Controller, Get, Query } from '@nestjs/common';
import { MeasurementCatalogService } from '../services/measurementCatalog.service';

@Controller('measurement/catalog')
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
