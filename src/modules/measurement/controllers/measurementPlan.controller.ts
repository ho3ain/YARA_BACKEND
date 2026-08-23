import { Body, Controller, Get, Post } from '@nestjs/common';
import { MeasurementPlanService } from '../services/measurementPlan.service';
import { CreateMeasurementPlanDto } from '../dto/create-plan.dto';
import { AuthUser } from '../../auth/decorators/user.decorator';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';

@Controller('measurement/plans')
export class MeasurementPlanController {
  constructor(private service: MeasurementPlanService) {}

  @Post()
  async create(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: CreateMeasurementPlanDto,
  ) {
    return this.service.create(actor.user_id, dto);
  }

  @Get()
  async list(@AuthUser() actor: AuthenticatedUser) {
    return this.service.list(actor.user_id);
  }
}
