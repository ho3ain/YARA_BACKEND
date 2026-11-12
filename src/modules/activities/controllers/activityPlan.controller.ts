import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { AuthUser } from '../../auth/decorators/user.decorator';
import { Roles } from '../../auth/decorators/roles.decorator';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { PatientContextQueryDto } from '../../userProfile/dto/patient-context-query.dto';
import { CaregiverPermission } from '../../userProfile/enums/caregiver-permission.enum';
import { PatientAccessService } from '../../userProfile/services/patientAccess.service';
import { CreateActivityPlanDto } from '../dto/createActivityPlan.dto';
import { UpdateActivityPlanDto } from '../dto/updateActivityPlan.dto';
import { ActivityPlanService } from '../services/activityPlan.service';

@ApiTags('activity')
@Controller('activities/plans')
@UseGuards(JwtAccessGuard, RolesGuard)
@Roles('patient', 'caregiver')
@ApiBearerAuth('bearer')
export class ActivityPlanController {
  constructor(
    private readonly plans: ActivityPlanService,
    private readonly access: PatientAccessService,
  ) {}

  @ApiBearerAuth('bearer')
  @Post()
  async create(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: CreateActivityPlanDto,
  ) {
    const patient = await this.access.resolvePatientForActor(
      actor,
      dto.patient_id,
      CaregiverPermission.EDIT_ACTIVITIES,
    );
    return this.plans.createPlan(actor, patient, dto);
  }

  @Patch(':id')
  async update(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PatientContextQueryDto,
    @Body() dto: UpdateActivityPlanDto,
  ) {
    const patient = await this.access.resolvePatientForActor(
      actor,
      query.patient_id,
      CaregiverPermission.EDIT_ACTIVITIES,
    );
    return this.plans.updatePlan(actor, patient, id, dto);
  }

  @Get(':id/stats')
  async stats(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PatientContextQueryDto,
  ) {
    const patient = await this.access.resolvePatientForActor(
      actor,
      query.patient_id,
      CaregiverPermission.VIEW_ACTIVITIES,
    );
    return this.plans.getStats(patient.patient_id, id);
  }
}
