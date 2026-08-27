import {
  Controller,
  Get,
  Query,
  UseGuards,
  BadRequestException,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation, ApiQuery } from '@nestjs/swagger';
import { AuthUser } from '../../auth/decorators/user.decorator';
import { Roles } from '../../auth/decorators/roles.decorator';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { PatientContextQueryDto } from '../../userProfile/dto/patient-context-query.dto';
import { CaregiverPermission } from '../../userProfile/enums/caregiver-permission.enum';
import { PatientAccessService } from '../../userProfile/services/patientAccess.service';
import { SymptomAggregationService } from '../analytics/symptomAggregation.service';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, Between } from 'typeorm';
import { SymptomLog } from '../../../entities/symptom/symptomLog.entity';

@ApiTags('symptom-analytics')
@Controller('symptoms/analytics')
@UseGuards(JwtAccessGuard, RolesGuard)
@Roles('patient', 'caregiver', 'doctor')
export class SymptomAnalyticsController {
  constructor(
    private readonly aggregationService: SymptomAggregationService,
    private readonly patientAccess: PatientAccessService,
    @InjectRepository(SymptomLog)
    private readonly logRepo: Repository<SymptomLog>,
  ) {}

  @ApiBearerAuth('bearer')
  @Get('trend')
  @ApiOperation({ summary: 'Get symptom/mood trend data bounded by date' })
  @ApiQuery({ name: 'from', required: true, description: 'ISO 8601 Date' })
  @ApiQuery({ name: 'to', required: true, description: 'ISO 8601 Date' })
  async getTrend(
    @AuthUser() actor: AuthenticatedUser,
    @Query() query: PatientContextQueryDto,
    @Query('from') from: string,
    @Query('to') to: string,
  ) {
    if (!from || !to) {
      throw new BadRequestException('from and to dates are required');
    }

    const patient = await this.patientAccess.resolvePatientForActor(
      actor,
      query.patient_id,
      CaregiverPermission.VIEW_SYMPTOMS,
    );

    // Using repository directly here to support arbitrary date bounds, 
    // since the existing getWeeklyAggregation was hardcoded to 7 days.
    const logs = await this.logRepo.find({
      where: {
        patient_id: patient.patient_id,
        logged_at: Between(new Date(from), new Date(to)),
      },
      relations: ['items', 'items.symptom'],
      order: { logged_at: 'ASC' },
    });

    return logs.map(log => ({
      id: log.log_id,
      logged_at: log.logged_at,
      mood_score: log.mood_score,
      items: log.items.map(item => ({
        symptom_id: item.symptom_id,
        symptom_name: item.symptom.name,
        severity: item.severity
      }))
    }));
  }
}
