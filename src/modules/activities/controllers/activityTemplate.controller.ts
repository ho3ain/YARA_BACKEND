import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { ActivityTemplateService } from '../services/activityTemplate.service';

@ApiTags('activity')
@Controller('activities/templates')
@UseGuards(JwtAccessGuard, RolesGuard)
@Roles('patient', 'caregiver', 'doctor', 'admin')
export class ActivityTemplateController {
  constructor(private readonly templateService: ActivityTemplateService) {}

  @ApiBearerAuth('bearer')
  @Get()
  @ApiOperation({ summary: 'List or search activity templates (catalog)' })
  async list(@Query('q') q?: string) {
    return this.templateService.listTemplates(q);
  }
}
