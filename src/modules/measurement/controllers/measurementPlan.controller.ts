import { Controller, Get, Post, Body, Req } from '@nestjs/common';
import { MeasurementPlanService } from '../services/measurementPlan.service';
import { CreateMeasurementPlanDto } from '../dto/create-plan.dto';

@Controller('measurement/plans')
export class MeasurementPlanController {
  constructor(private service: MeasurementPlanService) {}

  @Post()
  async create(@Req() req, @Body() dto: CreateMeasurementPlanDto) {
    return this.service.create(req.user.id, dto);
  }

  @Get()
  async list(@Req() req) {
    return this.service.list(req.user.id);
  }
}
