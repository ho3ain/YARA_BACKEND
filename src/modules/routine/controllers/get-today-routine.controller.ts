import { Controller, Get } from '@nestjs/common';
import { RoutineSchedulerService } from '../services/routine-scheduler.service';

@Controller('routines')
export class GetTodayRoutineController {
  constructor(private scheduler: RoutineSchedulerService) {}

  @Get('today')
  async getToday() {
    const ownerUserId = 'context-user';

    return this.scheduler.buildTodayTimeline(ownerUserId);
  }
}
