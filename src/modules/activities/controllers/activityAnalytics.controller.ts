import {
  Controller,
  Get,
  Query,
  UseGuards,
  BadRequestException,
  Req,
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
import { HealthAccessLevel } from '../../authorization/health-access-level';
import { ActivityAggregationService } from '../analytics/activityAggregation.service';
import { ActivityPlanService } from '../services/activityPlan.service';

@ApiTags('activity-analytics')
@Controller('activities/analytics')
@UseGuards(JwtAccessGuard, RolesGuard)
@Roles('patient', 'caregiver', 'doctor')
export class ActivityAnalyticsController {
  constructor(
    private readonly aggregationService: ActivityAggregationService,
    private readonly planService: ActivityPlanService,
    private readonly patientAccess: PatientAccessService,
  ) {}

  @ApiBearerAuth('bearer')
  @Get('stats')
  @ApiOperation({ summary: 'Get daily stats for activity charts' })
  @ApiQuery({
    name: 'plan_id',
    required: true,
    description: 'The specific activity plan ID',
  })
  @ApiQuery({ name: 'from', required: true, description: 'ISO 8601 Date' })
  @ApiQuery({ name: 'to', required: true, description: 'ISO 8601 Date' })
  async getStats(
    @AuthUser() actor: AuthenticatedUser,
    @Query() query: PatientContextQueryDto,
    @Req() request: { headers: Record<string, string | string[] | undefined> },
    @Query('plan_id') planId: string,
    @Query('from') from: string,
    @Query('to') to: string,
  ) {
    if (!planId || !from || !to) {
      throw new BadRequestException('plan_id, from, and to are required');
    }

    const patient = await this.patientAccess.resolvePatientForActor(
      actor,
      query.patient_id,
      CaregiverPermission.VIEW_ACTIVITIES,
      {
        // Aggregated activity stats are L1: a relationship is required and
        // every view is audited, but no explicit reason is mandatory yet.
        level: HealthAccessLevel.L1,
        reason: query.access_reason,
        correlationId: request.headers?.['x-request-id'] as string | undefined,
      },
    );

    // First retrieve the plan to ensure ownership and pass it to rebuild
    const plan = await this.planService.getOwnedPlan(
      patient.patient_id,
      planId,
    );

    // Call the native rebuild function which parses logs and occurrences
    // to build canonical daily stats across the window
    return this.aggregationService.rebuild(plan, patient, from, to);
  }
}
