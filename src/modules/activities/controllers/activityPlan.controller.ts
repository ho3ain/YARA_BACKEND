import { Controller, Post, Body, Get, Param } from '@nestjs/common';
import { CreateActivityPlanDto } from '../dto/createActivityPlan.dto';
import { ActivityPlanService } from '../services/activityPlan.service';

@Controller('activities/plans')
export class ActivityPlanController {
  constructor(private planService: ActivityPlanService) {}

  @Post()
  create(@Body() dto: CreateActivityPlanDto) {
    return this.planService.createPlan(dto);
  }

  @Get(':id/stats')
  stats(@Param('id') id: string) {
    return this.planService.getStats(id);
  }
}
