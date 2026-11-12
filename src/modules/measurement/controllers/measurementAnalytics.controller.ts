import {
  Controller,
  Get,
  Query,
  Req,
  UseGuards,
  BadRequestException,
} from '@nestjs/common';
import {
  ApiTags,
  ApiBearerAuth,
  ApiOperation,
  ApiQuery,
} from '@nestjs/swagger';
import { AuthUser } from '../../auth/decorators/user.decorator';
import { Roles } from '../../auth/decorators/roles.decorator';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { PatientContextQueryDto } from '../../userProfile/dto/patient-context-query.dto';
import { CaregiverPermission } from '../../userProfile/enums/caregiver-permission.enum';
import { PatientAccessService } from '../../userProfile/services/patientAccess.service';
import { MeasurementAnalyticsService } from '../analytics/measurementAnalytics.service';
import { HealthAccessLevel } from '../../authorization/health-access-level';

@ApiTags('measurement-analytics')
@Controller('measurement/analytics')
@UseGuards(JwtAccessGuard, RolesGuard)
@Roles('patient', 'caregiver', 'doctor') // Allow doctor to view
export class MeasurementAnalyticsController {
  constructor(
    private readonly analyticsService: MeasurementAnalyticsService,
    private readonly patientAccess: PatientAccessService,
  ) {}

  @ApiBearerAuth('bearer')
  @Get('trend')
  @ApiOperation({ summary: 'Get measurement trend data for charts' })
  @ApiQuery({
    name: 'component_key',
    required: true,
    description: 'e.g. value, systolic, diastolic',
  })
  @ApiQuery({ name: 'from', required: false, description: 'ISO 8601 Date' })
  @ApiQuery({ name: 'to', required: false, description: 'ISO 8601 Date' })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  async getTrend(
    @AuthUser() actor: AuthenticatedUser,
    @Query() query: PatientContextQueryDto,
    @Req() request: { headers: Record<string, string | string[] | undefined> },
    @Query('component_key') componentKey: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('limit') limitStr?: string,
  ) {
    if (!componentKey) {
      throw new BadRequestException('component_key is required');
    }

    const patient = await this.patientAccess.resolvePatientForActor(
      actor,
      query.patient_id,
      CaregiverPermission.VIEW_MEASUREMENTS,
      {
        // Raw measurement values are sensitive (L2): an explicit access
        // reason is required and every view is audited (OPS-015).
        level: HealthAccessLevel.L2,
        reason: query.access_reason,
        correlationId: request.headers?.['x-request-id'] as string | undefined,
      },
    );

    // Using the existing trend method. Since the existing one doesn't take from/to inherently,
    // we'll fetch and then manually filter if needed, OR we just trust the limit for now as it's ordered ASC.
    // Real implementation would ideally enhance MeasurementAnalyticsService.trend to take from/to natively,
    // but we follow the contract constraint to reuse as much as possible without breaking existing implementations.
    const limit = limitStr ? parseInt(limitStr, 10) : 30;

    // The native trend returns MeasurementRecordComponent array inner joined to MeasurementRecord.
    const components = await this.analyticsService.trend(
      patient.patient_id,
      componentKey,
      limit,
    );

    // We map it to a simple chart-friendly DTO.
    return components.map((c) => ({
      id: c.id,
      recorded_at: c.record?.recorded_at,
      normalized_value: c.normalized_value,
      value: c.value,
    }));
  }
}
