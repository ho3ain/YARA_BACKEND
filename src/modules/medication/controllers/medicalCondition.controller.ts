import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { MedicalConditionService } from '../services/medicalCondition.service';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';

@ApiTags('medication')
@Controller('conditions')
@UseGuards(JwtAccessGuard, RolesGuard)
export class MedicalConditionController {
  constructor(private readonly service: MedicalConditionService) {}

  @Get()
  @Roles('patient', 'caregiver', 'pharmacist')
  @ApiBearerAuth('bearer')
  @ApiOperation({ summary: 'Search medical conditions dynamically' })
  @ApiQuery({ name: 'q', required: false, type: String })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  search(@Query('q') q?: string, @Query('limit') limit?: string) {
    return this.service.searchConditions(
      q || '',
      limit ? parseInt(limit, 10) : 20,
    );
  }
}
