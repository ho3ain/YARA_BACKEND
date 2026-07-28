import {
  Controller,
  Post,
  Get,
  Body,
  Param,
  Patch,
  Query,
} from '@nestjs/common';

import { SymptomPlanService } from '../services/symptomPlan.service';
import { SymptomCatalogService } from '../services/symptomCatalog.service';
import { CreateSymptomPlanDto } from '../dto/createSymptomPlan.dto';

@Controller('symptoms')
export class SymptomController {
  constructor(
    private readonly planService: SymptomPlanService,
    private readonly catalogService: SymptomCatalogService,
  ) {}

  @Get('catalog')
  async getCatalog() {
    return this.catalogService.findAll();
  }

  @Get('catalog/search')
  async search(@Query('q') query: string) {
    return this.catalogService.search(query);
  }

  @Post('plans')
  async createPlan(@Body() dto: CreateSymptomPlanDto) {
    return this.planService.create(dto);
  }

  @Get('plans/:profileId')
  async getProfilePlans(@Param('profileId') profileId: string) {
    return this.planService.findByProfile(profileId);
  }

  @Patch('plans/:id/deactivate')
  async deactivatePlan(@Param('id') id: string) {
    return this.planService.deactivate(id);
  }
}
