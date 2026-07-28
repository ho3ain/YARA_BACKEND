import { Controller, Post, Get, Body, Param, Query } from '@nestjs/common';
import { SymptomLogService } from '../services/symptomLog.service';
import { CreateSymptomLogDto } from '../dto/createSymptomLog.dto';

@Controller('symptom-logs')
export class SymptomLogController {
  constructor(private readonly logService: SymptomLogService) {}

  @Post()
  async createLog(@Body() dto: CreateSymptomLogDto) {
    return this.logService.create(dto);
  }

  @Get(':profileId/recent')
  async getRecent(
    @Param('profileId') profileId: string,
    @Query('limit') limit: number,
  ) {
    return this.logService.getRecentLogs(profileId, limit);
  }
}
