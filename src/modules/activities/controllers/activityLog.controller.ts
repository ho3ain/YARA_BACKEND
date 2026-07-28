import { Controller, Post, Body } from '@nestjs/common';
import { LogActivityDto } from '../dto/logActivity.dto';
import { ActivityLogService } from '../services/activityLog.service';

@Controller('activities/logs')
export class ActivityLogController {
  constructor(private logService: ActivityLogService) {}

  @Post()
  log(@Body() dto: LogActivityDto) {
    return this.logService.logActivity(dto);
  }
}
